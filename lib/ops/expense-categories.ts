/**
 * Notion Expenses categories. The display label is the source of truth
 * for CSV import. The slug is what we store.
 *
 * These eight are the only categories offered on new expenses.
 * Hardware, finishes, and consumables import as Materials.
 * Software imports as Office Expense/Overhead.
 * Fuel/Mileage imports as Fuel.
 * There is no Other catch-all.
 */
export const NOTION_CATEGORIES = [
  { slug: "materials", label: "Materials" },
  { slug: "tools", label: "Tools" },
  { slug: "fuel", label: "Fuel" },
  { slug: "subcontractor", label: "Subcontractor" },
  { slug: "uniform_apparel", label: "Uniform/Apparel" },
  { slug: "ppe", label: "PPE" },
  { slug: "office_overhead", label: "Office Expense/Overhead" },
  { slug: "shop_expense", label: "Shop Expense" },
] as const;

export type ExpenseCategorySlug = (typeof NOTION_CATEGORIES)[number]["slug"];

export type UnmappedCategoryReason =
  | "retired_equipment"
  | "retired_insurance_license"
  | "other"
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

/** Older labels that fold into a current Notion category. */
const FOLDED: Record<string, ExpenseCategorySlug> = {
  hardware: "materials",
  finish: "materials",
  finishes: "materials",
  consumable: "materials",
  consumables: "materials",
  software: "office_overhead",
  software_subscription: "office_overhead",
  software_subscriptions: "office_overhead",
  fuel_mileage: "fuel",
};

/**
 * Match a Notion CSV cell to a live category. Comparison is the display
 * label, case-insensitive, or the stored slug. Folded labels are mapped
 * on purpose. Equipment, Insurance License, Other, blanks, and anything
 * else stay unmapped for review. Nothing is guessed.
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
  const key = slugKey(text);
  const slugHit = BY_SLUG.get(key as ExpenseCategorySlug);
  if (slugHit) {
    return { status: "mapped", category: slugHit.slug, label: slugHit.label };
  }
  const folded = FOLDED[key];
  if (folded) {
    const category = BY_SLUG.get(folded);
    return {
      status: "mapped",
      category: folded,
      label: category?.label ?? folded,
    };
  }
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
  if (key === "other") {
    return {
      status: "unmapped",
      raw: text,
      reason: "other",
      message: "There is no Other category. Saved for review so it can be recategorized or deleted.",
    };
  }
  return {
    status: "unmapped",
    raw: text,
    reason: "unknown",
    message: `No Notion category matches "${text}". It is listed for review and not assigned a guessed category.`,
  };
}
