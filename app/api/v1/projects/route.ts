import { createProject, listProjects } from "@/lib/ops/project-api";

export const runtime = "nodejs";

export function GET() {
  return listProjects();
}

export function POST(req: Request) {
  return createProject(req);
}
