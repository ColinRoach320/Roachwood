import { ConvertInquiryButton } from "@/components/admin/ConvertInquiryButton";
import { Card } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/utils";

interface InquiryRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  phone: string | null;
  project_type: string | null;
  message: string | null;
  status: string;
  created_at: string;
}

export default async function InquiriesPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("inquiries")
    .select("id, first_name, last_name, email, phone, project_type, message, status, created_at")
    .order("created_at", { ascending: false })
    .limit(200);

  const rows = (data ?? []) as InquiryRow[];

  return (
    <div className="space-y-8">
      <div>
        <p className="rw-eyebrow">Inquiries</p>
        <h1 className="rw-display mt-2 text-3xl">Project inquiries</h1>
        <p className="mt-2 max-w-2xl text-sm text-charcoal-400">
          Submissions from the public contact form. Turn a new inquiry into
          a client and a lead project.
        </p>
      </div>

      <Card className="overflow-hidden p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-charcoal-700 bg-charcoal-900/60">
            <tr className="text-left text-[10px] uppercase tracking-[0.18em] text-charcoal-400">
              <th className="px-6 py-3 font-medium">Received</th>
              <th className="px-6 py-3 font-medium">Name</th>
              <th className="px-6 py-3 font-medium">Project</th>
              <th className="px-6 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-charcoal-700">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-6 py-8 text-charcoal-400">
                  No inquiries yet.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const name =
                  [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email;
                return (
                  <tr key={row.id} className="align-top">
                    <td className="px-6 py-4 text-charcoal-300">{formatDate(row.created_at)}</td>
                    <td className="px-6 py-4">
                      <div className="text-charcoal-50">{name}</div>
                      <div className="text-xs text-charcoal-400">{row.email}</div>
                      {row.phone ? (
                        <div className="text-xs text-charcoal-400">{row.phone}</div>
                      ) : null}
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-charcoal-100">{row.project_type || "—"}</div>
                      {row.message ? (
                        <p className="mt-1 max-w-md text-xs text-charcoal-400">{row.message}</p>
                      ) : null}
                    </td>
                    <td className="px-6 py-4">
                      <div className="capitalize text-charcoal-200">{row.status}</div>
                      {row.status === "new" ? <ConvertInquiryButton inquiryId={row.id} /> : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
