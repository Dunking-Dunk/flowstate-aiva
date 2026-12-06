import { NextResponse } from "next/server";
import { z } from "zod";
import { VIEW_SHOP_COOKIE, authorize } from "@/core/adminAccess";
import { readBody } from "@/core/adminGuard";
import { overHttps } from "@/core/adminAuth";
import { mirrorAudit } from "@/modules/postgres/mirror";

export const dynamic = "force-dynamic";

const Body = z.strictObject({ shop: z.string().min(1).max(60) });

/** POST { shop }: the platform admin opens that shop's console ("open as shop"). Everything in the admin then shows that shop, and the change log says who opened it. */
export async function POST(req: Request) {
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = Body.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  const access = await authorize(req, "shops.manage", parsed.data.shop); // names the shop, so an unknown one is a 404
  if (!access.ok) return access.response;
  // "shops.manage" does not check that the shop exists; "catalog.read" (a shop permission) does.
  const check = await authorize(req, "catalog.read", parsed.data.shop);
  if (!check.ok) return check.response;
  mirrorAudit("config", "shop.opened", null, {}, parsed.data.shop, access.who);
  const res = NextResponse.json({ ok: true, shop: parsed.data.shop });
  res.cookies.set(VIEW_SHOP_COOKIE, parsed.data.shop, { httpOnly: true, sameSite: "strict", secure: overHttps(req), path: "/", maxAge: 12 * 3600 });
  return res;
}
