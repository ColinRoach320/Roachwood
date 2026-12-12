import { NextResponse } from "next/server";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
}

export function apiError(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string>,
): NextResponse<ApiErrorBody> {
  const error: ApiErrorBody["error"] = { code, message };
  if (fields && Object.keys(fields).length > 0) error.fields = fields;
  return NextResponse.json({ error }, { status });
}

export function apiJson<T>(body: T, status = 200): NextResponse<T> {
  return NextResponse.json(body, { status });
}

export async function readJson(req: Request): Promise<
  { ok: true; value: Record<string, unknown> } | { ok: false; response: NextResponse }
> {
  let value: unknown;
  try {
    value = await req.json();
  } catch {
    return {
      ok: false,
      response: apiError(400, "invalid_body", "Request body must be JSON."),
    };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      response: apiError(400, "invalid_body", "Request body must be a JSON object."),
    };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

const IDEMPOTENCY_RE = /^[A-Za-z0-9._:-]{8,200}$/;

/** Money-creating POSTs must send Idempotency-Key. */
export function readIdempotencyKey(req: Request):
  | { ok: true; key: string }
  | { ok: false; response: NextResponse } {
  const key = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_RE.test(key)) {
    return {
      ok: false,
      response: apiError(
        400,
        "idempotency_key_required",
        "Send an Idempotency-Key header (8–200 letters, numbers, or . _ : -).",
      ),
    };
  }
  return { ok: true, key };
}
