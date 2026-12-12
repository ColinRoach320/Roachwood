import { patchPayment } from "@/lib/ops/payment-api";

export const runtime = "nodejs";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return patchPayment(req, (await params).id);
}
