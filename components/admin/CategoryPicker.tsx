"use client";

import * as React from "react";
import { Boxes, Users, Wrench, Package } from "lucide-react";
import { cn } from "@/lib/utils";
import { NOTION_CATEGORIES, isExpenseCategory } from "@/lib/ops/expense-categories";
import type { ExpenseCategory } from "@/lib/types";

interface Props {
  defaultValue?: ExpenseCategory | "";
  name?: string;
}

const OPTIONS: { value: ExpenseCategory; label: string; icon: React.ElementType }[] =
  NOTION_CATEGORIES.map((category) => ({
    value: category.slug,
    label: category.label,
    icon:
      category.slug === "materials"
        ? Boxes
        : category.slug === "subcontractor"
          ? Users
          : category.slug === "tools"
            ? Wrench
            : Package,
  }));

/**
 * Big-button category picker for the expense form. Renders five
 * 60px+ tap targets that toggle a hidden <input> so the form posts the
 * selected value through the existing server action without changes.
 */
export function CategoryPicker({ defaultValue = "", name = "category" }: Props) {
  const [value, setValue] = React.useState<string>(defaultValue ?? "");

  return (
    <div>
      <input type="hidden" name={name} value={value} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {OPTIONS.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => setValue(active ? "" : o.value)}
              aria-pressed={active}
              className={cn(
                "flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-center text-[11px] font-medium leading-tight transition",
                active
                  ? "border-gold-500 bg-gold-500/10 text-gold-300 shadow-gold-glow"
                  : "border-charcoal-700 bg-charcoal-800 text-charcoal-200 hover:border-charcoal-600 hover:bg-charcoal-700",
              )}
            >
              <o.icon
                className={cn(
                  "h-6 w-6",
                  active ? "text-gold-400" : "text-charcoal-400",
                )}
                strokeWidth={1.6}
              />
              <span>{o.label}</span>
            </button>
          );
        })}
      </div>
      {value && !isExpenseCategory(value) ? (
        <p className="mt-2 text-xs text-amber-200">
          “{value}” is not a current Notion category. Choose one of the labels above before saving.
        </p>
      ) : null}
    </div>
  );
}
