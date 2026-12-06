import { NextResponse } from "next/server";
import { authorize } from "@/core/adminAccess";
import { failure } from "@/core/adminGuard";
import { isPack } from "@/core/packData";
import { readShopCatalog } from "@/core/shopCatalog";
import { catalogToCsv } from "@/modules/catalog/csv";

export const dynamic = "force-dynamic";

/** GET ?pack=  the shop's catalog for that pack as a spreadsheet (CSV): id, label, price, then one column for each attribute. */
export async function GET(req: Request) {
  const access = await authorize(req, "catalog.read");
  if (!access.ok) return access.response;
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return NextResponse.json({ error: "invalid", message: "That is not a pack this shop runs." }, { status: 400 });
  try {
    const { file } = await readShopCatalog(access.shop, pack);
    return new NextResponse("﻿" + catalogToCsv(file), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${access.shop}-${pack}-menu.csv"`, "Cache-Control": "no-store" },
    });
  } catch (err) {
    return failure(err);
  }
}
