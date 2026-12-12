/**
 * Money math in integer cents.
 *
 * Existing invoice and expense columns stay `numeric` dollars so the
 * workshop UI keeps working. The operations API converts at the
 * boundary with these helpers. New line-item tables store cents.
 *
 * Tax rates match the workshop forms: a percent (8.05 means 8.05%),
 * not a fraction. Arizona TPT is never hard-coded; callers pass the
 * rate stored on site settings.
 */

export type LineKind =
  | "labor"
  | "materials"
  | "finish"
  | "install"
  | "delivery"
  | "discount"
  | "pass_through";

export interface MoneyLine {
  quantity: number;
  unitPriceCents: number;
  kind: LineKind;
  taxable: boolean;
}

export interface LineSummary {
  subtotalCents: number;
  taxableCents: number;
  taxCents: number;
  totalCents: number;
}

const KINDS = new Set<LineKind>([
  "labor",
  "materials",
  "finish",
  "install",
  "delivery",
  "discount",
  "pass_through",
]);

export function isLineKind(value: string): value is LineKind {
  return KINDS.has(value as LineKind);
}

/** Kinds that default to non-taxable. The flag can still be overridden. */
export function defaultTaxable(kind: LineKind): boolean {
  return kind !== "discount" && kind !== "pass_through";
}

export function dollarsToCents(dollars: number): number {
  if (!Number.isFinite(dollars)) {
    throw new Error("Amount is not a finite number.");
  }
  return Math.round(dollars * 100);
}

/** Parse a user-entered dollar string ("$1,234.50") into cents. */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/[$,\s]/g, "");
  if (!cleaned || !/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const negative = cleaned.startsWith("-");
  const [whole, frac = ""] = cleaned.replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** Exact decimal string for a Postgres numeric column. No binary float. */
export function centsToDollarString(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new Error("Cents must be a safe integer.");
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${dollars}.${String(rem).padStart(2, "0")}`;
}

export function lineTotalCents(line: MoneyLine): number {
  if (!Number.isFinite(line.quantity) || line.quantity < 0) {
    throw new Error("Quantity must be zero or positive.");
  }
  if (!Number.isSafeInteger(line.unitPriceCents)) {
    throw new Error("Unit price must be integer cents.");
  }
  const total = Math.round(line.quantity * line.unitPriceCents);
  if (line.kind === "discount") return -Math.abs(total);
  return total;
}

/**
 * `taxRatePercent` is a percent (8.05 = 8.05%). Values outside
 * 0 inclusive .. 100 exclusive are rejected so a fraction like 0.0805
 * cannot be applied by accident, and 100% is not a sales-tax rate.
 */
export function summarizeLines(
  lines: MoneyLine[],
  taxRatePercent: number,
): LineSummary {
  if (!Number.isFinite(taxRatePercent) || taxRatePercent < 0 || taxRatePercent >= 100) {
    throw new Error("Tax rate must be a percent from 0 up to but not including 100.");
  }
  // 0.0805 is a fraction someone meant as 8.05%. Real TPT percents are
  // at least 1 when a city charges tax. 0 remains valid (tax off).
  if (taxRatePercent > 0 && taxRatePercent < 1) {
    throw new Error("Tax rate must be a percent such as 8.05, not a fraction.");
  }
  let subtotalCents = 0;
  let taxableCents = 0;
  for (const line of lines) {
    const total = lineTotalCents(line);
    subtotalCents += total;
    if (line.taxable && total > 0) taxableCents += total;
  }
  const taxCents = Math.round((taxableCents * taxRatePercent) / 100);
  return {
    subtotalCents,
    taxableCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
  };
}
