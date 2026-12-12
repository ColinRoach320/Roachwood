import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPayment,
  applyRefund,
  deriveInvoiceStatus,
  transitionInvoice,
  type InvoiceSnapshot,
} from "./invoice-status.ts";

function snap(overrides: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot {
  return {
    status: "sent",
    totalCents: 100000,
    paidCents: 0,
    dueDate: "2027-02-01",
    today: "2027-01-15",
    ...overrides,
  };
}

test("status follows balance and due date", () => {
  assert.equal(deriveInvoiceStatus(snap()), "sent");
  assert.equal(deriveInvoiceStatus(snap({ status: "viewed" })), "viewed");
  assert.equal(deriveInvoiceStatus(snap({ paidCents: 40000 })), "partially_paid");
  assert.equal(deriveInvoiceStatus(snap({ paidCents: 100000 })), "paid");
  assert.equal(
    deriveInvoiceStatus(snap({ today: "2027-02-02" })),
    "overdue",
  );
  assert.equal(
    deriveInvoiceStatus(snap({ paidCents: 40000, today: "2027-02-02" })),
    "overdue",
  );
  assert.equal(deriveInvoiceStatus(snap({ status: "void", today: "2027-02-02" })), "void");
  assert.equal(deriveInvoiceStatus(snap({ status: "draft", today: "2027-02-02" })), "draft");
});

test("send, view, remind, and void only move through legal states", () => {
  assert.equal(transitionInvoice(snap({ status: "draft" }), "send").ok, true);
  assert.equal(transitionInvoice(snap(), "send").ok, false);
  const viewed = transitionInvoice(snap(), "view");
  assert.equal(viewed.ok && viewed.status, "viewed");
  assert.equal(transitionInvoice(snap({ status: "draft" }), "remind").ok, false);
  assert.equal(transitionInvoice(snap(), "remind").ok, true);
  assert.equal(transitionInvoice(snap({ paidCents: 1 }), "void").ok, false);
  const voided = transitionInvoice(snap(), "void");
  assert.equal(voided.ok && voided.status, "void");
  assert.equal(transitionInvoice(snap({ status: "void" }), "void").ok, false);
});

test("payments and refunds recompute status and refuse over-application", () => {
  const partial = applyPayment(snap(), 25000);
  assert.equal(partial.ok && partial.status, "partially_paid");
  assert.equal(partial.ok && partial.paidCents, 25000);

  const full = applyPayment(snap({ paidCents: 25000 }), 75000);
  assert.equal(full.ok && full.status, "paid");

  assert.equal(applyPayment(snap({ status: "draft" }), 100).ok, false);
  assert.equal(applyPayment(snap(), 100001).ok, false);
  assert.equal(applyPayment(snap({ status: "void" }), 100).ok, false);

  const late = applyPayment(snap({ today: "2027-03-01" }), 100);
  assert.equal(late.ok && late.status, "overdue");

  const refund = applyRefund(snap({ status: "paid", paidCents: 100000 }), 100000);
  // Due date is still in the future, so a full refund returns to sent.
  assert.equal(refund.ok && refund.status, "sent");
  const lateRefund = applyRefund(
    snap({ status: "paid", paidCents: 100000, today: "2027-03-01" }),
    100000,
  );
  assert.equal(lateRefund.ok && lateRefund.status, "overdue");
  assert.equal(applyRefund(snap({ paidCents: 100 }), 101).ok, false);
});
