import { voidInvoice } from "@/lib/ops/invoice-api";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return voidInvoice(req, (await params).id);
}
