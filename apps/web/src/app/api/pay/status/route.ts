import { NextResponse } from "next/server";
import { getPlatform } from "@/core/platform";
import { identify, shopKey } from "@/core/shops";
import { DemoPayment } from "@/modules/payment/demo";
import { Payments } from "@/modules/payment/payments";
import { stripeConfig } from "@/modules/payment/stripe";

export const dynamic = "force-dynamic";

/**
 * GET ?sessionId=  has the provider seen this visit's payment? The screen asks while it shows the code, then sends one "payment_check" turn, which asks the
 * provider again: nothing here changes an order, and nothing a browser says is believed.
 */
export async function GET(req: Request) {
  const who = await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  const id = new URL(req.url).searchParams.get("sessionId") ?? "";
  const session = id ? await getPlatform().sessions.get(id) : null;
  const pay = (session?.meta?.brain as { pay?: { method?: string; ref?: string } } | undefined)?.pay;
  if (!session || shopKey(session) !== shopKey(who.identity) || session.state !== "PAY" || pay?.method !== "stripe" || !pay.ref) return NextResponse.json({ state: "none" });
  const state = await new Payments("stripe", new DemoPayment(), stripeConfig()).status(pay.ref);
  return NextResponse.json({ state });
}
