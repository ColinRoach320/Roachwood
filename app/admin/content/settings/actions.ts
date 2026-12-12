"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, fail, ok } from "@/lib/actions";

function readForm(formData: FormData) {
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  return {
    phone: get("phone") || null,
    email: get("email") || null,
    service_area: get("service_area") || null,
    tagline: get("tagline") || null,
    google_review_url: get("google_review_url") || null,
    houzz_url: get("houzz_url") || null,
    instagram_url: get("instagram_url") || null,
    sales_tax_rate: get("sales_tax_rate"),
  };
}

const URL_RE = /^https?:\/\/[^\s]+$/i;

export async function updateSiteSettings(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const input = readForm(formData);
  const errors: Record<string, string> = {};

  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
    errors.email = "Invalid email.";
  }
  const taxRaw = input.sales_tax_rate.trim();
  let salesTaxRate = 0;
  if (taxRaw) {
    if (!/^\d+(\.\d{1,4})?$/.test(taxRaw)) {
      errors.sales_tax_rate = "Enter a percent such as 8.05.";
    } else {
      salesTaxRate = Number(taxRaw);
      if (salesTaxRate < 0 || salesTaxRate >= 100) {
        errors.sales_tax_rate = "Enter a percent from 0 up to but not including 100.";
      }
    }
  }
  for (const [field, val] of [
    ["google_review_url", input.google_review_url],
    ["houzz_url", input.houzz_url],
    ["instagram_url", input.instagram_url],
  ] as const) {
    if (val && !URL_RE.test(val)) {
      errors[field] = "Must start with http:// or https://";
    }
  }
  if (Object.keys(errors).length > 0) {
    return fail("Please fix the highlighted fields.", errors);
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("site_settings")
    .update({
      phone: input.phone,
      email: input.email,
      service_area: input.service_area,
      tagline: input.tagline,
      google_review_url: input.google_review_url,
      houzz_url: input.houzz_url,
      instagram_url: input.instagram_url,
      sales_tax_rate: salesTaxRate,
    })
    .eq("id", 1);
  if (error) return fail(error.message);

  revalidatePath("/admin/content/settings");
  revalidatePath("/", "layout");
  return ok("Site settings saved.");
}
