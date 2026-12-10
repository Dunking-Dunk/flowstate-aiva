import { NextResponse } from "next/server";
import type { SettingsActor } from "@/core/shopSettings";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { discardDraft, publishDraft, restoreVersion, saveDraft } from "@/core/publish";
import { newPairingCode, removeKiosk, saveSettings } from "@/core/shops";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Change = z.strictObject({
  repair: z.literal(true).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  draft: z.record(z.string(), z.unknown()).optional(),
  reset: z.array(z.string().max(60)).max(30).optional(),
  publish: z.literal(true).optional(),
  discard: z.literal(true).optional(),
  restore: z.number().int().positive().optional(),
});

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

/**
 * PATCH { repair: true }: sign the device out and make a new pairing code. { settings }: this counter's own settings, live at once. { draft, reset }: changes
 * kept until { publish: true } (or dropped by { discard: true }). { restore: versionId }: an earlier version put back. DELETE: remove the counter.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const got = await counter(req, id);
  if (!got.ok) return got.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Change.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    const target = { shopId: got.kiosk.shopId, kioskId: id };
    const { settings, draft, reset, publish, discard, restore } = parsed.data;
    if (settings) await saveSettings(target, settings, got.access.actor.role as SettingsActor, got.access.who);
    if (draft || reset) await saveDraft(target, draft ?? {}, reset ?? [], got.access.actor.role as SettingsActor);
    if (publish) await publishDraft(target, got.access.who);
    if (discard) await discardDraft(target);
    if (restore) await restoreVersion(target, restore, got.access.actor.role as SettingsActor, got.access.who);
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
