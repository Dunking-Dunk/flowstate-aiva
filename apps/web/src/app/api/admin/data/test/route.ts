import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { readBody } from "@/core/adminGuard";
import { WebhookSchema } from "@/core/dataPolicy";
import { accepted, sendWebhook } from "@/core/destinations";
import { FAILURE_TEXT } from "@/core/toolRunner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.strictObject({ webhook: WebhookSchema });

/** POST { webhook }: sends one clearly marked test order to the address (saved or not) and says what came back. No customer is involved; the order is invented. */
export async function POST(req: Request) {
  const access = await authorize(req, "shop.agent");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const r = await sendWebhook(parsed.data.webhook, {
    event: "test", shop: access.shop, orderId: "TEST-0000", pack: "test", total: 0, lines: [{ label: "Test item", qty: 1, unitPrice: 0 }], at: new Date().toISOString(),
  });
  if (r.ok) return NextResponse.json({ ok: accepted(r), status: r.status, ms: r.ms, message: accepted(r) ? "The service accepted the test order." : `The service answered ${r.status}, which is not an acceptance.` });
  return NextResponse.json({ ok: false, reason: r.reason, message: FAILURE_TEXT[r.reason as keyof typeof FAILURE_TEXT] ?? r.detail, detail: r.detail, ms: r.ms });
}
