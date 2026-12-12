import { deleteExpense, getExpense, patchExpense } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return getExpense(req, id);
}

export async function PATCH(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return patchExpense(req, id);
}

export async function DELETE(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return deleteExpense(req, id);
}
