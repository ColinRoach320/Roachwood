export type StripeTender = "card" | "ach";

export interface CheckoutPayment {
  amountCents: number;
  method: StripeTender;
  invoiceId: string | null;
  drawId: string | null;
  paymentIntentId: string | null;
}

/**
 * Read a Checkout Session into a ledger payment. Live-mode sessions are
 * refused so a live webhook cannot mark a Roachwood invoice paid.
 * Amount stays in integer cents.
 */
export function paymentFromCheckout(session: {
  livemode?: boolean;
  amount_total: number | null;
  payment_intent: string | { id: string } | null;
  metadata: { invoice_id?: string; draw_id?: string } | null;
  payment_method_types?: string[] | null;
}): { ok: true; payment: CheckoutPayment } | { ok: false; reason: "live_mode" | "unrelated" | "missing_amount" } {
  if (session.livemode) return { ok: false, reason: "live_mode" };
  const invoiceId = session.metadata?.invoice_id ?? null;
  const drawId = session.metadata?.draw_id ?? null;
  if (!invoiceId && !drawId) return { ok: false, reason: "unrelated" };
  if (session.amount_total == null || !Number.isInteger(session.amount_total) || session.amount_total <= 0) {
    return { ok: false, reason: "missing_amount" };
  }
  const types = session.payment_method_types ?? [];
  const method: StripeTender = types.includes("us_bank_account") ? "ach" : "card";
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);
  return {
    ok: true,
    payment: {
      amountCents: session.amount_total,
      method,
      invoiceId,
      drawId,
      paymentIntentId,
    },
  };
}
