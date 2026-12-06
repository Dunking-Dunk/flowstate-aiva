import { NextResponse } from "next/server";
import { z } from "zod";
import { addUser } from "@/core/accounts";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { createShopFromTemplate } from "@/core/shops";
import { LangSchema } from "@/core/config";
import { listKiosks, listShops, setShopTags } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** Platform admin only. GET: every shop with its kiosks. POST: a new shop from a vertical's template, with its own copy of the starting catalog and, if asked, its first manager. */
export async function GET(req: Request) {
  const access = await authorize(req, "shops.manage");
  if (!access.ok) return access.response;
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
  tags: z.array(z.string().min(1).max(30)).max(10).optional(),
  /** The first person who may sign in to this shop's admin. */
  manager: z.strictObject({ email: z.string().min(3).max(200), password: z.string().min(1).max(200) }).optional(),
});

export async function POST(req: Request) {
  const access = await authorize(req, "shops.manage");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = NewShop.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const { manager, tags, ...shopInput } = parsed.data;
  try {
    const shop = await createShopFromTemplate(shopInput, access.who);
    if (tags?.length) await setShopTags(getPool()!, shop.id, tags);
    const user = manager ? await addUser({ email: manager.email, password: manager.password, role: "shop_manager", shopId: shop.id }) : null;
    return NextResponse.json({ ok: true, shop, manager: user ? { id: user.id, email: user.email } : null }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}
