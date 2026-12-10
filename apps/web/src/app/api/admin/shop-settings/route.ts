import { NextResponse } from "next/server";
import type { SettingsActor } from "@/core/shopSettings";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { saveSettings } from "@/core/shops";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ settings: z.record(z.string(), z.unknown()), kioskId: z.string().max(60).optional() });

/**
 * GET: this shop's own settings. PATCH { settings, kioskId? }: change them. A shop manager may set only the allowed list (languages, hands-free, saving
 * conversations, the counter's station, the assistant's manner, timings inside a safe range); the platform admin may also set speech, model switches and modules.
 * A value outside its range is refused with the key named, and nothing is saved.
 */
export async function GET(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool || access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const shop = await getShop(pool, access.shop);
  if (!shop) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ shop: { id: shop.id, name: shop.name, vertical: shop.vertical, languages: shop.languages, timezone: shop.timezone, currency: shop.currency }, settings: shop.settings });
}

export async function PATCH(req: Request) {
  const access = await authorize(req, "shop.settings");
  if (!access.ok) return access.response;
  if (access.shop === "demo") return NextResponse.json({ error: "demo_uses_platform_settings" }, { status: 409 });
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    await saveSettings({ shopId: access.shop, kioskId: parsed.data.kioskId }, parsed.data.settings, access.actor.role as SettingsActor, access.who);
    return NextResponse.json({ ok: true, appliesFrom: "the next customer" });
  } catch (err) {
    return failure(err);
  }
}
