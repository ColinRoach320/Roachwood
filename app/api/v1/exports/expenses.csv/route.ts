import { exportExpensesCsv } from "@/lib/ops/expense-api";

export const runtime = "nodejs";

export function GET(req: Request) {
  return exportExpensesCsv(req);
}
