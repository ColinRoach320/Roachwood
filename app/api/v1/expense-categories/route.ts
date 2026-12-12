import { listCategories } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

export function GET() {
  return listCategories();
}
