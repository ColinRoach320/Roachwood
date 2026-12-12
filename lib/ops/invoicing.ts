import { lineTotalCents, summarizeLines, type LineKind, type LineSummary, type MoneyLine } from "./money.ts";

export type InvoiceKind = "deposit" | "progress" | "final";

export interface BillableLine {
  id: string;
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  taxable: boolean;
}

export interface FrozenLine {
  sourceLineId: string;
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  taxable: boolean;
}

export type FreezeResult =
  | { ok: true; lines: FrozenLine[]; summary: LineSummary }
  | { ok: false; message: string };

function signedCents(line: Pick<BillableLine, "kind" | "quantity" | "unitPriceCents" | "taxable">): number {
  return lineTotalCents({
    kind: line.kind,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    taxable: line.taxable,
  });
}

/**
 * Copy project lines into invoice lines that will not change later.
 * Deposit and progress bill a percent of each selected line, capped at
 * what has not already been invoiced. Final bills whatever is left.
 */
export function freezeInvoiceLines(input: {
  sources: BillableLine[];
  kind: InvoiceKind;
  lineIds?: string[];
  percent?: number;
  invoicedCentsByLine: Record<string, number>;
  taxRatePercent: number;
}): FreezeResult {
  const ids = input.lineIds ? new Set(input.lineIds) : null;
  if (ids) {
    for (const id of ids) {
      if (!input.sources.some((line) => line.id === id)) {
        return { ok: false, message: `Line ${id} is not on this project.` };
      }
    }
  }
  let percent = 100;
  if (input.kind !== "final") {
    if (typeof input.percent !== "number" || !Number.isInteger(input.percent) || input.percent < 1 || input.percent > 100) {
      return { ok: false, message: "Deposit and progress invoices need a percent from 1 to 100." };
    }
    percent = input.percent;
  }

  const lines: FrozenLine[] = [];
  for (const source of input.sources) {
    if (ids && !ids.has(source.id)) continue;
    const full = signedCents(source);
    const remaining = full - (input.invoicedCentsByLine[source.id] ?? 0);
    if (remaining === 0) continue;
    let billed = input.kind === "final" ? remaining : Math.round((full * percent) / 100);
    if (billed === 0) continue;
    if (Math.sign(billed) !== Math.sign(remaining) || Math.abs(billed) > Math.abs(remaining)) {
      billed = remaining;
    }
    lines.push({
      sourceLineId: source.id,
      kind: source.kind,
      description: source.description,
      quantity: 1,
      unitPriceCents: source.kind === "discount" ? Math.abs(billed) : billed,
      taxable: source.taxable,
    });
  }
  if (lines.length === 0) {
    return { ok: false, message: "Nothing left to invoice on the selected lines." };
  }
  const summary = summarizeLines(lines as MoneyLine[], input.taxRatePercent);
  return { ok: true, lines, summary };
}

export function phoenixToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Phoenix" }).format(now);
}
