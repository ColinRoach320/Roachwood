import { recordPayment } from "@/lib/ops/payment-api";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return recordPayment(req, (await params).id);
}
