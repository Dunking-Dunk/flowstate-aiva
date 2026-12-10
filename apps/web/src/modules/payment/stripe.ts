import crypto from "node:crypto";
import type { PaymentState } from "@/core/providers";

/**
 * Stripe Checkout over plain HTTP (no SDK). The kiosk shows the session's address as a QR; the customer pays on Stripe's own page on their phone, so no
 * card or UPI detail ever touches this app. "Paid" is only what Stripe says: the status asked from its API, or its signed webhook.
 */
const API = "https://api.stripe.com/v1";
/** The shortest a Checkout session may live is 30 minutes; a little more, so a slow clock does not refuse it. */
const LIVES_SECONDS = 31 * 60;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface StripeConfig {
  secretKey: string;
  webhookSecret?: string;
}

export function stripeConfig(env: Record<string, string | undefined> = process.env): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey || !/^(sk|rk)_(test|live)_/.test(secretKey)) return null;
  return { secretKey, webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || undefined };
}

export const isTestKey = (key: string): boolean => /^(sk|rk)_test_/.test(key);

async function call(config: StripeConfig, method: "GET" | "POST", path: string, form: Record<string, string> | undefined, fetcher: Fetcher): Promise<Record<string, unknown>> {
  const res = await fetcher(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.secretKey}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${(body.error as { message?: string } | undefined)?.message ?? "request failed"}`);
  return body;
}

export interface CheckoutOrder {
  orderId: string;
  total: number;
  /** Where Stripe sends the customer's phone afterwards. */
  returnUrl: string;
  name?: string;
}

export async function createCheckout(config: StripeConfig, order: CheckoutOrder, fetcher: Fetcher = fetch, now: number = Date.now()): Promise<{ ref: string; url: string }> {
  const body = await call(
    config,
    "POST",
    "/checkout/sessions",
    {
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "inr",
      "line_items[0][price_data][unit_amount]": String(Math.round(order.total * 100)), // paise
      "line_items[0][price_data][product_data][name]": order.name || `Order ${order.orderId}`,
      client_reference_id: order.orderId,
      "metadata[order_id]": order.orderId,
      success_url: order.returnUrl,
      cancel_url: order.returnUrl,
      expires_at: String(Math.floor(now / 1000) + LIVES_SECONDS),
    },
    fetcher,
  );
  if (typeof body.id !== "string" || typeof body.url !== "string") throw new Error("Stripe sent no checkout address");
  return { ref: body.id, url: body.url };
}

export async function checkoutState(config: StripeConfig, ref: string, fetcher: Fetcher = fetch): Promise<PaymentState> {
  const body = await call(config, "GET", `/checkout/sessions/${encodeURIComponent(ref)}`, undefined, fetcher);
  if (body.payment_status === "paid") return "paid";
  return body.status === "expired" ? "expired" : "waiting";
}

/** Closes a session nobody should pay any more (the customer went back or left). One already paid or expired refuses, which is fine. */
export async function expireCheckout(config: StripeConfig, ref: string, fetcher: Fetcher = fetch): Promise<void> {
  await call(config, "POST", `/checkout/sessions/${encodeURIComponent(ref)}/expire`, {}, fetcher).catch(() => {});
}

/** Whether a webhook was signed by Stripe with our secret, in the last five minutes. */
export function signedByStripe(config: StripeConfig, payload: string, header: string | null, now: number = Date.now()): boolean {
  if (!config.webhookSecret || !header) return false;
  const parts = header.split(",").map((p) => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", config.webhookSecret).update(`${t}.${payload}`).digest("hex"));
  return parts.some(([k, v]) => k === "v1" && v?.length === expected.length && crypto.timingSafeEqual(Buffer.from(v), expected));
}

/** The order a signed webhook says was paid, or null when the event is something else. Check `signedByStripe` first. */
export function paidOrderFromWebhook(payload: string): string | null {
  try {
    const event = JSON.parse(payload) as { type?: string; data?: { object?: { payment_status?: string; metadata?: { order_id?: string } } } };
    const session = event.data?.object;
    const done = event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
    return done && session?.payment_status === "paid" ? (session.metadata?.order_id ?? null) : null;
  } catch {
    return null;
  }
}
