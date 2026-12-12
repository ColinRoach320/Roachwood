import { createAdminClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/utils";

export default async function PublicInvoicePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return <main className="mx-auto max-w-xl p-8 text-charcoal-200">Invoice view is not configured.</main>;
  }
  const admin = createAdminClient();
  const { data } = await admin.from("invoices").select("*").eq("public_token", token).maybeSingle();
  if (!data) {
    return <main className="mx-auto max-w-xl p-8 text-charcoal-200">This invoice link is not valid.</main>;
  }
  if (data.status === "sent") {
    await admin.from("invoices").update({ status: "viewed", viewed_at: new Date().toISOString() }).eq("id", data.id);
    data.status = "viewed";
  }
  const items = (data.line_items ?? []) as { description: string; total: number }[];
  return (
    <main className="mx-auto max-w-xl px-6 py-12 text-charcoal-100">
      <p className="rw-eyebrow">Roachwood</p>
      <h1 className="rw-display mt-2 text-3xl">{data.title}</h1>
      <p className="mt-2 text-sm capitalize text-charcoal-400">{String(data.status).replaceAll("_", " ")}</p>
      <ul className="mt-8 divide-y divide-charcoal-700 border-y border-charcoal-700">
        {items.map((item, index) => (
          <li key={index} className="flex justify-between py-3 text-sm">
            <span>{item.description}</span>
            <span>{formatMoney(item.total)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-right font-display text-2xl">{formatMoney(Number(data.total))}</p>
      <p className="mt-6 text-sm text-charcoal-400">
        Questions: info@roachwood.co
      </p>
    </main>
  );
}
