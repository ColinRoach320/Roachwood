import { createClient, listClients } from "@/lib/ops/project-api";

export const runtime = "nodejs";

export function GET() {
  return listClients();
}

export function POST(req: Request) {
  return createClient(req);
}
