import { uploadReceipt } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return uploadReceipt(req, id);
}
