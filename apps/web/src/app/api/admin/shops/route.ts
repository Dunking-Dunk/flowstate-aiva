import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, failure, readBody } from "@/core/adminGuard";
import { createShopFromTemplate } from "@/core/shops";
import { LangSchema } from "@/core/config";
import { listKiosks, listShops } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** Platform admin only (the admin PIN until accounts exist). GET: every shop with its kiosks. POST: a new shop from a vertical's template, with its own copy of the starting catalog. */
export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const pool = getPool();
  if (!pool) return NextResponse.json({ error: "no_database" }, { status: 503 });
  const [shops, kiosks] = await Promise.all([listShops(pool), listKiosks(pool)]);
  return NextResponse.json({ shops: shops.map((s) => ({ ...s, kiosks: kiosks.filter((k) => k.shopId === s.id) })) });
}

const NewShop = z.strictObject({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(80),
  vertical: z.string().min(1).max(60),
  languages: z.array(LangSchema).min(1).optional(),
  timezone: z.string().max(60).optional(),
  currency: z.string().length(3).optional(),
});

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = NewShop.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, shop: await createShopFromTemplate(parsed.data) }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}
