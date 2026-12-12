import { mirrorAudit } from "@/modules/postgres/mirror";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { readBody } from "@/core/adminGuard";
import { WebhookSchema } from "@/core/dataPolicy";
import { accepted, sendOrderMessage, sendWebhook, type OrderPayload } from "@/core/destinations";
import type { SafeResult } from "@/core/safeFetch";
import { FAILURE_TEXT } from "@/core/toolRunner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.strictObject({ webhook: WebhookSchema });

const said = (r: SafeResult): string => {
  if (r.ok) return accepted(r) ? "The service accepted the test order." : `The service answered ${r.status}, which is not an acceptance.`;
  return FAILURE_TEXT[r.reason as keyof typeof FAILURE_TEXT] ?? r.detail;
};

/**
 * POST { webhook }: sends one clearly marked test order to the address, phone and mailbox given (saved or not) and says what came back from each. No customer is
 * involved; the order is invented.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const hook = parsed.data.webhook;
  const payload: OrderPayload = { event: "test", shop: access.shop, orderId: "TEST-0000", pack: "test", total: 0, lines: [{ label: "Test item", qty: 1, unitPrice: 0 }], at: new Date().toISOString() };
  // Kept for the settings check: whether this shop's orders have been seen to arrive.
  const tried = (ok: boolean) => mirrorAudit("config", "order.test", null, { ok }, access.shop, access.who);
  if (!hook.whatsapp && !hook.email) {
    const r = await sendWebhook(hook, payload);
    tried(r.ok && accepted(r));
    if (r.ok) return NextResponse.json({ ok: accepted(r), status: r.status, ms: r.ms, message: said(r) });
    return NextResponse.json({ ok: false, reason: r.reason, message: said(r), detail: r.detail, ms: r.ms });
  }
  const ways: [string, Promise<SafeResult>][] = [];
  if (hook.url) ways.push(["Address", sendWebhook(hook, payload)]);
  if (hook.whatsapp) ways.push(["WhatsApp", sendOrderMessage("whatsapp", hook.whatsapp, payload)]);
  if (hook.email) ways.push(["Email", sendOrderMessage("email", hook.email, payload)]);
  const results = await Promise.all(ways.map(async ([name, sending]) => [name, await sending] as const));
  // A message service's refusal is worded as its own status; a missing key says so in the detail.
  const message = results.map(([name, r]) => `${name}: ${accepted(r) ? "accepted." : r.ok ? `answered ${r.status}, not accepted.` : r.detail}`).join("\n");
  const ok = results.every(([, r]) => accepted(r));
  tried(ok);
  return NextResponse.json({ ok, message });
}
