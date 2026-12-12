"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";

export function ConvertInquiryButton({ inquiryId }: { inquiryId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function convert() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`/api/v1/inquiries/${inquiryId}/convert`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `convert-${inquiryId}-${crypto.randomUUID()}`,
        },
        body: "{}",
      });
      const body = (await res.json()) as {
        projectId?: string;
        error?: { message: string };
      };
      if (!res.ok) {
        setMessage(body.error?.message ?? "Could not convert.");
        return;
      }
      router.push(`/admin/jobs/${body.projectId}`);
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" size="sm" disabled={busy} onClick={convert}>
        Make client
      </Button>
      {message ? <span className="text-xs text-red-300">{message}</span> : null}
    </div>
  );
}
