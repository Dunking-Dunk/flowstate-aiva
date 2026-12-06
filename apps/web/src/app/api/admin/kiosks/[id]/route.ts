import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { newPairingCode, removeKiosk, saveSettings } from "@/core/shops";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Change = z.strictObject({ repair: z.literal(true).optional(), settings: z.record(z.string(), z.unknown()).optional() });

/** A manager reaches only their own shop's counters; another shop's counter is "not found", the same as one that does not exist. */
async function counter(req: Request, id: string) {
  const access = await authorize(req, "kiosks.manage");
  if (!access.ok) return { ok: false as const, response: access.response };
  const pool = getPool();
  if (!pool) return { ok: false as const, response: NextResponse.json({ error: "no_database" }, { status: 503 }) };
  const kiosk = await getKiosk(pool, id);
  if (!kiosk || (access.actor.role === "shop_manager" && kiosk.shopId !== access.shop)) return { ok: false as const, response: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  return { ok: true as const, access, pool, kiosk };
}

/** PATCH { repair: true }: sign the device out and make a new pairing code. PATCH { settings }: this counter's own settings. DELETE: remove the counter. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const got = await counter(req, id);
  if (!got.ok) return got.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    if (parsed.data.settings) await saveSettings({ shopId: got.kiosk.shopId, kioskId: id }, parsed.data.settings, got.access.actor.role, got.access.who);
    const code = parsed.data.repair ? await newPairingCode(id, got.access.who) : null;
    return NextResponse.json({ ok: true, kiosk: await getKiosk(got.pool, id), ...(code ? { pairingCode: code.code, expiresAt: code.expiresAt } : {}) });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const got = await counter(req, id);
  if (!got.ok) return got.response;
  try {
    await removeKiosk(id, got.access.who);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
