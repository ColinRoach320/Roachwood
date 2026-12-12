import { revalidatePath } from "next/cache";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/server";
import { centsToDollarString } from "@/lib/ops/money";
import { syncInvoiceFromPayments } from "@/lib/ops/payment-api";
import { paymentFromCheckout } from "@/lib/ops/stripe-event";

// Stripe webhook signature verification needs the raw request body.
export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing stripe-signature header", { status: 400 });

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return new Response("Webhook not configured", { status: 503 });
  }
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (key.startsWith("sk_live")) {
    return new Response("Live Stripe keys are not enabled. Use test mode.", { status: 503 });
  }

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Bad signature";
    return new Response(`Webhook Error: ${message}`, { status: 400 });
  }

  if (event.livemode) {
    return json({ received: true, ignored: "live_mode" });
  }

  if (event.type === "checkout.session.completed") {
    await handleCheckoutCompleted(event.data.object);
  }

  return json({ received: true });
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  const parsed = paymentFromCheckout({
    livemode: session.livemode,
    amount_total: session.amount_total,
    payment_intent: session.payment_intent,
    metadata: session.metadata,
    payment_method_types: session.payment_method_types,
  });
  if (!parsed.ok) return;

  const admin = createAdminClient();
  const { payment } = parsed;
  if (payment.paymentIntentId) {
    const existing = await admin
      .from("payments")
      .select("id")
      .eq("stripe_payment_intent_id", payment.paymentIntentId)
      .maybeSingle();
    if (existing.data) return;
  }

  const invoiceId = payment.invoiceId;
  if (payment.drawId) {
    const { data: draw } = await admin
      .from("invoice_draws")
      .update({
        status: "paid",
        amount_paid: centsToDollarString(payment.amountCents),
        paid_at: new Date().toISOString(),
        stripe_payment_intent_id: payment.paymentIntentId,
      } as never)
      .eq("id", payment.drawId)
      .select("id, invoice_id")
      .maybeSingle<{ id: string; invoice_id: string }>();
    const settledInvoice = draw?.invoice_id ?? invoiceId;
    if (settledInvoice && payment.paymentIntentId) {
      await admin.from("payments").insert({
        invoice_id: settledInvoice,
        amount_cents: payment.amountCents,
        method: payment.method,
        stripe_payment_intent_id: payment.paymentIntentId,
        reference: "Stripe test",
      });
    }
    if (draw) revalidateInvoice(admin, draw.invoice_id);
    return;
  }

  if (!invoiceId) return;
  const { error } = await admin.from("payments").insert({
    invoice_id: invoiceId,
    amount_cents: payment.amountCents,
    method: payment.method,
    stripe_payment_intent_id: payment.paymentIntentId,
    reference: "Stripe test",
  });
  if (error) return;
  await syncInvoiceFromPayments(admin, invoiceId);
  revalidateInvoice(admin, invoiceId);
}

async function revalidateInvoice(
  admin: ReturnType<typeof createAdminClient>,
  invoiceId: string,
) {
  const { data: invoice } = await admin
    .from("invoices")
    .select("job_id")
    .eq("id", invoiceId)
    .maybeSingle<{ job_id: string }>();
  revalidatePath(`/admin/invoices/${invoiceId}`);
  revalidatePath("/admin/invoices");
  revalidatePath("/admin");
  revalidatePath("/portal/payments");
  if (invoice?.job_id) {
    revalidatePath(`/admin/jobs/${invoice.job_id}`);
    revalidatePath(`/portal/jobs/${invoice.job_id}`);
  }
}
