import { NextResponse } from "next/server";
import { markPaid } from "@/modules/postgres/data.mjs";
import { guarded, getPool } from "@/modules/postgres/pool";
import { paidOrderFromWebhook, signedByStripe, stripeConfig } from "@/modules/payment/stripe";

export const dynamic = "force-dynamic";

/** Stripe tells us an order was paid, also when the customer paid after the screen moved on. Believed only with Stripe's signature (STRIPE_WEBHOOK_SECRET). */
export async function POST(req: Request) {
  const config = stripeConfig();
  if (!config?.webhookSecret) return NextResponse.json({ error: "not_configured" }, { status: 404 });
  const payload = await req.text();
  // Refused aloud, so a wrong secret shows in Stripe's dashboard instead of silently marking nothing.
  if (!signedByStripe(config, payload, req.headers.get("stripe-signature"))) return NextResponse.json({ error: "bad_signature" }, { status: 400 });
  const orderId = paidOrderFromWebhook(payload);
  const pool = getPool();
  if (orderId && pool) await guarded(() => markPaid(pool, orderId, Date.now()), "mark paid (webhook)");
  return NextResponse.json({ received: true });
}
