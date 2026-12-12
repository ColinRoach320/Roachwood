import test from "node:test";
import assert from "node:assert/strict";
import { freezeInvoiceLines } from "./invoicing.ts";

const labor = {
  id: "labor",
  kind: "labor" as const,
  description: "Install",
  quantity: 1,
  unitPriceCents: 100000,
  taxable: true,
};
const discount = {
  id: "discount",
  kind: "discount" as const,
  description: "Courtesy",
  quantity: 1,
  unitPriceCents: 10000,
  taxable: false,
};

test("deposit freezes a percent and final bills only the remainder", () => {
  const deposit = freezeInvoiceLines({
    sources: [labor, discount],
    kind: "deposit",
    percent: 50,
    invoicedCentsByLine: {},
    taxRatePercent: 0,
  });
  assert.equal(deposit.ok, true);
  if (!deposit.ok) return;
  assert.equal(deposit.lines[0].unitPriceCents, 50000);
  assert.equal(deposit.lines[1].unitPriceCents, 5000);
  assert.equal(deposit.summary.totalCents, 50000 - 5000);

  const finalInvoice = freezeInvoiceLines({
    sources: [labor],
    kind: "final",
    invoicedCentsByLine: { labor: 50000 },
    taxRatePercent: 8,
  });
  assert.equal(finalInvoice.ok, true);
  if (!finalInvoice.ok) return;
  assert.equal(finalInvoice.lines[0].unitPriceCents, 50000);
  assert.equal(finalInvoice.summary.taxCents, 4000);
  assert.equal(finalInvoice.summary.totalCents, 54000);
});

test("a second slice cannot bill more than what remains", () => {
  const progress = freezeInvoiceLines({
    sources: [labor],
    kind: "progress",
    percent: 80,
    invoicedCentsByLine: { labor: 50000 },
    taxRatePercent: 0,
  });
  assert.equal(progress.ok, true);
  if (!progress.ok) return;
  assert.equal(progress.lines[0].unitPriceCents, 50000);

  const empty = freezeInvoiceLines({
    sources: [labor],
    kind: "final",
    invoicedCentsByLine: { labor: 100000 },
    taxRatePercent: 0,
  });
  assert.equal(empty.ok, false);
});

test("deposit requires a percent and unknown lines are rejected", () => {
  assert.equal(
    freezeInvoiceLines({
      sources: [labor],
      kind: "deposit",
      invoicedCentsByLine: {},
      taxRatePercent: 0,
    }).ok,
    false,
  );
  assert.equal(
    freezeInvoiceLines({
      sources: [labor],
      kind: "final",
      lineIds: ["missing"],
      invoicedCentsByLine: {},
      taxRatePercent: 0,
    }).ok,
    false,
  );
});
