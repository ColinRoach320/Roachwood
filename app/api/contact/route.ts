import { NextResponse } from "next/server";
import { Resend } from "resend";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function field(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function redirectHome(req: Request, contact: string) {
  const url = new URL("/", req.url);
  url.searchParams.set("contact", contact);
  return NextResponse.redirect(url, 303);
}

function emailFromFromHeader(from: string): string | null {
  const bracketed = from.match(/<([^>]+)>/);
  if (bracketed?.[1] && EMAIL_RE.test(bracketed[1].trim())) {
    return bracketed[1].trim();
  }
  const bare = from.trim();
  return EMAIL_RE.test(bare) ? bare : null;
}

async function resolveInquiryTo(): Promise<string | null> {
  const envTo = process.env.CONTACT_TO_EMAIL?.trim();
  if (envTo && EMAIL_RE.test(envTo)) return envTo;

  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    try {
      const supabase = await createClient();
      const { data } = await supabase
        .from("site_settings")
        .select("email")
        .eq("id", 1)
        .maybeSingle<{ email: string | null }>();
      if (data?.email && EMAIL_RE.test(data.email)) return data.email;
    } catch {
      // Fall through to RESEND_FROM_EMAIL / null.
    }
  }

  const from = process.env.RESEND_FROM_EMAIL;
  if (from) return emailFromFromHeader(from);
  return null;
}

export async function GET() {
  return NextResponse.json(
    { error: "Method not allowed. POST form fields to this endpoint." },
    { status: 405, headers: { Allow: "POST" } },
  );
}

export async function POST(req: Request) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return redirectHome(req, "invalid");
  }

  const firstName = field(formData, "first_name");
  const lastName = field(formData, "last_name");
  const email = field(formData, "email");
  const phone = field(formData, "phone");
  const projectType = field(formData, "project_type");
  const message = field(formData, "message");

  if (!email || !EMAIL_RE.test(email)) {
    return redirectHome(req, "invalid");
  }
  if (!firstName && !lastName && !message) {
    return redirectHome(req, "invalid");
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) {
    return redirectHome(req, "config");
  }

  const to = await resolveInquiryTo();
  if (!to) {
    return redirectHome(req, "config");
  }

  const name =
    [firstName, lastName].filter(Boolean).join(" ") || "Website visitor";
  const body = [
    "New project inquiry from the Roachwood website",
    "",
    `Name: ${name}`,
    `Email: ${email}`,
    phone ? `Phone: ${phone}` : null,
    projectType ? `Project type: ${projectType}` : null,
    "",
    message || "(No message provided)",
  ]
    .filter((line) => line !== null)
    .join("\n");

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to,
    replyTo: email,
    subject: `New inquiry: ${projectType || "Project"} — ${name}`,
    text: body,
  });

  if (error) {
    console.error("[api/contact] Resend error:", error.message ?? error);
    return redirectHome(req, "failed");
  }

  return redirectHome(req, "sent");
}
