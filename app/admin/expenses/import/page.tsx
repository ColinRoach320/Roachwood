import { Card } from "@/components/ui/Card";
import { ExpenseImportForm } from "@/components/admin/ExpenseImportForm";

export default function ImportExpensesPage() {
  return (
    <div className="space-y-8">
      <div>
        <p className="rw-eyebrow">Expenses / Import</p>
        <h1 className="rw-display mt-2 text-3xl">Import from Notion</h1>
        <p className="mt-2 max-w-2xl text-sm text-charcoal-400">
          One-time CSV import. Preview first. Rows after the cutoff stay out
          so expenses logged in Roachwood are not imported again.
        </p>
      </div>
      <Card>
        <ExpenseImportForm />
      </Card>
    </div>
  );
}
