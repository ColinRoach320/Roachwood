import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { Resend } from "resend";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_HITS = 5;

const memoryHits = new Map<string, { windowStart: number; hits: number }>();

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

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

function hashIp(ip: string): string {
  return createHash("sha256").update(`roachwood-inquiry|${ip}`).digest("hex");
}

function serviceClient() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }
  return createAdminClient();
}

async function resolveInquiryTo(): Promise<string | null> {
  const envTo = process.env.CONTACT_TO_EMAIL?.trim();
  if (envTo && EMAIL_RE.test(envTo)) return envTo;

  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    try {
      const supabase = await createClient();
      const { data } = await supabase
        .from("site_settings")
        .select("email")
        .eq("id", 1)
        .maybeSingle<{ email: string | null }>();
      if (data?.email && EMAIL_RE.test(data.email)) return data.email;
    } catch {
      // Fall through to RESEND_FROM_EMAIL.
    }
  }

  const from = process.env.RESEND_FROM_EMAIL;
  if (from) return emailFromFromHeader(from);
  return null;
}

function memoryLimited(ipHash: string): boolean {
  const now = Date.now();
  const windowStart = now - (now % WINDOW_MS);
  const current = memoryHits.get(ipHash);
  if (!current || current.windowStart !== windowStart) {
    memoryHits.set(ipHash, { windowStart, hits: 1 });
    return false;
  }
  current.hits += 1;
  return current.hits > MAX_HITS;
}

async function rateLimited(ipHash: string): Promise<boolean> {
  const admin = serviceClient();
  if (!admin) return memoryLimited(ipHash);

  const windowStart = new Date();
  windowStart.setUTCMinutes(0, 0, 0);
  const { data: existing } = await admin
    .from("inquiry_rate_limits")
    .select("hits")
    .eq("ip_hash", ipHash)
    .eq("window_start", windowStart.toISOString())
    .maybeSingle<{ hits: number }>();

  const hits = (existing?.hits ?? 0) + 1;
  if (existing) {
    await admin
      .from("inquiry_rate_limits")
      .update({ hits })
      .eq("ip_hash", ipHash)
      .eq("window_start", windowStart.toISOString());
  } else {
    await admin.from("inquiry_rate_limits").insert({
      ip_hash: ipHash,
      window_start: windowStart.toISOString(),
      hits,
    });
  }
  return hits > MAX_HITS;
}

async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  // Both keys are required. A half-configured env keeps the honeypot
  // and rate limit, and does not lock the form.
  if (!secret || !siteKey) return true;
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token, remoteip: ip });
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
  });
  if (!res.ok) return false;
  const json = (await res.json()) as { success?: boolean };
  return json.success === true;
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

  const ip = clientIp(req);
  const ipHash = hashIp(ip);
  if (await rateLimited(ipHash)) {
    return redirectHome(req, "limited");
  }

  // Honeypot. Bots fill the hidden field; people never see it.
  // Pretend success so the bot does not learn the check.
  if (field(formData, "company_website")) {
    const admin = serviceClient();
    if (admin) {
      await admin.from("inquiries").insert({
        email: field(formData, "email") || "spam@invalid.local",
        first_name: field(formData, "first_name") || null,
        last_name: field(formData, "last_name") || null,
        message: field(formData, "message") || null,
        status: "spam",
      });
    }
    return redirectHome(req, "sent");
  }

  const firstName = field(formData, "first_name");
  const lastName = field(formData, "last_name");
  const email = field(formData, "email");
  const phone = field(formData, "phone");
  const projectType = field(formData, "project_type");
  const message = field(formData, "message");

  if (!email || !EMAIL_RE.test(email) || (!firstName && !lastName && !message)) {
    return redirectHome(req, "invalid");
  }

  const turnstileOk = await verifyTurnstile(field(formData, "cf-turnstile-response"), ip);
  if (!turnstileOk) return redirectHome(req, "invalid");

  const admin = serviceClient();
  let saved = false;
  if (admin) {
    const { error } = await admin.from("inquiries").insert({
      first_name: firstName || null,
      last_name: lastName || null,
      email,
      phone: phone || null,
      project_type: projectType || null,
      message: message || null,
      status: "new",
    });
    saved = !error;
    if (error) console.error("[api/contact] inquiry insert:", error.message);
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const to = apiKey && from ? await resolveInquiryTo() : null;

  if (!apiKey || !from || !to) {
    return redirectHome(req, saved ? "saved" : "config");
  }

  const name = [firstName, lastName].filter(Boolean).join(" ") || "Website visitor";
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
    return redirectHome(req, saved ? "saved" : "failed");
  }

  return redirectHome(req, "sent");
}
