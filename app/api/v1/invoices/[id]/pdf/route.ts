import { invoicePdf } from "@/lib/ops/invoice-api";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return invoicePdf(req, (await params).id);
}
