import test from "node:test";
import assert from "node:assert/strict";
import {
  centsToDollarString,
  dollarsToCents,
  lineTotalCents,
  parseDollarsToCents,
  summarizeLines,
} from "./money.ts";

test("dollars and cents round half away from the binary-float trap", () => {
  assert.equal(dollarsToCents(0.1 + 0.2), 30);
  assert.equal(dollarsToCents(19.99), 1999);
  assert.equal(dollarsToCents(1.005), 100);
  assert.equal(centsToDollarString(1999), "19.99");
  assert.equal(centsToDollarString(-250), "-2.50");
  assert.equal(parseDollarsToCents("$1,234.50"), 123450);
  assert.equal(parseDollarsToCents("12.5"), 1250);
  assert.equal(parseDollarsToCents("12.345"), null);
});

test("line totals and tax use integer cents and a percent rate", () => {
  const summary = summarizeLines(
    [
      { kind: "labor", quantity: 2, unitPriceCents: 15000, taxable: true },
      { kind: "materials", quantity: 1, unitPriceCents: 8050, taxable: true },
      { kind: "discount", quantity: 1, unitPriceCents: 5000, taxable: false },
      { kind: "pass_through", quantity: 1, unitPriceCents: 2000, taxable: false },
    ],
    8.05,
  );
  assert.equal(lineTotalCents({ kind: "discount", quantity: 1, unitPriceCents: 5000, taxable: false }), -5000);
  assert.equal(summary.subtotalCents, 30000 + 8050 - 5000 + 2000);
  // Taxable base is labor + materials only.
  assert.equal(summary.taxableCents, 38050);
  assert.equal(summary.taxCents, Math.round((38050 * 8.05) / 100));
  assert.equal(summary.totalCents, summary.subtotalCents + summary.taxCents);
});

test("a zero tax rate adds nothing and a fraction is rejected", () => {
  const summary = summarizeLines(
    [{ kind: "finish", quantity: 1.5, unitPriceCents: 10000, taxable: true }],
    0,
  );
  assert.equal(summary.subtotalCents, 15000);
  assert.equal(summary.taxCents, 0);
  assert.throws(() => summarizeLines([], 0.0805));
  assert.throws(() => summarizeLines([], 100));
});

test("fractional quantity rounds the line once", () => {
  assert.equal(
    lineTotalCents({ kind: "labor", quantity: 1.333, unitPriceCents: 100, taxable: true }),
    133,
  );
});
