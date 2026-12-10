import { NextResponse } from "next/server";
import { agentAuthorized } from "@/core/agentLink";
import { currentConfig } from "@/core/configStore";
import { effectiveRole } from "@/core/packManifest";
import { isPack, readCatalog, readDetails } from "@/core/packData";
import { configFor, identityFor } from "@/core/shops";
import { shopCatalogItems } from "@/modules/postgres/catalog";

export const dynamic = "force-dynamic";

/**
 * GET ?pack=&shop=&kiosk=  the assistant's role for the voice agent: its prompt (as the admin set it), its tools, the websites it may quote, and, for a
 * sales pack, what is in stock to recommend from (id, name, price and details come from the catalog, never from the model). Read on every
 * call, so an edit in the admin reaches the next customer. Not for browsers: it needs the LiveKit secret.
 */
export async function GET(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return NextResponse.json({ error: "invalid_pack" }, { status: 400 });
  // The shop the room was dispatched for (the agent is trusted; the name comes from the room's metadata, written by this app): its settings and its own catalog.
  const params = new URL(req.url).searchParams;
  const who = await identityFor(params.get("shop") ?? undefined, params.get("kiosk") ?? undefined);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  try {
    const role = effectiveRole(pack, configFor(who.identity, () => currentConfig().config));
    const catalog = who.identity.shopId ? ((await shopCatalogItems(pack, who.identity.shopId)) ?? readCatalog(pack).file.items) : readCatalog(pack).file.items;
    const items = role.tools.includes("advise") ? catalog.map((i) => ({ id: i.id, label: i.label, price: i.price, attrs: i.attrs })) : [];
    const details = role.tools.includes("screen") ? readDetails(pack) : {}; // what the assistant may set: sizes, budget, use
    return NextResponse.json({ ...role, items, details });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "role_failed" }, { status: 500 });
  }
}
