import { NextResponse } from "next/server";
import { z } from "zod";
import { capturing } from "@/core/dataPolicy";
import { contactOut } from "@/core/orderOut";
import { maybePurge } from "@/core/retention";
import { checkConfig } from "@/core/platform";
import { configFor, identify } from "@/core/shops";
import { findOrder, saveContact } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.strictObject({
  sessionId: z.string().max(64),
  orderId: z.string().max(40),
  name: z.string().trim().max(60).regex(/^$|^[\p{L}][\p{L}\p{M} .'-]*$/u, "a name has letters, spaces and . ' - only").optional(),
  phone: z.string().regex(/^$|^[6-9]\d{9}$/, "a 10-digit mobile number").optional(),
});

/**
 * POST { sessionId, orderId, name?, phone? }: what the customer typed on the screen for their own order. Only what the shop asks for is kept, the model never
 * sees it, and the change log records that it happened, not what was typed. The order must be this counter's shop's and this visit's.
 */
export async function POST(req: Request) {
  const who = await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  const { shopId, preview } = who.identity;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  if (preview) return NextResponse.json({ ok: true }); // an admin trying the counter out: nothing is kept
  const pool = getPool();
  if (!pool || !shopId) return NextResponse.json({ error: "not_asked" }, { status: 409 });
  const config = configFor(who.identity, () => checkConfig());
  const asked = capturing(config.data);
  if (!asked) return NextResponse.json({ error: "not_asked" }, { status: 409 });
  const { sessionId, orderId } = parsed.data;
  const name = asked.name === "off" ? "" : (parsed.data.name ?? "");
  const phone = asked.phone === "off" ? "" : (parsed.data.phone ?? "");
  if ((asked.name === "required" && !name) || (asked.phone === "required" && !phone) || (!name && !phone)) return NextResponse.json({ error: "missing" }, { status: 400 });
  const order = await findOrder(pool, shopId, orderId, sessionId);
  if (!order) return NextResponse.json({ error: "no_such_order" }, { status: 404 });
  if (await saveContact(pool, shopId, orderId, { name, phone })) {
    mirrorAudit("config", "contact.taken", null, { orderId }, shopId, "kiosk");
    contactOut({
      shop: shopId, order, customer: { ...(name ? { name } : {}), ...(phone ? { phone } : {}) }, hook: config.data?.webhook,
      deps: { audit: (what, detail) => void mirrorAudit("config", what, null, detail, shopId, "app") },
    });
    maybePurge(shopId, config.data?.retentionDays);
  }
  return NextResponse.json({ ok: true });
}
