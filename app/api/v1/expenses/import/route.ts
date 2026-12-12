import { importExpenses } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

export function POST(req: Request) {
  return importExpenses(req);
}
