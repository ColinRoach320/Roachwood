import { randomUUID } from "crypto";
import { Resend } from "resend";
import { apiError, apiJson, readIdempotencyKey, readJson } from "./http";
import { fingerprintBody, requireOperator, withIdempotency } from "./session";
import { checkVersion } from "./concurrency";
import { centsToDollarString, lineTotalCents, type LineKind } from "./money";
import { deriveInvoiceStatus, transitionInvoice, type InvoiceStatus } from "./invoice-status";
import { freezeInvoiceLines, phoenixToday, type BillableLine, type InvoiceKind } from "./invoicing";
import { renderInvoicePDF } from "@/lib/pdf/render-invoice";

type Admin = Awaited<ReturnType<typeof requireOperator>> extends infer R
  ? R extends { ok: true; admin: infer A }
    ? A
    : never
  : never;

function dollars(cents: number): string {
  return centsToDollarString(cents);
}

function signed(kind: string, quantity: number, unitPriceCents: number): number {
  return lineTotalCents({
    kind: kind as LineKind,
    quantity,
    unitPriceCents,
    taxable: false,
  });
}

function invoiceJson(row: Record<string, unknown>, lines: Record<string, unknown>[]) {
  const totalCents = Math.round(Number(row.total ?? 0) * 100);
  const paidCents = Math.round(Number(row.amount_paid ?? 0) * 100);
  const status = deriveInvoiceStatus({
    status: (row.status as InvoiceStatus) ?? "draft",
    totalCents,
    paidCents,
    dueDate: (row.due_date as string | null) ?? null,
    today: phoenixToday(),
  });
  return {
    id: row.id,
    projectId: row.job_id,
    title: row.title,
    kind: row.kind ?? null,
    status,
    version: row.version ?? 1,
    subtotalCents: Math.round(Number(row.subtotal ?? 0) * 100),
    taxRatePercent: Number(row.tax_rate ?? 0),
    taxCents: Math.round(Number(row.tax_amount ?? 0) * 100),
    totalCents,
    paidCents,
    dueDate: row.due_date ?? null,
    publicToken: row.public_token ?? null,
    linesFrozen: Boolean(row.lines_frozen),
    sentAt: row.sent_at ?? null,
    viewedAt: row.viewed_at ?? null,
    voidedAt: row.voided_at ?? null,
    reminderCount: row.reminder_count ?? 0,
    lineItems: lines.map((line) => ({
      id: line.id,
      sourceLineId: line.source_line_id ?? null,
      kind: line.kind,
      description: line.description,
      quantity: Number(line.quantity),
      unitPriceCents: line.unit_price_cents,
      taxable: line.taxable,
    })),
  };
}

async function loadInvoice(admin: Admin, id: string): Promise<
  | { data: Record<string, unknown>; lines: Record<string, unknown>[]; error: null }
  | { data: null; lines: []; error: { message: string } | null }
> {
  const invoice = await admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (invoice.error) return { data: null, lines: [], error: invoice.error };
  if (!invoice.data) return { data: null, lines: [], error: null };
  const lines = await admin
    .from("invoice_line_items")
    .select("*")
    .eq("invoice_id", id)
    .order("position", { ascending: true });
  if (lines.error) return { data: null, lines: [], error: lines.error };
  return {
    data: invoice.data as Record<string, unknown>,
    lines: (lines.data ?? []) as Record<string, unknown>[],
    error: null,
  };
}

export async function listInvoices() {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin
    .from("invoices")
    .select("id, job_id, title, kind, status, total, amount_paid, due_date, version, public_token")
    .order("created_at", { ascending: false });
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({
    invoices: (data ?? []).map((row) =>
      invoiceJson(row as Record<string, unknown>, []),
    ),
  });
}

export async function getInvoice(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const loaded = await loadInvoice(auth.admin, id);
  if (loaded.error) return apiError(500, "database_error", loaded.error.message);
  if (!loaded.data) return apiError(404, "not_found", "Invoice not found.");
  return apiJson({ invoice: invoiceJson(loaded.data, loaded.lines) });
}

export async function createInvoice(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const key = readIdempotencyKey(req);
  if (!key.ok) return key.response;
  const raw = await req.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return apiError(400, "invalid_body", "Request body must be JSON.");
  }
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const kind = body.kind;
  if (!projectId) return apiError(400, "invalid_body", "projectId is required.", { projectId: "Required." });
  if (kind !== "deposit" && kind !== "progress" && kind !== "final") {
    return apiError(400, "invalid_body", "kind must be deposit, progress, or final.", { kind: "Required." });
  }
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw), async () => {
    const job = await auth.admin.from("jobs").select("id, title").eq("id", projectId).maybeSingle<{ id: string; title: string }>();
    if (job.error) return { status: 500, body: { error: { code: "database_error", message: job.error.message } } };
    if (!job.data) return { status: 404, body: { error: { code: "not_found", message: "Project not found." } } };
    const sources = await auth.admin
      .from("project_line_items")
      .select("*")
      .eq("job_id", projectId)
      .is("deleted_at", null);
    if (sources.error) return { status: 500, body: { error: { code: "database_error", message: sources.error.message } } };
    const sourceRows = (sources.data ?? []) as Record<string, unknown>[];
    const sourceIds = sourceRows.map((line) => String(line.id));
    const priorRows: { source_line_id: string | null; kind: string; quantity: number; unit_price_cents: number; invoice_id: string }[] = [];
    if (sourceIds.length) {
      const prior = await auth.admin
        .from("invoice_line_items")
        .select("source_line_id, kind, quantity, unit_price_cents, invoice_id")
        .in("source_line_id", sourceIds);
      if (prior.error) return { status: 500, body: { error: { code: "database_error", message: prior.error.message } } };
      priorRows.push(...((prior.data ?? []) as typeof priorRows));
    }
    const invoiceIds = [...new Set(priorRows.map((line) => line.invoice_id))];
    const voided = new Set<string>();
    if (invoiceIds.length) {
      const states = await auth.admin.from("invoices").select("id, status").in("id", invoiceIds);
      for (const row of states.data ?? []) {
        if (row.status === "void") voided.add(row.id);
      }
    }
    const invoicedCentsByLine: Record<string, number> = {};
    for (const line of priorRows) {
      if (!line.source_line_id || voided.has(line.invoice_id)) continue;
      const amount = signed(line.kind, Number(line.quantity), line.unit_price_cents);
      invoicedCentsByLine[line.source_line_id] = (invoicedCentsByLine[line.source_line_id] ?? 0) + amount;
    }
    const settings = await auth.admin.from("site_settings").select("sales_tax_rate").eq("id", 1).maybeSingle<{ sales_tax_rate: number | null }>();
    const frozen = freezeInvoiceLines({
      sources: sourceRows.map((row) => ({
        id: String(row.id),
        kind: row.kind as BillableLine["kind"],
        description: String(row.description),
        quantity: Number(row.quantity),
        unitPriceCents: Number(row.unit_price_cents),
        taxable: Boolean(row.taxable),
      })),
      kind: kind as InvoiceKind,
      lineIds: Array.isArray(body.lineIds) ? (body.lineIds as string[]) : undefined,
      percent: typeof body.percent === "number" ? body.percent : undefined,
      invoicedCentsByLine,
      taxRatePercent: Number(settings.data?.sales_tax_rate ?? 0),
    });
    if (!frozen.ok) return { status: 400, body: { error: { code: "invalid_body", message: frozen.message } } };
    const legacyLines = frozen.lines.map((line, index) => {
      const total = signed(line.kind, line.quantity, line.unitPriceCents);
      return {
        id: randomUUID(),
        description: line.description,
        quantity: line.quantity,
        unit_price: Number(dollars(line.unitPriceCents)),
        total: Number(dollars(total)),
        position: index,
      };
    });
    const title = typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : `${job.data.title} — ${kind}`;
    const { data: invoice, error } = await auth.admin
      .from("invoices")
      .insert({
        job_id: projectId,
        title,
        kind,
        status: "draft",
        line_items: legacyLines,
        subtotal: dollars(frozen.summary.subtotalCents),
        tax_rate: Number(settings.data?.sales_tax_rate ?? 0),
        tax_amount: dollars(frozen.summary.taxCents),
        total: dollars(frozen.summary.totalCents),
        amount_paid: "0.00",
        notes: typeof body.notes === "string" ? body.notes : null,
        due_date: typeof body.dueDate === "string" ? body.dueDate : null,
        lines_frozen: true,
      })
      .select("*")
      .single();
    if (error || !invoice) {
      return { status: 500, body: { error: { code: "database_error", message: error?.message ?? "Could not create invoice." } } };
    }
    const { error: lineError } = await auth.admin.from("invoice_line_items").insert(
      frozen.lines.map((line, position) => ({
        invoice_id: (invoice as { id: string }).id,
        source_line_id: line.sourceLineId,
        kind: line.kind,
        description: line.description,
        quantity: line.quantity,
        unit_price_cents: line.unitPriceCents,
        taxable: line.taxable,
        position,
      })),
    );
    if (lineError) return { status: 500, body: { error: { code: "database_error", message: lineError.message } } };
    const loaded = await loadInvoice(auth.admin, (invoice as { id: string }).id);
    if (loaded.error || !loaded.data) {
      return { status: 500, body: { error: { code: "database_error", message: loaded.error?.message ?? "Could not reload invoice." } } };
    }
    return { status: 201, body: { invoice: invoiceJson(loaded.data, loaded.lines) } };
  });
}

export async function patchInvoice(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const current = await auth.admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (current.error) return apiError(500, "database_error", current.error.message);
  if (!current.data) return apiError(404, "not_found", "Invoice not found.");
  const row = current.data as Record<string, unknown>;
  if (row.status !== "draft") {
    return apiError(409, "invalid_transition", "Only a draft invoice can be edited.");
  }
  const check = checkVersion(Number(row.version ?? 1), parsed.value.version);
  if (!check.ok) return apiError(check.status, check.code, "Invoice was updated. Reload and try again.");
  const patch: Record<string, unknown> = { version: Number(row.version ?? 1) + 1 };
  if (typeof parsed.value.title === "string") patch.title = parsed.value.title.trim();
  if (parsed.value.notes !== undefined) patch.notes = typeof parsed.value.notes === "string" ? parsed.value.notes : null;
  if (parsed.value.dueDate !== undefined) patch.due_date = parsed.value.dueDate;
  const { data, error } = await auth.admin
    .from("invoices")
    .update(patch)
    .eq("id", id)
    .eq("version", row.version ?? 1)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Invoice was updated. Reload and try again.");
  const lines = await auth.admin.from("invoice_line_items").select("*").eq("invoice_id", id);
  return apiJson({ invoice: invoiceJson(data as Record<string, unknown>, (lines.data ?? []) as Record<string, unknown>[]) });
}

async function emailInvoice(admin: Admin, id: string, intro: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) {
    return apiError(503, "email_not_configured", "Set RESEND_API_KEY and RESEND_FROM_EMAIL. No email was sent.");
  }
  const loaded = await loadInvoice(admin, id);
  if (!loaded.data) return apiError(404, "not_found", "Invoice not found.");
  const row = loaded.data as Record<string, unknown>;
  const job = await admin.from("jobs").select("client_id").eq("id", row.job_id).maybeSingle<{ client_id: string }>();
  const client = job.data
    ? await admin.from("clients").select("email, contact_name").eq("id", job.data.client_id).maybeSingle<{ email: string | null; contact_name: string }>()
    : { data: null };
  if (!client.data?.email) {
    return apiError(400, "invalid_body", "The client has no email address.", { email: "Required." });
  }
  const rendered = await renderInvoicePDF(id);
  if (!rendered) return apiError(404, "not_found", "Invoice PDF could not be rendered.");
  const token = (row.public_token as string | null) ?? randomUUID();
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const link = `${origin}/i/${token}`;
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: client.data.email,
    subject: `Invoice from Roachwood — ${row.title}`,
    text: `${intro}\n\nView the invoice: ${link}\n`,
    attachments: [{ filename: rendered.filename, content: rendered.buffer }],
  });
  if (error) return apiError(502, "email_failed", error.message ?? "Resend rejected the message. The invoice was not marked sent.");
  return { token, email: client.data.email };
}

export async function sendInvoice(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const current = await auth.admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (current.error || !current.data) return apiError(404, "not_found", "Invoice not found.");
  const row = current.data as Record<string, unknown>;
  const move = transitionInvoice(
    {
      status: row.status as InvoiceStatus,
      totalCents: Math.round(Number(row.total) * 100),
      paidCents: Math.round(Number(row.amount_paid ?? 0) * 100),
      dueDate: (row.due_date as string | null) ?? null,
      today: phoenixToday(),
    },
    "send",
  );
  if (!move.ok) return apiError(409, move.code, move.message);
  const mailed = await emailInvoice(auth.admin, id, "Please find your invoice attached.");
  if (mailed instanceof Response) return mailed;
  const { error } = await auth.admin
    .from("invoices")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      public_token: mailed.token,
      lines_frozen: true,
      version: Number(row.version ?? 1) + 1,
    })
    .eq("id", id);
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({ ok: true, emailed: mailed.email, publicPath: `/i/${mailed.token}` });
}

export async function remindInvoice(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const current = await auth.admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (!current.data) return apiError(404, "not_found", "Invoice not found.");
  const row = current.data as Record<string, unknown>;
  const move = transitionInvoice(
    {
      status: row.status as InvoiceStatus,
      totalCents: Math.round(Number(row.total) * 100),
      paidCents: Math.round(Number(row.amount_paid ?? 0) * 100),
      dueDate: (row.due_date as string | null) ?? null,
      today: phoenixToday(),
    },
    "remind",
  );
  if (!move.ok) return apiError(409, move.code, move.message);
  const mailed = await emailInvoice(auth.admin, id, "A reminder that this invoice is still open.");
  if (mailed instanceof Response) return mailed;
  await auth.admin
    .from("invoices")
    .update({
      reminder_count: Number(row.reminder_count ?? 0) + 1,
      last_reminded_at: new Date().toISOString(),
      public_token: mailed.token,
    })
    .eq("id", id);
  return apiJson({ ok: true, emailed: mailed.email });
}

export async function voidInvoice(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const current = await auth.admin.from("invoices").select("*").eq("id", id).maybeSingle();
  if (!current.data) return apiError(404, "not_found", "Invoice not found.");
  const row = current.data as Record<string, unknown>;
  const move = transitionInvoice(
    {
      status: row.status as InvoiceStatus,
      totalCents: Math.round(Number(row.total) * 100),
      paidCents: Math.round(Number(row.amount_paid ?? 0) * 100),
      dueDate: (row.due_date as string | null) ?? null,
      today: phoenixToday(),
    },
    "void",
  );
  if (!move.ok) return apiError(409, move.code, move.message);
  const { error } = await auth.admin
    .from("invoices")
    .update({
      status: "void",
      voided_at: new Date().toISOString(),
      version: Number(row.version ?? 1) + 1,
    })
    .eq("id", id);
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({ ok: true, status: "void" });
}

export async function invoicePdf(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const rendered = await renderInvoicePDF(id);
  if (!rendered) return apiError(404, "not_found", "Invoice not found.");
  return new Response(new Uint8Array(rendered.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${rendered.filename}"`,
    },
  });
}

export async function publicInvoice(token: string) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return apiError(503, "database_not_configured", "Invoice view is not configured.");
  }
  const { createAdminClient } = await import("@/lib/supabase/server");
  const admin = createAdminClient();
  const { data } = await admin.from("invoices").select("*").eq("public_token", token).maybeSingle();
  if (!data) return apiError(404, "not_found", "Invoice not found.");
  const row = data as Record<string, unknown>;
  if (row.status === "sent") {
    await admin.from("invoices").update({ status: "viewed", viewed_at: new Date().toISOString() }).eq("id", row.id);
    row.status = "viewed";
    row.viewed_at = new Date().toISOString();
  }
  const lines = await admin.from("invoice_line_items").select("*").eq("invoice_id", row.id);
  const job = await admin.from("jobs").select("title, client_id").eq("id", row.job_id).maybeSingle<{ title: string; client_id: string }>();
  const client = job.data
    ? await admin.from("clients").select("contact_name, company_name").eq("id", job.data.client_id).maybeSingle()
    : { data: null };
  return apiJson({
    invoice: invoiceJson(row, (lines.data ?? []) as Record<string, unknown>[]),
    projectTitle: job.data?.title ?? null,
    clientName: (client.data as { contact_name?: string } | null)?.contact_name ?? null,
  });
}
