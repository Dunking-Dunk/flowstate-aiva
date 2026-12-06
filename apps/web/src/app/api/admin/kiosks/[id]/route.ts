import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, failure, readBody } from "@/core/adminGuard";
import { newPairingCode, removeKiosk, saveSettings } from "@/core/shops";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Change = z.strictObject({ repair: z.literal(true).optional(), settings: z.record(z.string(), z.unknown()).optional() });

/** PATCH { repair: true }: sign the device out and make a new pairing code. PATCH { settings }: this counter's own settings. DELETE: remove the counter. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = guard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  try {
    const kiosk = await getKiosk(pool, id);
    if (!kiosk) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (parsed.data.settings) await saveSettings({ shopId: kiosk.shopId, kioskId: id }, parsed.data.settings, "platform_admin");
    const code = parsed.data.repair ? await newPairingCode(id) : null;
    return NextResponse.json({ ok: true, kiosk: await getKiosk(pool, id), ...(code ? { pairingCode: code.code, expiresAt: code.expiresAt } : {}) });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = guard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  try {
    await removeKiosk(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
