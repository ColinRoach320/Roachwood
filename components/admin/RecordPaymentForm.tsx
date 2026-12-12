"use client";

import { useActionState } from "react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { FormShell, FieldError } from "@/components/admin/FormShell";
import { SubmitButton } from "@/components/admin/SubmitButton";
import { initialActionState, type ActionState } from "@/lib/actions";

interface Props {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  remaining: number;
}

export function RecordPaymentForm({ action, remaining }: Props) {
  const [state, formAction] = useActionState(action, initialActionState);

  return (
    <FormShell state={state}>
      <form action={formAction} className="flex items-end gap-3">
        <div className="w-40">
          <Label htmlFor="method">Method</Label>
          <select
            id="method"
            name="method"
            defaultValue="check"
            className="w-full rounded-md border border-charcoal-600 bg-charcoal-900 px-3 py-2 text-sm text-charcoal-50"
          >
            <option value="check">Check</option>
            <option value="cash">Cash</option>
            <option value="zelle">Zelle</option>
            <option value="venmo">Venmo</option>
          </select>
        </div>
        <div className="flex-1">
          <Label htmlFor="amount">Record payment (USD)</Label>
          <Input
            id="amount"
            name="amount"
            type="number"
            step="0.01"
            min="0.01"
            max={remaining > 0 ? remaining : undefined}
            placeholder={remaining > 0 ? remaining.toFixed(2) : "0.00"}
            required
          />
          <FieldError name="amount" />
        </div>
        <SubmitButton label="Record" pendingLabel="Saving…" size="md" />
      </form>
    </FormShell>
  );
}
