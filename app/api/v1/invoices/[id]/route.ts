import { getInvoice, patchInvoice } from "@/lib/ops/invoice-api";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: RouteParams) {
  return getInvoice(req, (await params).id);
}

export async function PATCH(req: Request, { params }: RouteParams) {
  return patchInvoice(req, (await params).id);
}
