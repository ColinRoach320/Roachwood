import { listPayments } from "@/lib/ops/payment-api";

export const runtime = "nodejs";

export function GET(req: Request) {
  return listPayments(req);
}
