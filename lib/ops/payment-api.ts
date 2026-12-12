import { apiError, apiJson, readIdempotencyKey, readJson } from "./http";
import { fingerprintBody, requireOperator, withIdempotency } from "./session";
import { checkVersion } from "./concurrency";
import { centsToDollarString } from "./money";
import { deriveInvoiceStatus, type InvoiceStatus } from "./invoice-status";
import { phoenixToday } from "./invoicing";

type Admin = Awaited<ReturnType<typeof requireOperator>> extends infer R
  ? R extends { ok: true; admin: infer A }
    ? A
    : never
  : never;

const MANUAL = ["check", "cash", "zelle", "venmo"] as const;

function paymentJson(row: Record<string, unknown>) {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    amountCents: row.amount_cents,
    refundedCents: row.refunded_cents ?? 0,
    method: row.method,
    reference: row.reference ?? null,
    receivedOn: row.received_on,
    notes: row.notes ?? null,
    version: row.version ?? 1,
    stripePaymentIntentId: row.stripe_payment_intent_id ?? null,
  };
}

export async function syncInvoiceFromPayments(admin: Admin, invoiceId: string) {
  const draws = await admin
    .from("invoice_draws")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", invoiceId);
  if ((draws.count ?? 0) > 0) {
    return {
      ok: false as const,
      code: "use_draw",
      message: "This invoice is split into draws. Record the payment on a draw.",
    };
  }
  const invoice = await admin.from("invoices").select("*").eq("id", invoiceId).maybeSingle();
  if (invoice.error || !invoice.data) {
    return { ok: false as const, code: "not_found", message: "Invoice not found." };
  }
  const row = invoice.data as Record<string, unknown>;
  if (row.status === "void") {
    return { ok: false as const, code: "invalid_transition", message: "A void invoice cannot take a payment." };
  }
  const payments = await admin
    .from("payments")
    .select("amount_cents, refunded_cents")
    .eq("invoice_id", invoiceId);
  if (payments.error) return { ok: false as const, code: "database_error", message: payments.error.message };
  const paidCents = (payments.data ?? []).reduce(
    (sum, payment) => sum + Number(payment.amount_cents) - Number(payment.refunded_cents ?? 0),
    0,
  );
  const totalCents = Math.round(Number(row.total ?? 0) * 100);
  const status = deriveInvoiceStatus({
    status: (row.status === "draft" ? "sent" : row.status) as InvoiceStatus,
    totalCents,
    paidCents,
    dueDate: (row.due_date as string | null) ?? null,
    today: phoenixToday(),
  });
  const stored = row.status === "draft" && paidCents === 0 ? "draft" : status;
  await admin
    .from("invoices")
    .update({
      amount_paid: centsToDollarString(paidCents),
      status: stored,
      paid_at: stored === "paid" ? (row.paid_at ?? new Date().toISOString()) : null,
    })
    .eq("id", invoiceId);
  return { ok: true as const, status: stored, paidCents, totalCents };
}

export async function recordPayment(req: Request, invoiceId: string) {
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
  const amountCents = body.amountCents;
  const method = body.method;
  if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
    return apiError(400, "invalid_body", "amountCents must be a positive integer.", { amountCents: "Required." });
  }
  if (typeof method !== "string" || !(MANUAL as readonly string[]).includes(method)) {
    return apiError(400, "invalid_body", "Method must be check, cash, zelle, or venmo.", { method: "Required." });
  }
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw), async () => {
    const invoice = await auth.admin.from("invoices").select("id, status, total, amount_paid").eq("id", invoiceId).maybeSingle();
    if (!invoice.data) return { status: 404, body: { error: { code: "not_found", message: "Invoice not found." } } };
    const row = invoice.data as Record<string, unknown>;
    const draws = await auth.admin
      .from("invoice_draws")
      .select("id", { count: "exact", head: true })
      .eq("invoice_id", invoiceId);
    if ((draws.count ?? 0) > 0) {
      return {
        status: 409,
        body: { error: { code: "use_draw", message: "This invoice is split into draws. Record the payment on a draw." } },
      };
    }
    if (row.status === "draft" || row.status === "void") {
      return {
        status: 409,
        body: { error: { code: "invalid_transition", message: row.status === "void" ? "A void invoice cannot take a payment." : "Send the invoice before recording a payment." } },
      };
    }
    const balance = Math.round(Number(row.total ?? 0) * 100) - Math.round(Number(row.amount_paid ?? 0) * 100);
    if (amountCents > balance) {
      return { status: 400, body: { error: { code: "amount_exceeds_balance", message: "Payment is larger than the remaining balance." } } };
    }
    const { data, error } = await auth.admin
      .from("payments")
      .insert({
        invoice_id: invoiceId,
        amount_cents: amountCents,
        method,
        reference: typeof body.reference === "string" ? body.reference : null,
        received_on: typeof body.receivedOn === "string" ? body.receivedOn : undefined,
        notes: typeof body.notes === "string" ? body.notes : null,
      })
      .select("*")
      .single();
    if (error || !data) {
      return { status: 500, body: { error: { code: "database_error", message: error?.message ?? "Could not record payment." } } };
    }
    const synced = await syncInvoiceFromPayments(auth.admin, invoiceId);
    if (!synced.ok) {
      return { status: synced.code === "use_draw" ? 409 : 500, body: { error: { code: synced.code, message: synced.message } } };
    }
    return { status: 201, body: { payment: paymentJson(data as Record<string, unknown>), invoiceStatus: synced.status } };
  });
}

export async function listPayments(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const invoiceId = new URL(req.url).searchParams.get("invoiceId");
  let query = auth.admin.from("payments").select("*").order("received_on", { ascending: false });
  if (invoiceId) query = query.eq("invoice_id", invoiceId);
  const { data, error } = await query;
  if (error) return apiError(500, "database_error", error.message);
  return apiJson({ payments: (data ?? []).map((row) => paymentJson(row as Record<string, unknown>)) });
}

export async function patchPayment(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const current = await auth.admin.from("payments").select("*").eq("id", id).maybeSingle();
  if (!current.data) return apiError(404, "not_found", "Payment not found.");
  const row = current.data as Record<string, unknown>;
  if (row.stripe_payment_intent_id) {
    return apiError(409, "invalid_transition", "Stripe payments are not edited here.");
  }
  const check = checkVersion(Number(row.version ?? 1), parsed.value.version);
  if (!check.ok) return apiError(check.status, check.code, "Payment was updated. Reload and try again.");
  const patch: Record<string, unknown> = { version: Number(row.version ?? 1) + 1 };
  if (typeof parsed.value.reference === "string") patch.reference = parsed.value.reference;
  if (typeof parsed.value.notes === "string") patch.notes = parsed.value.notes;
  if (typeof parsed.value.receivedOn === "string") patch.received_on = parsed.value.receivedOn;
  const { data, error } = await auth.admin
    .from("payments")
    .update(patch)
    .eq("id", id)
    .eq("version", row.version ?? 1)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Payment was updated. Reload and try again.");
  return apiJson({ payment: paymentJson(data as Record<string, unknown>) });
}

export async function refundPayment(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const amountCents = parsed.value.amountCents;
  if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
    return apiError(400, "invalid_body", "amountCents must be a positive integer.");
  }
  const current = await auth.admin.from("payments").select("*").eq("id", id).maybeSingle();
  if (!current.data) return apiError(404, "not_found", "Payment not found.");
  const row = current.data as Record<string, unknown>;
  const check = checkVersion(Number(row.version ?? 1), parsed.value.version);
  if (!check.ok) return apiError(check.status, check.code, "Payment was updated. Reload and try again.");
  const refundable = Number(row.amount_cents) - Number(row.refunded_cents ?? 0);
  if (amountCents > refundable) {
    return apiError(400, "amount_exceeds_balance", "Refund is larger than the amount still paid.");
  }
  const { data, error } = await auth.admin
    .from("payments")
    .update({
      refunded_cents: Number(row.refunded_cents ?? 0) + amountCents,
      version: Number(row.version ?? 1) + 1,
    })
    .eq("id", id)
    .eq("version", row.version ?? 1)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Payment was updated. Reload and try again.");
  const synced = await syncInvoiceFromPayments(auth.admin, String(row.invoice_id));
  if (!synced.ok && synced.code !== "use_draw") {
    return apiError(500, synced.code, synced.message);
  }
  return apiJson({
    payment: paymentJson(data as Record<string, unknown>),
    invoiceStatus: synced.ok ? synced.status : null,
  });
}
