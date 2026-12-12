import { deleteLineItem, patchLineItem } from "@/lib/ops/project-api";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ id: string; lineId: string }>;
}

export async function PATCH(req: Request, { params }: RouteParams) {
  const { id, lineId } = await params;
  return patchLineItem(req, id, lineId);
}

export async function DELETE(req: Request, { params }: RouteParams) {
  const { id, lineId } = await params;
  return deleteLineItem(req, id, lineId);
}
