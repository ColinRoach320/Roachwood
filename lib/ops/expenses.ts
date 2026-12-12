/**
 * Expense categories, vendor keys, CSV parsing, and the Notion import
 * preview. No database access — the API and the admin screen share this.
 */

import { parseDollarsToCents } from "./money.ts";

export const EXPENSE_CATEGORIES = [
  "tools",
  "materials",
  "hardware",
  "finishes",
  "consumables",
  "fuel_mileage",
  "subcontractor",
  "software",
  "insurance",
  "other",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Still accepted so rows logged before the category change stay valid. */
export const LEGACY_EXPENSE_CATEGORIES = ["labor", "equipment"] as const;

export const VENDOR_KEYS = ["home_depot", "lowes", "rockler", "amazon", "other"] as const;

export type VendorKey = (typeof VENDOR_KEYS)[number];

export interface ExpenseDraft {
  date: string;
  amountCents: number;
  category: ExpenseCategory | (typeof LEGACY_EXPENSE_CATEGORIES)[number];
  vendorKey: VendorKey;
  vendor: string | null;
  notes: string | null;
  projectName: string | null;
  externalKey: string | null;
}

export interface ImportMapping {
  date: string;
  amount: string;
  category?: string;
  vendor?: string;
  notes?: string;
  project?: string;
  externalId?: string;
}

export interface ImportReady extends ExpenseDraft {
  row: number;
  projectId: string | null;
}

export interface ImportSkip {
  row: number;
  reason: "after_cutoff" | "duplicate" | "unknown_project" | "empty";
  detail?: string;
}

export interface ImportError {
  row: number;
  message: string;
}

export interface ImportPreview {
  cutoffDate: string;
  ready: ImportReady[];
  skipped: ImportSkip[];
  errors: ImportError[];
}

const CATEGORY_ALIASES: Record<string, ExpenseDraft["category"]> = {
  tool: "tools",
  tools: "tools",
  material: "materials",
  materials: "materials",
  hardware: "hardware",
  finish: "finishes",
  finishes: "finishes",
  paint: "finishes",
  stain: "finishes",
  consumable: "consumables",
  consumables: "consumables",
  supply: "consumables",
  supplies: "consumables",
  fuel: "fuel_mileage",
  mileage: "fuel_mileage",
  fuel_mileage: "fuel_mileage",
  gas: "fuel_mileage",
  sub: "subcontractor",
  subcontractor: "subcontractor",
  software: "software",
  subscription: "software",
  insurance: "insurance",
  labor: "labor",
  equipment: "equipment",
  other: "other",
};

export function isExpenseCategory(value: string): value is ExpenseDraft["category"] {
  return (
    (EXPENSE_CATEGORIES as readonly string[]).includes(value) ||
    (LEGACY_EXPENSE_CATEGORIES as readonly string[]).includes(value)
  );
}

export function isVendorKey(value: string): value is VendorKey {
  return (VENDOR_KEYS as readonly string[]).includes(value);
}

export function normalizeCategory(raw: string | null | undefined): ExpenseDraft["category"] {
  if (!raw) return "other";
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return CATEGORY_ALIASES[key] ?? "other";
}

export function normalizeVendor(raw: string | null | undefined): {
  vendorKey: VendorKey;
  vendor: string | null;
} {
  const text = raw?.trim() ?? "";
  if (!text) return { vendorKey: "other", vendor: null };
  const key = text.toLowerCase().replace(/['’.]/g, "");
  if (key.includes("home depot")) return { vendorKey: "home_depot", vendor: text };
  if (key.includes("lowe")) return { vendorKey: "lowes", vendor: text };
  if (key.includes("rockler")) return { vendorKey: "rockler", vendor: text };
  if (key.includes("amazon") || key === "amzn") return { vendorKey: "amazon", vendor: text };
  return { vendorKey: "other", vendor: text };
}

/** Minimal CSV reader: commas, quotes, and escaped quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell.trim());
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell.trim());
      cell = "";
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      continue;
    }
    cell += ch;
  }
  row.push(cell.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

function parseDate(raw: string): string | null {
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!us) return null;
  const month = us[1].padStart(2, "0");
  const day = us[2].padStart(2, "0");
  return `${us[3]}-${month}-${day}`;
}

export function previewExpenseImport(input: {
  csv: string;
  mapping: ImportMapping;
  cutoffDate: string;
  projects: { id: string; title: string }[];
  existingExternalKeys: string[];
}): ImportPreview {
  const table = parseCsv(input.csv);
  const header = table[0] ?? [];
  const index = new Map(header.map((name, i) => [name, i]));
  const ready: ImportReady[] = [];
  const skipped: ImportSkip[] = [];
  const errors: ImportError[] = [];
  const seen = new Set(input.existingExternalKeys);
  const projects = new Map(
    input.projects.map((project) => [project.title.trim().toLowerCase(), project.id]),
  );

  function col(row: string[], name: string | undefined): string {
    if (!name) return "";
    const at = index.get(name);
    if (at === undefined) return "";
    return row[at] ?? "";
  }

  if (!input.mapping.date || !input.mapping.amount) {
    errors.push({ row: 1, message: "Mapping needs date and amount columns." });
    return { cutoffDate: input.cutoffDate, ready, skipped, errors };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.cutoffDate)) {
    errors.push({ row: 0, message: "Cutoff date must be YYYY-MM-DD." });
    return { cutoffDate: input.cutoffDate, ready, skipped, errors };
  }
  if (!header.includes(input.mapping.date) || !header.includes(input.mapping.amount)) {
    errors.push({
      row: 1,
      message: "The CSV header is missing the mapped date or amount column.",
    });
    return { cutoffDate: input.cutoffDate, ready, skipped, errors };
  }

  for (let i = 1; i < table.length; i++) {
    const rowNumber = i + 1;
    const source = table[i];
    const dateRaw = col(source, input.mapping.date);
    const amountRaw = col(source, input.mapping.amount);
    if (!dateRaw && !amountRaw) {
      skipped.push({ row: rowNumber, reason: "empty" });
      continue;
    }
    const date = parseDate(dateRaw);
    const amountCents = parseDollarsToCents(amountRaw);
    if (!date || amountCents === null || amountCents <= 0) {
      errors.push({
        row: rowNumber,
        message: "Date must be YYYY-MM-DD or M/D/YYYY and amount must be a positive dollar value.",
      });
      continue;
    }
    if (date > input.cutoffDate) {
      skipped.push({
        row: rowNumber,
        reason: "after_cutoff",
        detail: "Enter this one in the app so it is not imported twice.",
      });
      continue;
    }
    const externalKey = col(source, input.mapping.externalId) || null;
    if (externalKey && seen.has(externalKey)) {
      skipped.push({ row: rowNumber, reason: "duplicate" });
      continue;
    }
    const projectName = col(source, input.mapping.project) || null;
    let projectId: string | null = null;
    if (projectName) {
      projectId = projects.get(projectName.trim().toLowerCase()) ?? null;
      if (!projectId) {
        skipped.push({
          row: rowNumber,
          reason: "unknown_project",
          detail: projectName,
        });
        continue;
      }
    }
    const vendor = normalizeVendor(col(source, input.mapping.vendor) || null);
    if (externalKey) seen.add(externalKey);
    ready.push({
      row: rowNumber,
      date,
      amountCents,
      category: normalizeCategory(col(source, input.mapping.category)),
      vendorKey: vendor.vendorKey,
      vendor: vendor.vendor,
      notes: col(source, input.mapping.notes) || null,
      projectName,
      projectId,
      externalKey,
    });
  }

  return { cutoffDate: input.cutoffDate, ready, skipped, errors };
}

export interface SummaryRow {
  category: string | null;
  vendorKey: string | null;
  month: string;
  projectId: string | null;
  amountCents: number;
}

export function summarizeExpenseRows(rows: SummaryRow[]) {
  const byCategory = new Map<string, number>();
  const byVendor = new Map<string, number>();
  const byMonth = new Map<string, number>();
  const byProject = new Map<string, number>();
  let totalCents = 0;
  for (const row of rows) {
    totalCents += row.amountCents;
    const category = row.category ?? "uncategorized";
    const vendor = row.vendorKey ?? "unspecified";
    const project = row.projectId ?? "overhead";
    byCategory.set(category, (byCategory.get(category) ?? 0) + row.amountCents);
    byVendor.set(vendor, (byVendor.get(vendor) ?? 0) + row.amountCents);
    byMonth.set(row.month, (byMonth.get(row.month) ?? 0) + row.amountCents);
    byProject.set(project, (byProject.get(project) ?? 0) + row.amountCents);
  }
  const entries = (map: Map<string, number>, key: string) =>
    [...map.entries()]
      .map(([name, amountCents]) => ({ [key]: name, amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents);
  return {
    totalCents,
    byCategory: entries(byCategory, "category"),
    byVendor: entries(byVendor, "vendorKey"),
    byMonth: entries(byMonth, "month").sort((a, b) =>
      String(a.month).localeCompare(String(b.month)),
    ),
    byProject: entries(byProject, "projectId"),
  };
}
