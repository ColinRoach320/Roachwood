import test from "node:test";
import assert from "node:assert/strict";
import { matchNotionCategory } from "./expense-categories.ts";
import { previewExpenseImport, summarizeExpenseRows } from "./expenses.ts";

const csv = [
  "Name,Date,Amount,Category,Vendor,Project,ID",
  "Saw,2026-11-02,\"$1,200.00\",Tools,Home Depot — Scottsdale,Kitchen remodel,notion-1",
  "Shirt,2026-11-03,40.00,Uniform/Apparel,Amazon,Kitchen remodel,notion-2",
  "Gas,2026-11-04,55.00,Fuel,,Kitchen remodel,notion-3",
  "Rent,2026-11-05,80.00,Office Expense/Overhead,,Kitchen remodel,notion-4",
  "Dust,2026-11-06,30.00,Shop Expense,,Kitchen remodel,notion-11",
  "Bits,2026-10-03,18.00,Hardware,,Kitchen remodel,notion-7",
  "Stain,2026-10-07,22.00,Consumable,,Kitchen remodel,notion-12",
  "QuickBooks,2026-10-08,15.00,Software,,Kitchen remodel,notion-13",
  "Miles,2026-10-09,40.00,Fuel/Mileage,,Kitchen remodel,notion-14",
  "Saw blades,2026-10-01,15.00,Equipment,Home Depot,Kitchen remodel,notion-5",
  "License,2026-10-02,120.00,Insurance License,,Kitchen remodel,notion-6",
  "Mystery,2026-10-04,9.00,,,Kitchen remodel,notion-8",
  "Misc,2026-10-10,11.00,Other,,Kitchen remodel,notion-15",
  "Hours,2026-10-11,90.00,Labor,,Kitchen remodel,notion-16",
  "Lunch,2027-01-03,22.00,Other,Amazon,Kitchen remodel,notion-9",
  "Gloves,2026-10-05,12.00,PPE,,Unknown job,notion-10",
  "Duplicate,2026-10-06,9.00,Tools,Lowe's,Kitchen remodel,notion-1",
].join("\n");

const mapping = {
  date: "Date",
  amount: "Amount",
  category: "Category",
  vendor: "Vendor",
  project: "Project",
  externalId: "ID",
};

test("Notion labels map to slugs and folded labels land on the current category", () => {
  assert.equal(matchNotionCategory("Tools").status, "mapped");
  assert.equal((matchNotionCategory("Uniform/Apparel") as { category: string }).category, "uniform_apparel");
  assert.equal((matchNotionCategory("Shop Expense") as { category: string }).category, "shop_expense");
  assert.equal(
    (matchNotionCategory("Office Expense/Overhead") as { category: string }).category,
    "office_overhead",
  );

  for (const raw of ["Hardware", "Finishes", "finish", "Consumable", "consumables"]) {
    assert.equal((matchNotionCategory(raw) as { category: string }).category, "materials", raw);
  }
  for (const raw of ["Software", "Software subscription", "Software subscriptions"]) {
    assert.equal((matchNotionCategory(raw) as { category: string }).category, "office_overhead", raw);
  }
  for (const raw of ["Fuel", "Fuel/Mileage", "fuel_mileage"]) {
    assert.equal((matchNotionCategory(raw) as { category: string }).category, "fuel", raw);
  }

  const equipment = matchNotionCategory("Equipment");
  assert.equal(equipment.status, "unmapped");
  if (equipment.status === "unmapped") assert.equal(equipment.reason, "retired_equipment");

  const license = matchNotionCategory("Insurance License");
  assert.equal(license.status, "unmapped");
  if (license.status === "unmapped") assert.equal(license.reason, "retired_insurance_license");

  const other = matchNotionCategory("Other");
  assert.equal(other.status, "unmapped");
  if (other.status === "unmapped") assert.equal(other.reason, "other");

  for (const raw of ["Labor", "labor", "insurance"]) {
    const match = matchNotionCategory(raw);
    assert.equal(match.status, "unmapped", raw);
    if (match.status === "unmapped") assert.equal(match.reason, "unknown", raw);
  }
});

test("import preview lists unmapped rows and does not coerce them", () => {
  const preview = previewExpenseImport({
    csv,
    mapping,
    cutoffDate: "2026-12-31",
    projects: [{ id: "job-1", title: "Kitchen remodel" }],
    existingExternalKeys: [],
  });

  assert.equal(preview.errors.length, 0);
  assert.deepEqual(
    preview.ready.map((row) => row.category),
    [
      "tools",
      "uniform_apparel",
      "fuel",
      "office_overhead",
      "shop_expense",
      "materials",
      "materials",
      "office_overhead",
      "fuel",
    ],
  );
  assert.equal(preview.ready[0].amountCents, 120000);
  assert.equal(preview.ready[0].categoryLabel, "Tools");
  assert.equal(preview.ready[0].vendorKey, "home_depot");
  assert.equal(preview.ready[0].projectId, "job-1");

  assert.deepEqual(
    preview.unmapped.map((row) => [row.rawCategory, row.reason]),
    [
      ["Equipment", "retired_equipment"],
      ["Insurance License", "retired_insurance_license"],
      ["", "blank"],
      ["Other", "other"],
      ["Labor", "unknown"],
    ],
  );
  assert.ok(preview.ready.every((row) => row.category !== "other"));
  assert.ok(!preview.unmapped.some((row) => row.reason === "retired_equipment" && "category" in row && (row as { category?: string }).category));

  const reasons = preview.skipped.map((row) => row.reason);
  assert.deepEqual(reasons, ["after_cutoff", "unknown_project", "duplicate"]);
});

test("a second import of the same external id is a duplicate", () => {
  const preview = previewExpenseImport({
    csv,
    mapping,
    cutoffDate: "2026-12-31",
    projects: [{ id: "job-1", title: "Kitchen remodel" }],
    existingExternalKeys: ["notion-1", "notion-5"],
  });
  assert.ok(preview.skipped.some((row) => row.reason === "duplicate"));
  assert.ok(!preview.ready.some((row) => row.externalKey === "notion-1"));
  assert.ok(!preview.unmapped.some((row) => row.externalKey === "notion-5"));
});

test("summary groups category, vendor, month, and project", () => {
  const summary = summarizeExpenseRows([
    {
      category: "materials",
      vendorKey: "home_depot",
      month: "2026-11",
      projectId: "job-1",
      amountCents: 1000,
    },
    {
      category: "materials",
      vendorKey: "lowes",
      month: "2026-11",
      projectId: null,
      amountCents: 500,
    },
    {
      category: "fuel",
      vendorKey: "other",
      month: "2026-12",
      projectId: "job-1",
      amountCents: 200,
    },
  ]);
  assert.equal(summary.totalCents, 1700);
  assert.equal(summary.byCategory[0].category, "materials");
  assert.equal(summary.byCategory[0].amountCents, 1500);
  assert.equal(summary.byMonth[0].month, "2026-11");
  assert.equal(summary.byProject.find((row) => row.projectId === "overhead")?.amountCents, 500);
});
