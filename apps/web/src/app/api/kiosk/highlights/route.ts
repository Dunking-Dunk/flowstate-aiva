import { NextResponse } from "next/server";
import { highlightsFrom } from "@/core/highlights";
import { readCatalog, isPack } from "@/core/packData";
import { checkConfig } from "@/core/platform";
import { configFor, identify } from "@/core/shops";
import { shopCatalogItems } from "@/modules/postgres/catalog";

export const dynamic = "force-dynamic";

/** For the kiosk's idle screen: names and prices the counter would show a customer anyway. */
export async function GET(req: Request) {
  const who = await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  try {
    const pack = configFor(who.identity, () => checkConfig()).activePack;
    if (!isPack(pack)) return NextResponse.json({ items: [] });
    const own = who.identity.shopId ? await shopCatalogItems(pack, who.identity.shopId) : null;
    return NextResponse.json({ items: highlightsFrom(own ?? readCatalog(pack).file.items) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ items: [] });
  }
}
