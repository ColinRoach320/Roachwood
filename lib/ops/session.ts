import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { isOperator } from "./roles";
import { apiError, apiJson } from "./http";

type AdminClient = ReturnType<typeof createAdminClient>;

export async function requireOperator(): Promise<
  | { ok: true; userId: string; admin: AdminClient }
  | { ok: false; response: NextResponse }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, response: apiError(401, "unauthorized", "Sign in required.") };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single<{ role: string }>();
  if (!isOperator(profile?.role)) {
    return {
      ok: false,
      response: apiError(403, "forbidden", "Only an owner or admin can do that."),
    };
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      ok: false,
      response: apiError(
        503,
        "database_not_configured",
        "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
      ),
    };
  }
  return { ok: true, userId: user.id, admin: createAdminClient() };
}

export function fingerprintBody(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

/**
 * Replay a stored response for a repeated Idempotency-Key, or record
 * the response from `produce` the first time. A reused key with a
 * different body is a 409.
 */
export async function withIdempotency(
  admin: AdminClient,
  userId: string,
  key: string,
  fingerprint: string,
  produce: () => Promise<{ status: number; body: unknown }>,
): Promise<NextResponse> {
  const { data: existing } = await admin
    .from("idempotency_keys")
    .select("fingerprint, status_code, response")
    .eq("key", key)
    .eq("user_id", userId)
    .maybeSingle<{
      fingerprint: string;
      status_code: number | null;
      response: unknown;
    }>();

  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return apiError(
        409,
        "idempotency_conflict",
        "This Idempotency-Key was already used for a different request.",
      );
    }
    if (existing.status_code) {
      return NextResponse.json(existing.response, { status: existing.status_code });
    }
  }

  const result = await produce();
  const { error } = await admin.from("idempotency_keys").upsert({
    key,
    user_id: userId,
    fingerprint,
    status_code: result.status,
    response: result.body,
  });
  if (error && existing) {
    return NextResponse.json(existing.response, { status: existing.status_code ?? result.status });
  }
  return apiJson(result.body, result.status);
}
