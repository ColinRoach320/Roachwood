"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";

interface Preview {
  dryRun?: boolean;
  imported?: number;
  importId?: string;
  ready?: { row: number; date: string; amountCents: number; category: string; vendorKey: string; projectId: string | null }[];
  skipped?: { row: number; reason: string; detail?: string }[];
  unmapped?: {
    row: number;
    rawCategory: string;
    reason: string;
    message: string;
    amountCents: number;
    date: string;
  }[];
  errors?: { row: number; message: string }[];
  error?: { message: string };
}

export function ExpenseImportForm() {
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [cutoff, setCutoff] = useState("2026-12-31");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function readFile(file: File) {
    setFileName(file.name);
    setCsv(await file.text());
    setPreview(null);
    setMessage("");
  }

  async function submit(dryRun: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/v1/expenses/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": dryRun
            ? `preview-${crypto.randomUUID()}`
            : `import-${fileName}-${cutoff}-${csv.length}`,
        },
        body: JSON.stringify({
          csv,
          filename: fileName,
          cutoffDate: cutoff,
          dryRun,
          mapping: {
            date: "Date",
            amount: "Amount",
            category: "Category",
            vendor: "Vendor",
            notes: "Notes",
            project: "Project",
            externalId: "ID",
          },
        }),
      });
      const body = (await res.json()) as Preview;
      setPreview(body);
      if (!res.ok) setMessage(body.error?.message || body.errors?.[0]?.message || "Import failed.");
      else if (!dryRun) setMessage(`Imported ${body.imported ?? 0} expenses.`);
    } catch {
      setMessage("Could not reach the import API.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <Label htmlFor="csv">Notion CSV</Label>
          <Input
            id="csv"
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void readFile(file);
            }}
          />
          <p className="mt-1 text-xs text-charcoal-500">
            Expected columns: Date, Amount, Category, Vendor, Notes, Project, ID.
            Category must be a Notion label: Materials, Tools, Fuel, Subcontractor,
            Uniform/Apparel, PPE, Office Expense/Overhead, or Shop Expense.
            Hardware, finishes, and consumables import as Materials. Software
            imports as Office Expense/Overhead. Fuel/Mileage imports as Fuel.
            Equipment, Insurance License, Other, and blank categories are kept
            for review and not reassigned.
          </p>
        </div>
        <div>
          <Label htmlFor="cutoff">Cutoff date</Label>
          <Input
            id="cutoff"
            type="date"
            value={cutoff}
            onChange={(event) => setCutoff(event.target.value)}
          />
          <p className="mt-1 text-xs text-charcoal-500">
            Import Notion rows on or before this date. From the next day, log
            expenses here so nothing is counted twice. Suggested cutoff: 2026-12-31.
          </p>
        </div>
      </div>

      <div className="flex gap-3">
        <Button type="button" disabled={busy || !csv} onClick={() => submit(true)}>
          Preview
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy || !csv || (preview?.errors?.length ?? 0) > 0}
          onClick={() => submit(false)}
        >
          Import
        </Button>
      </div>

      {message ? <p className="text-sm text-gold-300">{message}</p> : null}

      {preview?.ready ? (
        <div className="space-y-3 text-sm">
          <p className="text-charcoal-200">
            {preview.ready.length} ready, {preview.unmapped?.length ?? 0} need review,{" "}
            {preview.skipped?.length ?? 0} skipped, {preview.errors?.length ?? 0} errors.
          </p>
          <ul className="space-y-1 text-charcoal-400">
            {preview.ready.slice(0, 12).map((row) => (
              <li key={row.row}>
                Row {row.row}: {(row.amountCents / 100).toFixed(2)} {row.category} on {row.date}
              </li>
            ))}
            {(preview.unmapped ?? []).map((row) => (
              <li key={`u-${row.row}`} className="text-amber-200">
                Row {row.row} needs review ({row.rawCategory || "blank"}): {row.message}
              </li>
            ))}
            {(preview.skipped ?? []).slice(0, 12).map((row) => (
              <li key={`s-${row.row}`}>
                Row {row.row} skipped ({row.reason}
                {row.detail ? `: ${row.detail}` : ""})
              </li>
            ))}
            {(preview.errors ?? []).map((row) => (
              <li key={`e-${row.row}`} className="text-red-300">
                Row {row.row}: {row.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
