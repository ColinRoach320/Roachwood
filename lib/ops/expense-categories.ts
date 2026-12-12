/**
 * Notion Expenses categories. The display label is the source of truth
 * for CSV import. The slug is what we store.
 *
 * These are the only categories offered on new expenses. An earlier
 * website draft used hardware, finishes, consumables, software,
 * insurance, other, and fuel_mileage. Those are not live options.
 * Rows already stored as labor, equipment, or other (the original
 * database check) stay valid so the migration does not fail; they are
 * not choices on the form.
 */
export const NOTION_CATEGORIES = [
  { slug: "materials", label: "Materials" },
  { slug: "tools", label: "Tools" },
  { slug: "fuel", label: "Fuel" },
  { slug: "subcontractor", label: "Subcontractor" },
  { slug: "uniform_apparel", label: "Uniform/Apparel" },
  { slug: "ppe", label: "PPE" },
  { slug: "office_overhead", label: "Office Expense/Overhead" },
] as const;

export type ExpenseCategorySlug = (typeof NOTION_CATEGORIES)[number]["slug"];

export type UnmappedCategoryReason =
  | "retired_equipment"
  | "retired_insurance_license"
  | "unknown"
  | "blank";

export type CategoryMatch =
  | { status: "mapped"; category: ExpenseCategorySlug; label: string }
  | { status: "unmapped"; raw: string; reason: UnmappedCategoryReason; message: string };

const BY_LABEL = new Map(
  NOTION_CATEGORIES.map((category) => [category.label.toLowerCase(), category]),
);
const BY_SLUG = new Map(NOTION_CATEGORIES.map((category) => [category.slug, category]));

export function categoryLabel(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return BY_SLUG.get(slug as ExpenseCategorySlug)?.label ?? null;
}

export function isExpenseCategory(value: string): value is ExpenseCategorySlug {
  return BY_SLUG.has(value as ExpenseCategorySlug);
}

function slugKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Match a Notion CSV cell to a live category. Comparison is the display
 * label, case-insensitive, or the stored slug. Unknown labels are never
 * coerced. Equipment and Insurance License are called out because Notion
 * retired them and this import must not guess a replacement.
 */
export function matchNotionCategory(raw: string | null | undefined): CategoryMatch {
  const text = raw?.trim() ?? "";
  if (!text) {
    return {
      status: "unmapped",
      raw: "",
      reason: "blank",
      message: "Category is blank. Saved for review with no category assigned.",
    };
  }
  const labelHit = BY_LABEL.get(text.toLowerCase());
  if (labelHit) {
    return { status: "mapped", category: labelHit.slug, label: labelHit.label };
  }
  const slugHit = BY_SLUG.get(slugKey(text) as ExpenseCategorySlug);
  if (slugHit) {
    return { status: "mapped", category: slugHit.slug, label: slugHit.label };
  }
  const key = slugKey(text);
  if (key === "equipment") {
    return {
      status: "unmapped",
      raw: text,
      reason: "retired_equipment",
      message:
        "Equipment was retired in Notion and split into Uniform/Apparel and PPE. This import does not guess which one.",
    };
  }
  if (key === "insurance_license") {
    return {
      status: "unmapped",
      raw: text,
      reason: "retired_insurance_license",
      message:
        "Insurance License was removed in Notion. The row is kept for review and not dropped.",
    };
  }
  return {
    status: "unmapped",
    raw: text,
    reason: "unknown",
    message: `No Notion category matches "${text}". It is listed for review and not assigned a guessed category.`,
  };
}
