import { NextResponse } from "next/server";
import { apiError, apiJson, readIdempotencyKey, readJson } from "./http";
import { centsToDollarString } from "./money";
import {
  NOTION_CATEGORIES,
  categoryLabel,
  isExpenseCategory,
} from "./expense-categories";
import {
  VENDOR_KEYS,
  isVendorKey,
  previewExpenseImport,
  summarizeExpenseRows,
  type ImportMapping,
} from "./expenses";
import { fingerprintBody, requireOperator, withIdempotency } from "./session";

type Admin = Awaited<ReturnType<typeof requireOperator>> extends infer R
  ? R extends { ok: true; admin: infer A }
    ? A
    : never
  : never;

function amountToCents(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value === "string" && value.trim()) {
    const negative = value.trim().startsWith("-");
    const digits = value.replace(/[^0-9.]/g, "");
    const [whole, frac = ""] = digits.split(".");
    const cents = Number(whole || "0") * 100 + Number(frac.padEnd(2, "0").slice(0, 2));
    return negative ? -cents : cents;
  }
  return 0;
}

export function toExpenseJson(row: Record<string, unknown>) {
  return {
    id: row.id,
    projectId: row.job_id ?? null,
    category: row.category ?? null,
    categoryLabel: categoryLabel(row.category as string | null),
    vendorKey: row.vendor_key ?? null,
    vendor: row.vendor ?? null,
    amountCents: amountToCents(row.amount),
    date: row.date,
    notes: row.notes ?? null,
    receiptPath: row.receipt_path ?? null,
    version: row.version ?? 1,
    externalKey: row.external_key ?? null,
    needsReview: Boolean(row.needs_review),
    sourceCategory: row.source_category ?? null,
    deletedAt: row.deleted_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
  };
}

function monthOf(date: string): string {
  return String(date).slice(0, 7);
}

async function loadFiltered(admin: Admin, url: URL) {
  let query = admin
    .from("expenses")
    .select("*")
    .is("deleted_at", null)
    .order("date", { ascending: false });
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const category = url.searchParams.get("category");
  const projectId = url.searchParams.get("projectId");
  const vendor = url.searchParams.get("vendor");
  if (from) query = query.gte("date", from);
  if (to) query = query.lte("date", to);
  if (category) query = query.eq("category", category);
  if (projectId) query = query.eq("job_id", projectId);
  if (vendor && isVendorKey(vendor)) query = query.eq("vendor_key", vendor);
  else if (vendor) {
    const cleaned = vendor.replace(/[%_,]/g, "").trim();
    if (cleaned) query = query.ilike("vendor", `%${cleaned}%`);
  }
  const { data, error } = await query;
  if (error) return { error };
  return { rows: (data ?? []) as Record<string, unknown>[] };
}

export async function listExpenses(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const loaded = await loadFiltered(auth.admin, new URL(req.url));
  if ("error" in loaded && loaded.error) {
    return apiError(500, "database_error", loaded.error.message);
  }
  return apiJson({ expenses: (loaded.rows ?? []).map(toExpenseJson) });
}

export async function summarizeExpenses(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const loaded = await loadFiltered(auth.admin, new URL(req.url));
  if ("error" in loaded && loaded.error) {
    return apiError(500, "database_error", loaded.error.message);
  }
  const summary = summarizeExpenseRows(
    (loaded.rows ?? []).map((row) => ({
      category: (row.category as string | null) ?? null,
      vendorKey: (row.vendor_key as string | null) ?? null,
      month: monthOf(String(row.date)),
      projectId: (row.job_id as string | null) ?? null,
      amountCents: amountToCents(row.amount),
    })),
  );
  return apiJson(summary);
}

export async function exportExpensesCsv(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const loaded = await loadFiltered(auth.admin, new URL(req.url));
  if ("error" in loaded && loaded.error) {
    return apiError(500, "database_error", loaded.error.message);
  }
  const header = [
    "id",
    "date",
    "category",
    "vendor_key",
    "vendor",
    "amount",
    "project_id",
    "notes",
    "external_key",
  ];
  const lines = [header.join(",")];
  for (const row of loaded.rows ?? []) {
    const json = toExpenseJson(row);
    const amount = (json.amountCents / 100).toFixed(2);
    lines.push(
      [
        json.id,
        json.date,
        json.category ?? "",
        json.vendorKey ?? "",
        csvCell(json.vendor),
        amount,
        json.projectId ?? "",
        csvCell(json.notes),
        json.externalKey ?? "",
      ].join(","),
    );
  }
  return new NextResponse(lines.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="expenses.csv"',
    },
  });
}

function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function readExpenseBody(body: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, string> = {};
  const category = body.category;
  const vendorKey = body.vendorKey;
  const amountCents = body.amountCents;
  const date = body.date;
  if (!partial || category !== undefined) {
    if (typeof category !== "string" || !isExpenseCategory(category)) {
      fields.category = "Choose a known category.";
    }
  }
  if (!partial || vendorKey !== undefined) {
    if (vendorKey != null && (typeof vendorKey !== "string" || !isVendorKey(vendorKey))) {
      fields.vendorKey = "Vendor must be home_depot, lowes, rockler, amazon, or other.";
    }
  }
  if (!partial || amountCents !== undefined) {
    if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
      fields.amountCents = "Amount must be a positive integer number of cents.";
    }
  }
  if (!partial || date !== undefined) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      fields.date = "Date must be YYYY-MM-DD.";
    }
  }
  if (body.projectId != null && typeof body.projectId !== "string") {
    fields.projectId = "projectId must be a string or null.";
  }
  return fields;
}

export async function createExpense(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const key = readIdempotencyKey(req);
  if (!key.ok) return key.response;
  const raw = await req.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return apiError(400, "invalid_body", "Request body must be JSON.");
  }
  const fields = readExpenseBody(body, false);
  if (Object.keys(fields).length > 0) {
    return apiError(400, "invalid_body", "Check the expense fields.", fields);
  }
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw), async () => {
    const { data, error } = await auth.admin
      .from("expenses")
      .insert({
        job_id: body.projectId ?? null,
        category: body.category,
        vendor_key: body.vendorKey ?? "other",
        vendor: typeof body.vendor === "string" ? body.vendor.trim() || null : null,
        amount: centsToDollarString(body.amountCents as number),
        date: body.date,
        notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
      })
      .select("*")
      .single();
    if (error || !data) {
      return { status: 500, body: { error: { code: "database_error", message: error?.message ?? "Could not save expense." } } };
    }
    return { status: 201, body: { expense: toExpenseJson(data as Record<string, unknown>) } };
  });
}

async function loadExpense(admin: Admin, id: string) {
  const { data, error } = await admin.from("expenses").select("*").eq("id", id).maybeSingle();
  return { data: data as Record<string, unknown> | null, error };
}

export async function getExpense(_req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const { data, error } = await loadExpense(auth.admin, id);
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(404, "not_found", "Expense not found.");
  return apiJson({ expense: toExpenseJson(data) });
}

export async function patchExpense(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value;
  const version = body.version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return apiError(400, "version_required", "Send the version you last read.", {
      version: "Required integer.",
    });
  }
  const fields = readExpenseBody(body, true);
  if (Object.keys(fields).length > 0) {
    return apiError(400, "invalid_body", "Check the expense fields.", fields);
  }
  const { data: current, error: readError } = await loadExpense(auth.admin, id);
  if (readError) return apiError(500, "database_error", readError.message);
  if (!current || current.deleted_at) return apiError(404, "not_found", "Expense not found.");
  if (current.version !== version) {
    return apiError(409, "version_conflict", "Expense was updated. Reload and try again.");
  }
  const patch: Record<string, unknown> = { version: version + 1 };
  if (body.category !== undefined) patch.category = body.category;
  if (body.vendorKey !== undefined) patch.vendor_key = body.vendorKey;
  if (body.vendor !== undefined) patch.vendor = typeof body.vendor === "string" ? body.vendor.trim() || null : null;
  if (body.amountCents !== undefined) patch.amount = centsToDollarString(body.amountCents as number);
  if (body.date !== undefined) patch.date = body.date;
  if (body.notes !== undefined) patch.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
  if (body.projectId !== undefined) patch.job_id = body.projectId;
  const { data, error } = await auth.admin
    .from("expenses")
    .update(patch)
    .eq("id", id)
    .eq("version", version)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Expense was updated. Reload and try again.");
  return apiJson({ expense: toExpenseJson(data as Record<string, unknown>) });
}

export async function deleteExpense(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const version = Number(new URL(req.url).searchParams.get("version"));
  if (!Number.isInteger(version)) {
    return apiError(400, "version_required", "Pass ?version= the version you last read.");
  }
  const { data, error } = await auth.admin
    .from("expenses")
    .update({ deleted_at: new Date().toISOString(), version: version + 1 })
    .eq("id", id)
    .eq("version", version)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Expense was updated or already deleted.");
  return new NextResponse(null, { status: 204 });
}

export function listCategories() {
  return apiJson({
    categories: NOTION_CATEGORIES.map((category) => ({
      slug: category.slug,
      label: category.label,
    })),
    vendors: VENDOR_KEYS,
  });
}

export async function importExpenses(req: Request) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const raw = await req.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return apiError(400, "invalid_body", "Request body must be JSON.");
  }
  const dryRun = body.dryRun !== false;
  const mapping = body.mapping as ImportMapping | undefined;
  if (!mapping || typeof mapping.date !== "string" || typeof mapping.amount !== "string") {
    return apiError(400, "invalid_body", "mapping.date and mapping.amount are required.", {
      mapping: "Required.",
    });
  }
  if (typeof body.csv !== "string" || typeof body.cutoffDate !== "string") {
    return apiError(400, "invalid_body", "csv and cutoffDate are required.");
  }

  const run = async () => {
    const { data: jobs } = await auth.admin.from("jobs").select("id, title");
    const { data: existing } = await auth.admin
      .from("expenses")
      .select("external_key")
      .not("external_key", "is", null)
      .is("deleted_at", null);
    const preview = previewExpenseImport({
      csv: body.csv as string,
      mapping,
      cutoffDate: body.cutoffDate as string,
      projects: (jobs ?? []) as { id: string; title: string }[],
      existingExternalKeys: ((existing ?? []) as { external_key: string }[]).map(
        (row) => row.external_key,
      ),
    });
    if (dryRun || preview.errors.length > 0 || preview.ready.length + preview.unmapped.length === 0) {
      return { status: preview.errors.length > 0 ? 400 : 200, body: { dryRun: true, ...preview } };
    }
    const { data: batch, error: batchError } = await auth.admin
      .from("expense_imports")
      .insert({
        source: "notion",
        filename: typeof body.filename === "string" ? body.filename : null,
        cutoff_date: body.cutoffDate,
        dry_run: false,
        imported_count: preview.ready.length + preview.unmapped.length,
        skipped_count: preview.skipped.length,
        created_by: auth.userId,
      })
      .select("id")
      .single<{ id: string }>();
    if (batchError || !batch) {
      return {
        status: 500,
        body: { error: { code: "database_error", message: batchError?.message ?? "Could not record the import." } },
      };
    }
    const rows = [
      ...preview.ready.map((row) => ({
        job_id: row.projectId,
        category: row.category,
        needs_review: false,
        source_category: row.categoryLabel,
        vendor_key: row.vendorKey,
        vendor: row.vendor,
        amount: centsToDollarString(row.amountCents),
        date: row.date,
        notes: row.notes,
        external_key: row.externalKey,
        import_batch_id: batch.id,
      })),
      ...preview.unmapped.map((row) => ({
        job_id: row.projectId,
        category: null,
        needs_review: true,
        source_category: row.rawCategory || null,
        vendor_key: row.vendorKey,
        vendor: row.vendor,
        amount: centsToDollarString(row.amountCents),
        date: row.date,
        notes: row.notes,
        external_key: row.externalKey,
        import_batch_id: batch.id,
      })),
    ];
    const { error: insertError } = await auth.admin.from("expenses").insert(rows);
    if (insertError) {
      return { status: 500, body: { error: { code: "database_error", message: insertError.message } } };
    }
    return {
      status: 201,
      body: {
        dryRun: false,
        importId: batch.id,
        imported: preview.ready.length + preview.unmapped.length,
        needsReview: preview.unmapped.length,
        unmapped: preview.unmapped,
        skipped: preview.skipped,
        cutoffDate: preview.cutoffDate,
      },
    };
  };

  if (dryRun) return apiJson((await run()).body);
  const key = readIdempotencyKey(req);
  if (!key.ok) return key.response;
  return withIdempotency(auth.admin, auth.userId, key.key, fingerprintBody(raw), run);
}

const RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export async function uploadReceipt(req: Request, id: string) {
  const auth = await requireOperator();
  if (!auth.ok) return auth.response;
  const version = Number(new URL(req.url).searchParams.get("version"));
  if (!Number.isInteger(version)) {
    return apiError(400, "version_required", "Pass ?version= the version you last read.");
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "invalid_body", "Send the receipt as multipart form data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return apiError(400, "invalid_body", "Attach the receipt in the file field.", { file: "Required." });
  }
  if (!RECEIPT_TYPES.has(file.type)) {
    return apiError(400, "invalid_body", "Receipt must be a JPEG, PNG, WebP, or PDF.", { file: file.type || "unknown" });
  }
  if (file.size > 8 * 1024 * 1024) {
    return apiError(400, "invalid_body", "Receipt must be 8 MB or smaller.");
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "receipt";
  const path = `${id}/${Date.now()}-${safeName}`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { error: uploadError } = await auth.admin.storage.from("receipts").upload(path, bytes, {
    contentType: file.type,
    upsert: false,
  });
  if (uploadError) {
    return apiError(502, "storage_error", uploadError.message);
  }
  const { data, error } = await auth.admin
    .from("expenses")
    .update({ receipt_path: path, version: version + 1 })
    .eq("id", id)
    .eq("version", version)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();
  if (error) return apiError(500, "database_error", error.message);
  if (!data) return apiError(409, "version_conflict", "Expense was updated. Reload and try again.");
  return apiJson({ expense: toExpenseJson(data as Record<string, unknown>) });
}
