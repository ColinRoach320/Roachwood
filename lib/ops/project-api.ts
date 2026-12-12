import { NextResponse } from "next/server";
import { Resend } from "resend";
import { apiError, apiJson, readIdempotencyKey, readJson } from "./http";
import { fingerprintBody, requireOperator, withIdempotency } from "./session";
import { checkVersion } from "./concurrency";
import { applyLineOps, type BatchLine, type LineOp } from "./concurrency";
import {
  defaultTaxable,
  isLineKind,
  summarizeLines,
  type LineKind,
  type MoneyLine,
} from "./money";
import { toExpenseJson } from "./expense-api";

type Admin = Awaited<ReturnType<typeof requireOperator>> extends infer R
  ? R extends { ok: true; admin: infer A }
    ? A
    : never
  : never;

const JOB_STATUSES = [
  "lead",
  "active",
  "quoted",
  "approved",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
] as const;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

async function taxRate(admin: Admin): Promise<number> {
  const { data } = await admin
    .from("site_settings")
    .select("sales_tax_rate")
    .eq("id", 1)
    .maybeSingle<{ sales_tax_rate: number | string | null }>();
  const rate = Number(data?.sales_tax_rate ?? 0);
  return Number.isFinite(rate) ? rate : 0;
}

async function history(
  admin: Admin,
  jobId: string,
  actorId: string,
  action: string,
  detail: Record<string, unknown>,
) {
  await admin.from("project_history").insert({
    job_id: jobId,
    actor_id: actorId,
    action,
    detail,
  });
}

function clientJson(row: Record<string, unknown>) {
  return {
    id: row.id,
    profileId: row.profile_id ?? null,
    companyName: row.company_name ?? null,
    contactName: row.contact_name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    address: row.address ?? null,
    notes: row.notes ?? null,
    portalInvitedAt: row.portal_invited_at ?? null,
    version: row.version ?? 1,
    createdAt: row.created_at,
  };
}

function lineJson(row: Record<string, unknown>) {
  return {
    id: row.id,
    projectId: row.job_id,
    kind: row.kind,
    description: row.description,
    quantity: Number(row.quantity),
    unitPriceCents: row.unit_price_cents,
    taxable: row.taxable,
    position: row.position,
    version: row.version,
  };
}

async function activeLines(admin: Admin, jobId: string) {
  const { data, error } = await admin
    .from("project_line_items")
    .select("*")
    .eq("job_id", jobId)
    .is("deleted_at", null)
    .order("position", { ascending: true });
  return { rows: (data ?? []) as Record<string, unknown>[], error };
}

function moneyLines(rows: Record<string, unknown>[]): MoneyLine[] {
  return rows.map((row) => ({
    kind: row.kind as LineKind,
    quantity: Number(row.quantity),
    unitPriceCents: Number(row.unit_price_cents),
    taxable: Boolean(row.taxable),
  }));
}

export async function listClients() {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin
    .from("clients")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({ clients: (data ?? []).map((row) => clientJson(row as Record<string, unknown>)) });
}

export async function createClient(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const contactName = text(parsed.value.contactName);
  if (!contactName) {
    return apiError(400, "invalid_body", "Contact name is required.", {
      contactName: "Required.",
    });
  }
  const { data, error } = await auth.admin
    .from("clients")
    .insert({
      contact_name: contactName,
      company_name: text(parsed.value.companyName),
      email: text(parsed.value.email),
      phone: text(parsed.value.phone),
      address: text(parsed.value.address),
      notes: text(parsed.value.notes),
    })
    .select("*")
    .single();
  if (error || !data) return apiError(500, "database_error", error?.message ?? "Could not save client.");
  return apiJson({ client: clientJson(data as Record<string, unknown>) }, 201);
}

export async function getClient(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin.from("clients").select("*").eq("id", id).maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(404, "not_found", "Client not found.");
  return apiJson({ client: clientJson(data as Record<string, unknown>) });
}

export async function patchClient(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const current = await auth.admin.from("clients").select("*").eq("id", id).maybeSingle();
  if (current.error) return apiError(500, "database_error", current.error.message);
  if (!current.data) return apiError(404, "not_found", "Client not found.");
  const row = current.data as Record<string, unknown>;
  const check = checkVersion(Number(row.version ?? 1), parsed.value.version);
  if (!check.ok) {
    return apiError(
      check.status,
      check.code,
      check.code === "version_required"
        ? "Send the client version you last read."
        : "Client was updated. Reload and try again.",
    );
  }
  const patch: Record<string, unknown> = { version: Number(row.version) + 1 };
  if (parsed.value.contactName !== undefined) {
    const name = text(parsed.value.contactName);
    if (!name) return apiError(400, "invalid_body", "Contact name cannot be empty.", { contactName: "Required." });
    patch.contact_name = name;
  }
  if (parsed.value.companyName !== undefined) patch.company_name = text(parsed.value.companyName);
  if (parsed.value.email !== undefined) patch.email = text(parsed.value.email);
  if (parsed.value.phone !== undefined) patch.phone = text(parsed.value.phone);
  if (parsed.value.address !== undefined) patch.address = text(parsed.value.address);
  if (parsed.value.notes !== undefined) patch.notes = text(parsed.value.notes);
  const { data, error } = await auth.admin
    .from("clients")
    .update(patch)
    .eq("id", id)
    .eq("version", row.version)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Client was updated. Reload and try again.");
  return apiJson({ client: clientJson(data as Record<string, unknown>) });
}

export async function inviteClient(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) {
    return apiError(
      503,
      "email_not_configured",
      "Set RESEND_API_KEY and RESEND_FROM_EMAIL before sending a portal invite. No email was sent.",
    );
  }
  const { data: client, error } = await auth.admin
    .from("clients")
    .select("id, contact_name, email")
    .eq("id", id)
    .maybeSingle<{ id: string; contact_name: string; email: string | null }>();
  if (error) return apiError(500, "database_error", error.message);
  if (!client) return apiError(404, "not_found", "Client not found.");
  if (!client.email) {
    return apiError(400, "invalid_body", "Add an email before sending a portal invite.", { email: "Required." });
  }
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const { data: linkData, error: linkErr } = await auth.admin.auth.admin.generateLink({
    type: "magiclink",
    email: client.email,
    options: { redirectTo: `${origin}/portal?welcome=1` },
  });
  if (linkErr || !linkData?.properties?.action_link) {
    return apiError(502, "email_failed", linkErr?.message ?? "Could not generate a portal link.");
  }
  const resend = new Resend(apiKey);
  const { error: sendErr } = await resend.emails.send({
    from,
    to: client.email,
    subject: "Your Roachwood Project Portal is Ready",
    text: `Hi ${client.contact_name},\n\nYour project portal is ready:\n${linkData.properties.action_link}\n`,
  });
  if (sendErr) return apiError(502, "email_failed", sendErr.message ?? "Resend rejected the invite. No invite was marked sent.");
  await auth.admin
    .from("clients")
    .update({ portal_invited_at: new Date().toISOString() })
    .eq("id", id);
  return apiJson({ ok: true, emailed: client.email });
}

export async function listProjects() {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin
    .from("jobs")
    .select("id, client_id, title, status, version, created_at")
    .order("created_at", { ascending: false });
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({
    projects: (data ?? []).map((row) => ({
      id: row.id,
      clientId: row.client_id,
      title: row.title,
      status: row.status,
      version: row.version ?? 1,
      createdAt: row.created_at,
    })),
  });
}

export async function createProject(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const clientId = text(parsed.value.clientId);
  const title = text(parsed.value.title);
  const fields: Record<string, string> = {};
  if (!clientId) fields.clientId = "Required.";
  if (!title) fields.title = "Required.";
  if (Object.keys(fields).length) return apiError(400, "invalid_body", "Client and title are required.", fields);
  const status = text(parsed.value.status) ?? "lead";
  if (!(JOB_STATUSES as readonly string[]).includes(status)) {
    return apiError(400, "invalid_body", "Unknown project status.", { status: "Unknown status." });
  }
  const { data, error } = await auth.admin
    .from("jobs")
    .insert({
      client_id: clientId,
      title,
      description: text(parsed.value.description),
      address: text(parsed.value.address),
      status,
    })
    .select("*")
    .single();
  if (error || !data) return apiError(500, "database_error", error?.message ?? "Could not save project.");
  const project = data as Record<string, unknown>;
  await history(auth.admin, String(project.id), auth.userId, "created", { title });
  return apiJson({ project: await projectDetail(auth.admin, project) }, 201);
}

async function projectDetail(admin: Admin, job: Record<string, unknown>) {
  const lines = await activeLines(admin, String(job.id));
  const rate = await taxRate(admin);
  const totals = summarizeLines(moneyLines(lines.rows), rate);
  const { data: expenses } = await admin
    .from("expenses")
    .select("*")
    .eq("job_id", job.id)
    .is("deleted_at", null);
  const { data: invoices } = await admin.from("invoices").select("id, title, status, total, amount_paid, due_date").eq("job_id", job.id);
  const invoiceIds = (invoices ?? []).map((invoice) => invoice.id);
  const { data: payments } = invoiceIds.length
    ? await admin.from("payments").select("id, invoice_id, amount_cents, refunded_cents, method, received_on").in("invoice_id", invoiceIds)
    : { data: [] };
  return {
    id: job.id,
    clientId: job.client_id,
    title: job.title,
    description: job.description ?? null,
    status: job.status,
    address: job.address ?? null,
    version: job.version ?? 1,
    taxRatePercent: rate,
    totals: {
      subtotalCents: totals.subtotalCents,
      taxableCents: totals.taxableCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
    },
    lineItems: lines.rows.map(lineJson),
    expenses: (expenses ?? []).map((row) => toExpenseJson(row as Record<string, unknown>)),
    invoices: invoices ?? [],
    payments: payments ?? [],
  };
}

export async function getProject(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin.from("jobs").select("*").eq("id", id).maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(404, "not_found", "Project not found.");
  return apiJson({ project: await projectDetail(auth.admin, data as Record<string, unknown>) });
}

async function bumpJob(admin: Admin, id: string, version: number) {
  const { data } = await admin
    .from("jobs")
    .update({ version: version + 1 })
    .eq("id", id)
    .eq("version", version)
    .select("version")
    .maybeSingle<{ version: number }>();
  return data;
}

function asBatch(rows: Record<string, unknown>[]): BatchLine[] {
  return rows.map((row) => ({
    id: String(row.id),
    version: Number(row.version),
    description: String(row.description),
    kind: String(row.kind),
    quantity: Number(row.quantity),
    unitPriceCents: Number(row.unit_price_cents),
    taxable: Boolean(row.taxable),
  }));
}

export async function addLineItem(req: Request, projectId: string) {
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
  const kind = text(body.kind) ?? "";
  const description = text(body.description);
  const fields: Record<string, string> = {};
  if (!isLineKind(kind)) fields.kind = "Unknown line kind.";
  if (!description) fields.description = "Required.";
  if (typeof body.quantity !== "number" || body.quantity <= 0) fields.quantity = "Must be greater than zero.";
  if (typeof body.unitPriceCents !== "number" || !Number.isInteger(body.unitPriceCents)) {
    fields.unitPriceCents = "Integer cents required.";
  }
  if (Object.keys(fields).length) return apiError(400, "invalid_body", "Check the line item.", fields);
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw), async () => {
    const job = await auth.admin.from("jobs").select("id, version").eq("id", projectId).maybeSingle<{ id: string; version: number }>();
    if (job.error) return { status: 500, body: { error: { code: "database_error", message: job.error.message } } };
    if (!job.data) return { status: 404, body: { error: { code: "not_found", message: "Project not found." } } };
    const taxable = typeof body.taxable === "boolean" ? body.taxable : defaultTaxable(kind as LineKind);
    const { data, error } = await auth.admin
      .from("project_line_items")
      .insert({
        job_id: projectId,
        kind,
        description,
        quantity: body.quantity,
        unit_price_cents: body.unitPriceCents,
        taxable,
      })
      .select("*")
      .single();
    if (error || !data) {
      return { status: 500, body: { error: { code: "database_error", message: error?.message ?? "Could not add line." } } };
    }
    await bumpJob(auth.admin, projectId, job.data.version ?? 1);
    await history(auth.admin, projectId, auth.userId, "line_added", { lineId: (data as { id: string }).id });
    return { status: 201, body: { lineItem: lineJson(data as Record<string, unknown>) } };
  });
}

export async function patchLineItem(req: Request, projectId: string, lineId: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const { data: line, error } = await auth.admin
    .from("project_line_items")
    .select("*")
    .eq("id", lineId)
    .eq("job_id", projectId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!line) return apiError(404, "not_found", "Line item not found.");
  const row = line as Record<string, unknown>;
  const check = checkVersion(Number(row.version), parsed.value.version);
  if (!check.ok) {
    return apiError(check.status, check.code, "Line item was updated. Reload and try again.");
  }
  const patch: Record<string, unknown> = { version: Number(row.version) + 1 };
  if (parsed.value.description !== undefined) {
    const description = text(parsed.value.description);
    if (!description) return apiError(400, "invalid_body", "Description cannot be empty.");
    patch.description = description;
  }
  if (parsed.value.kind !== undefined) {
    const kind = text(parsed.value.kind) ?? "";
    if (!isLineKind(kind)) return apiError(400, "invalid_body", "Unknown line kind.");
    patch.kind = kind;
  }
  if (parsed.value.quantity !== undefined) patch.quantity = parsed.value.quantity;
  if (parsed.value.unitPriceCents !== undefined) patch.unit_price_cents = parsed.value.unitPriceCents;
  if (parsed.value.taxable !== undefined) patch.taxable = parsed.value.taxable;
  const { data, error: writeError } = await auth.admin
    .from("project_line_items")
    .update(patch)
    .eq("id", lineId)
    .eq("version", row.version)
    .select("*")
    .maybeSingle();
  if (writeError) return apiError(500, "database_error", writeError.message);
  if (!data) return apiError(409, "version_conflict", "Line item was updated. Reload and try again.");
  const job = await auth.admin.from("jobs").select("version").eq("id", projectId).maybeSingle<{ version: number }>();
  if (job.data) await bumpJob(auth.admin, projectId, job.data.version ?? 1);
  await history(auth.admin, projectId, auth.userId, "line_updated", { lineId });
  return apiJson({ lineItem: lineJson(data as Record<string, unknown>) });
}

export async function deleteLineItem(req: Request, projectId: string, lineId: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const version = Number(new URL(req.url).searchParams.get("version"));
  if (!Number.isInteger(version)) {
    return apiError(400, "version_required", "Pass ?version= the line version you last read.");
  }
  const { data, error } = await auth.admin
    .from("project_line_items")
    .update({ deleted_at: new Date().toISOString(), version: version + 1 })
    .eq("id", lineId)
    .eq("job_id", projectId)
    .eq("version", version)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Line item was updated or already removed.");
  const job = await auth.admin.from("jobs").select("version").eq("id", projectId).maybeSingle<{ version: number }>();
  if (job.data) await bumpJob(auth.admin, projectId, job.data.version ?? 1);
  await history(auth.admin, projectId, auth.userId, "line_removed", { lineId });
  return new NextResponse(null, { status: 204 });
}

export async function batchLineItems(req: Request, projectId: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const job = await auth.admin.from("jobs").select("*").eq("id", projectId).maybeSingle();
  if (job.error) return apiError(500, "database_error", job.error.message);
  if (!job.data) return apiError(404, "not_found", "Project not found.");
  const project = job.data as Record<string, unknown>;
  const loaded = await activeLines(auth.admin, projectId);
  if (loaded.error) return apiError(500, "database_error", loaded.error.message);
  const ops = parsed.value.ops as LineOp[];
  if (Array.isArray(ops)) {
    for (const op of ops) {
      if (op.op === "add" && op.taxable === undefined && isLineKind(op.kind)) {
        op.taxable = defaultTaxable(op.kind);
      }
      if ((op.op === "add" || op.op === "update") && op.kind !== undefined && !isLineKind(op.kind)) {
        return apiError(400, "invalid_body", "Unknown line kind.", { kind: op.kind });
      }
    }
  }
  const applied = applyLineOps(asBatch(loaded.rows), Number(project.version ?? 1), parsed.value.version, ops);
  if (!applied.ok) {
    return apiError(applied.status, applied.code, applied.message, applied.fields);
  }
  const bumped = await bumpJob(auth.admin, projectId, Number(project.version ?? 1));
  if (!bumped) return apiError(409, "version_conflict", "Project was updated. Reload and try again.");
  const nextIds = new Set(applied.lines.map((line) => line.id));
  for (const existing of loaded.rows) {
    if (!nextIds.has(String(existing.id))) {
      await auth.admin
        .from("project_line_items")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", existing.id);
    }
  }
  for (let position = 0; position < applied.lines.length; position++) {
    const line = applied.lines[position];
    const prior = loaded.rows.find((row) => row.id === line.id);
    if (!prior) {
      await auth.admin.from("project_line_items").insert({
        id: line.id,
        job_id: projectId,
        kind: line.kind,
        description: line.description,
        quantity: line.quantity,
        unit_price_cents: line.unitPriceCents,
        taxable: line.taxable,
        position,
        version: line.version,
      });
    } else {
      await auth.admin
        .from("project_line_items")
        .update({
          kind: line.kind,
          description: line.description,
          quantity: line.quantity,
          unit_price_cents: line.unitPriceCents,
          taxable: line.taxable,
          position,
          version: line.version,
        })
        .eq("id", line.id);
    }
  }
  await history(auth.admin, projectId, auth.userId, "lines_batched", {
    ops: ops.map((op) => op.op),
  });
  const fresh = await auth.admin.from("jobs").select("*").eq("id", projectId).single();
  return apiJson({ project: await projectDetail(auth.admin, fresh.data as Record<string, unknown>) });
}

export async function projectHistory(_req: Request, projectId: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.admin
    .from("project_history")
    .select("id, action, detail, actor_id, created_at")
    .eq("job_id", projectId)
    .order("created_at", { ascending: false });
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({ history: data ?? [] });
}

export async function convertInquiry(req: Request, inquiryId: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const key = readIdempotencyKey(req);
  if (!key.ok) return key.response;
  const raw = await req.text();
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw || "{}"), async () => {
    const { data: inquiry, error } = await auth.admin
      .from("inquiries")
      .select("*")
      .eq("id", inquiryId)
      .maybeSingle();
    if (error) return { status: 500, body: { error: { code: "database_error", message: error.message } } };
    if (!inquiry) return { status: 404, body: { error: { code: "not_found", message: "Inquiry not found." } } };
    const row = inquiry as Record<string, unknown>;
    if (row.status === "spam") {
      return { status: 400, body: { error: { code: "invalid_transition", message: "Spam inquiries are not converted." } } };
    }
    if (row.status === "converted" && row.client_id && row.job_id) {
      return {
        status: 200,
        body: { clientId: row.client_id, projectId: row.job_id, alreadyConverted: true },
      };
    }
    const name = [row.first_name, row.last_name].filter(Boolean).join(" ") || String(row.email);
    const { data: client, error: clientError } = await auth.admin
      .from("clients")
      .insert({
        contact_name: name,
        email: row.email,
        phone: row.phone,
        notes: row.message,
      })
      .select("id")
      .single<{ id: string }>();
    if (clientError || !client) {
      return { status: 500, body: { error: { code: "database_error", message: clientError?.message ?? "Could not create client." } } };
    }
    const title = text(row.project_type) ?? "New project";
    const { data: job, error: jobError } = await auth.admin
      .from("jobs")
      .insert({
        client_id: client.id,
        title,
        description: text(row.message),
        status: "lead",
      })
      .select("id")
      .single<{ id: string }>();
    if (jobError || !job) {
      return { status: 500, body: { error: { code: "database_error", message: jobError?.message ?? "Could not create project." } } };
    }
    await auth.admin
      .from("inquiries")
      .update({ status: "converted", client_id: client.id, job_id: job.id, version: Number(row.version ?? 1) + 1 })
      .eq("id", inquiryId);
    await history(auth.admin, job.id, auth.userId, "converted_from_inquiry", { inquiryId });
    return { status: 201, body: { clientId: client.id, projectId: job.id, alreadyConverted: false } };
  });
}
