import test from "node:test";
import assert from "node:assert/strict";
import { paymentFromCheckout } from "./stripe-event.ts";

test("checkout payments stay in cents and distinguish card from ACH", () => {
  const card = paymentFromCheckout({
    livemode: false,
    amount_total: 15050,
    payment_intent: "pi_test_1",
    metadata: { invoice_id: "inv_1" },
    payment_method_types: ["card"],
  });
  assert.equal(card.ok, true);
  if (!card.ok) return;
  assert.equal(card.payment.amountCents, 15050);
  assert.equal(card.payment.method, "card");
  assert.equal(card.payment.paymentIntentId, "pi_test_1");

  const ach = paymentFromCheckout({
    livemode: false,
    amount_total: 2000,
    payment_intent: { id: "pi_test_ach" },
    metadata: { invoice_id: "inv_1", draw_id: "draw_1" },
    payment_method_types: ["us_bank_account"],
  });
  assert.equal(ach.ok && ach.payment.method, "ach");
  assert.equal(ach.ok && ach.payment.drawId, "draw_1");
});

test("live mode and unrelated sessions are ignored", () => {
  assert.deepEqual(
    paymentFromCheckout({
      livemode: true,
      amount_total: 100,
      payment_intent: "pi_live",
      metadata: { invoice_id: "inv_1" },
    }),
    { ok: false, reason: "live_mode" },
  );
  assert.equal(
    paymentFromCheckout({
      livemode: false,
      amount_total: 100,
      payment_intent: null,
      metadata: {},
    }).ok,
    false,
  );
});
