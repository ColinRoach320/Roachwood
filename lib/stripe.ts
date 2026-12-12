import Stripe from "stripe";

/**
 * Server-side Stripe client. Pinned to a recent API version so the
 * payload shape stays stable across Stripe-side changes.
 *
 * The client is created on first use. Importing this module must not
 * throw when STRIPE_SECRET_KEY is unset — the marketing site, login,
 * and workshop all build and run without Stripe. Callers that charge
 * cards should treat a missing key as "payments not configured".
 *
 * Never import this from a client component. Pair it with
 * `runtime = "nodejs"` in route handlers.
 */

const API_VERSION = "2026-04-22.dahlia";

let cached: Stripe | null = null;

export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  if (!cached) {
    cached = new Stripe(key, {
      apiVersion: API_VERSION,
      appInfo: { name: "Roachwood", url: "https://roachwood.co" },
    });
  }
  return cached;
}

function liveStripe(): Stripe {
  const client = getStripe();
  if (!client) {
    throw new Error("Stripe is not configured. Set STRIPE_SECRET_KEY.");
  }
  return client;
}

/**
 * Existing call sites use `stripe.paymentLinks.create(...)`. Property
 * access builds the client, so a missing key fails the request instead
 * of the build.
 */
export const stripe: Stripe = new Proxy({} as Stripe, {
  get(_target, prop) {
    const client = liveStripe() as unknown as Record<PropertyKey, unknown>;
    const value = client[prop];
    return typeof value === "function" ? value.bind(client) : value;
  },
});
