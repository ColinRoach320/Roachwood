"use client";

import { useEffect } from "react";

const MESSAGES: Record<
  string,
  { tone: "ok" | "err"; text: (email: string) => string }
> = {
  sent: {
    tone: "ok",
    text: () =>
      "Thanks — your inquiry was sent. We’ll get back to you shortly.",
  },
  saved: {
    tone: "ok",
    text: () =>
      "Thanks — we saved your inquiry and will follow up shortly.",
  },
  limited: {
    tone: "err",
    text: (email) =>
      `Too many submissions from this network. Email us directly at ${email}.`,
  },
  invalid: {
    tone: "err",
    text: () =>
      "Please enter a valid email and at least a name or project description.",
  },
  config: {
    tone: "err",
    text: (email) =>
      `Online inquiries aren’t configured yet. Email us directly at ${email}.`,
  },
  failed: {
    tone: "err",
    text: (email) =>
      `We couldn’t send your message just now. Please try again or email ${email}.`,
  },
};

export function ContactFeedback({
  status,
  fallbackEmail,
}: {
  status?: string;
  fallbackEmail: string;
}) {
  useEffect(() => {
    if (!status) return;
    document.getElementById("contact")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [status]);

  if (!status) return null;
  const msg = MESSAGES[status];
  if (!msg) return null;

  const ok = msg.tone === "ok";
  return (
    <p
      role="status"
      aria-live="polite"
      className={
        ok
          ? "border border-gold-500/40 bg-gold-500/10 px-4 py-3 text-sm text-gold-500"
          : "border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
      }
    >
      {msg.text(fallbackEmail)}
    </p>
  );
}
