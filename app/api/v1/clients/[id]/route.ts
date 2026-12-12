import { getClient, patchClient } from "@/lib/ops/project-api";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return getClient(req, id);
}

export async function PATCH(req: Request, { params }: RouteParams) {
  const { id } = await params;
  return patchClient(req, id);
}
