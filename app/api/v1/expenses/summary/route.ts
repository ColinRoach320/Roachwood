import { summarizeExpenses } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

export function GET(req: Request) {
  return summarizeExpenses(req);
}
