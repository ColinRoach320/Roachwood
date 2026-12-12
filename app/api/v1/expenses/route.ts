import { createExpense, listExpenses } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

export function GET(req: Request) {
  return listExpenses(req);
}

export function POST(req: Request) {
  return createExpense(req);
}
