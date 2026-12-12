import { publicInvoice } from "@/lib/ops/invoice-api";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  return publicInvoice((await params).token);
}
