import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { addKiosk } from "@/core/shops";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

// A shop manager's shop is theirs from who they are, so `shopId` may be left out; naming another shop is refused.
const NewKiosk = z.strictObject({ id: z.string().min(1).max(60), shopId: z.string().min(1).max(60).optional(), name: z.string().min(1).max(80), pack: z.string().min(1).max(60).optional() });

/**
 * POST: a new counter in a shop. It runs the shop's vertical unless the platform admin chooses another pack (a cinema runs a tickets counter and a snacks counter).
 * The answer holds the pairing code (eight digits, ten minutes, shown this once).
 */
export async function POST(req: Request) {
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = NewKiosk.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const access = await authorize(req, "kiosks.manage", parsed.data.shopId);
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  try {
    const shop = await getShop(pool, access.shop);
    if (!shop) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const pack = parsed.data.pack ?? shop.vertical;
    if (access.actor.role === "shop_manager" && pack !== shop.vertical) {
      return NextResponse.json({ error: "forbidden", message: "A counter runs your shop's own kind of assistant. Ask the platform admin to add one for another." }, { status: 403 });
    }
    const made = await addKiosk({ id: parsed.data.id, shopId: access.shop, name: parsed.data.name, pack }, access.who);
    return NextResponse.json({ ok: true, kiosk: made.kiosk, pairingCode: made.code, expiresAt: made.expiresAt }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}

/** GET: this shop's counters. */
export async function GET(req: Request) {
  const access = await authorize(req, "kiosks.manage");
  if (!access.ok) return access.response;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const { listKiosks } = await import("@/modules/postgres/data.mjs");
  return NextResponse.json({ kiosks: await listKiosks(pool, access.shop) });
}
