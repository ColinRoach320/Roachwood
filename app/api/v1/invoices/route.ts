import { createInvoice, listInvoices } from "@/lib/ops/invoice-api";

export const runtime = "nodejs";

export function GET() {
  return listInvoices();
}

export function POST(req: Request) {
  return createInvoice(req);
}
