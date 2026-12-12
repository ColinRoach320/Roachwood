/**
 * Invoice status machine.
 *
 * Stored status is one of the values below. Overdue and partially_paid
 * are derived from the balance and due date so a late partial payment
 * does not get stuck as "sent". Void and draft are sticky until an
 * explicit action moves them.
 */

export const INVOICE_STATUSES = [
  "draft",
  "sent",
  "viewed",
  "partially_paid",
  "paid",
  "overdue",
  "void",
] as const;

export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface InvoiceSnapshot {
  status: InvoiceStatus;
  totalCents: number;
  paidCents: number;
  /** YYYY-MM-DD, or null when no due date was set. */
  dueDate: string | null;
  /** YYYY-MM-DD in the shop's calendar (America/Phoenix). */
  today: string;
}

export type InvoiceAction = "send" | "view" | "remind" | "void";

export type TransitionResult =
  | { ok: true; status: InvoiceStatus }
  | { ok: false; code: string; message: string };

export function isInvoiceStatus(value: string): value is InvoiceStatus {
  return (INVOICE_STATUSES as readonly string[]).includes(value);
}

export function deriveInvoiceStatus(snapshot: InvoiceSnapshot): InvoiceStatus {
  if (snapshot.status === "void") return "void";
  if (snapshot.status === "draft") return "draft";

  const balance = snapshot.totalCents - snapshot.paidCents;
  if (snapshot.paidCents > 0 && balance <= 0) return "paid";

  const pastDue = Boolean(snapshot.dueDate && snapshot.dueDate < snapshot.today);
  if (pastDue && balance > 0) return "overdue";
  if (snapshot.paidCents > 0 && balance > 0) return "partially_paid";
  if (snapshot.status === "viewed") return "viewed";
  return "sent";
}

export function transitionInvoice(
  snapshot: InvoiceSnapshot,
  action: InvoiceAction,
): TransitionResult {
  const current = deriveInvoiceStatus(snapshot);

  if (action === "send") {
    if (current !== "draft") {
      return {
        ok: false,
        code: "invalid_transition",
        message: "Only a draft invoice can be sent.",
      };
    }
    return { ok: true, status: "sent" };
  }

  if (action === "view") {
    if (current === "sent") return { ok: true, status: "viewed" };
    if (current === "viewed" || current === "partially_paid" || current === "paid" || current === "overdue") {
      return { ok: true, status: current };
    }
    return {
      ok: false,
      code: "invalid_transition",
      message: "This invoice cannot be marked viewed.",
    };
  }

  if (action === "remind") {
    if (current === "sent" || current === "viewed" || current === "partially_paid" || current === "overdue") {
      return { ok: true, status: current };
    }
    return {
      ok: false,
      code: "invalid_transition",
      message: "Reminders go out only for open invoices that have been sent.",
    };
  }

  if (snapshot.paidCents > 0) {
    return {
      ok: false,
      code: "invalid_transition",
      message: "Refund recorded payments before voiding this invoice.",
    };
  }
  if (current === "void") {
    return { ok: false, code: "invalid_transition", message: "Invoice is already void." };
  }
  if (current === "paid") {
    return { ok: false, code: "invalid_transition", message: "A paid invoice cannot be voided." };
  }
  return { ok: true, status: "void" };
}

export interface PaymentResult {
  ok: true;
  status: InvoiceStatus;
  paidCents: number;
}

export type PaymentError = { ok: false; code: string; message: string };

/**
 * Record a successful payment against the balance. Rejects drafts,
 * voids, non-positive amounts, and amounts above the remaining balance.
 */
export function applyPayment(
  snapshot: InvoiceSnapshot,
  amountCents: number,
): PaymentResult | PaymentError {
  const current = deriveInvoiceStatus(snapshot);
  if (current === "void") {
    return { ok: false, code: "invalid_transition", message: "A void invoice cannot take a payment." };
  }
  if (current === "draft") {
    return { ok: false, code: "invalid_transition", message: "Send the invoice before recording a payment." };
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return { ok: false, code: "invalid_amount", message: "Payment amount must be a positive number of cents." };
  }
  const balance = snapshot.totalCents - snapshot.paidCents;
  if (amountCents > balance) {
    return {
      ok: false,
      code: "amount_exceeds_balance",
      message: "Payment is larger than the remaining balance.",
    };
  }
  const paidCents = snapshot.paidCents + amountCents;
  const status = deriveInvoiceStatus({ ...snapshot, status: current, paidCents });
  return { ok: true, status, paidCents };
}

/** Reduce recorded payments. `amountCents` is the refund, not the new balance. */
export function applyRefund(
  snapshot: InvoiceSnapshot,
  amountCents: number,
): PaymentResult | PaymentError {
  const current = deriveInvoiceStatus(snapshot);
  if (current === "void") {
    return { ok: false, code: "invalid_transition", message: "A void invoice has no payment to refund." };
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return { ok: false, code: "invalid_amount", message: "Refund amount must be a positive number of cents." };
  }
  if (amountCents > snapshot.paidCents) {
    return {
      ok: false,
      code: "amount_exceeds_balance",
      message: "Refund is larger than the amount paid.",
    };
  }
  const paidCents = snapshot.paidCents - amountCents;
  const status = deriveInvoiceStatus({
    ...snapshot,
    status: paidCents === 0 && current !== "draft" ? "sent" : current,
    paidCents,
  });
  return { ok: true, status, paidCents };
}
