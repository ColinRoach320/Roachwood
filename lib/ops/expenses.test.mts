import test from "node:test";
import assert from "node:assert/strict";
import { previewExpenseImport, summarizeExpenseRows } from "./expenses.ts";

const csv = [
  "Name,Date,Amount,Category,Vendor,Project,ID",
  "Saw,2026-11-02,\"$1,200.00\",Tools,Home Depot — Scottsdale,Kitchen remodel,notion-1",
  "Stain,12/15/2026,48.50,Finish,Rockler,Kitchen remodel,notion-2",
  "Lunch,2027-01-03,22.00,Other,Amazon,Kitchen remodel,notion-3",
  "Bits,2026-10-01,15.00,Hardware,,Unknown job,notion-4",
  "Duplicate,2026-10-02,9.00,Tools,Lowe's,,notion-1",
].join("\n");

test("Notion import maps columns, vendors, and the cutoff", () => {
  const preview = previewExpenseImport({
    csv,
    mapping: {
      date: "Date",
      amount: "Amount",
      category: "Category",
      vendor: "Vendor",
      project: "Project",
      externalId: "ID",
    },
    cutoffDate: "2026-12-31",
    projects: [{ id: "job-1", title: "Kitchen remodel" }],
    existingExternalKeys: [],
  });

  assert.equal(preview.errors.length, 0);
  assert.equal(preview.ready.length, 2);
  assert.equal(preview.ready[0].amountCents, 120000);
  assert.equal(preview.ready[0].category, "tools");
  assert.equal(preview.ready[0].vendorKey, "home_depot");
  assert.equal(preview.ready[0].projectId, "job-1");
  assert.equal(preview.ready[1].date, "2026-12-15");
  assert.equal(preview.ready[1].category, "finishes");
  assert.equal(preview.ready[1].vendorKey, "rockler");

  const reasons = preview.skipped.map((row) => row.reason);
  assert.deepEqual(reasons, ["after_cutoff", "unknown_project", "duplicate"]);
});

test("a second import of the same external id is a duplicate", () => {
  const preview = previewExpenseImport({
    csv,
    mapping: { date: "Date", amount: "Amount", project: "Project", externalId: "ID" },
    cutoffDate: "2026-12-31",
    projects: [],
    existingExternalKeys: ["notion-1", "notion-2"],
  });
  assert.equal(preview.ready.length, 0);
  assert.ok(preview.skipped.every((row) => row.reason !== "empty"));
  assert.ok(preview.skipped.some((row) => row.reason === "duplicate"));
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
      category: "fuel_mileage",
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
