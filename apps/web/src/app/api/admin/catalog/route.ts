import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure, readBody } from "@/core/adminGuard";
import { isPack } from "@/core/packData";
import { deleteShopItem, readShopCatalog, resetShopCatalog, rollbackShopItem, saveShopItem, shopCatalogHistory } from "@/core/shopCatalog";

export const dynamic = "force-dynamic";

const badPack = () => NextResponse.json({ error: "invalid", message: "That is not a pack this shop runs." }, { status: 400 });

/**
 * The catalog of the shop the caller is in (a manager: their own; the platform admin: the one they opened, or ?shop=).
 * GET ?pack=  the items; GET ?pack=&history=1  the change history. POST { pack, item }  add or change one. POST { pack, reset: true }  back to the template.
 * POST { pack, rollback: id }  undo one change from the history. DELETE { pack, id }  remove one.
 */
export async function GET(req: Request) {
  const access = await authorize(req, "catalog.read");
  if (!access.ok) return access.response;
  const url = new URL(req.url);
  const pack = url.searchParams.get("pack");
  if (!isPack(pack)) return badPack();
  try {
    if (url.searchParams.get("history")) return NextResponse.json({ history: await shopCatalogHistory(access.shop, pack) });
    return NextResponse.json(await readShopCatalog(access.shop, pack));
  } catch (err) {
    return failure(err);
  }
}

export async function POST(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, item, reset, rollback } = (read.body ?? {}) as { pack?: unknown; item?: unknown; reset?: unknown; rollback?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    const file = reset === true ? await resetShopCatalog(access.shop, pack, access.who) : typeof rollback === "number" ? await rollbackShopItem(access.shop, pack, rollback, access.who) : await saveShopItem(access.shop, pack, item, access.who);
    return NextResponse.json({ ok: true, file });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(req: Request) {
  const access = await authorize(req, "catalog.edit");
  if (!access.ok) return access.response;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const { pack, id } = (read.body ?? {}) as { pack?: unknown; id?: unknown };
  if (!isPack(pack)) return badPack();
  try {
    return NextResponse.json({ ok: true, file: await deleteShopItem(access.shop, pack, String(id ?? ""), access.who) });
  } catch (err) {
    return failure(err);
  }
}
