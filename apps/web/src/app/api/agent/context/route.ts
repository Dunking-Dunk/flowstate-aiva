import { NextResponse } from "next/server";
import { agentAuthorized } from "@/core/agentLink";
import { isPack, readCatalog, readPlaces } from "@/core/packData";
import { identityFor } from "@/core/shops";
import { shopCatalogItems } from "@/modules/postgres/catalog";

export const dynamic = "force-dynamic";

const MAX_TERMS = 80; // Deepgram takes a limited number of keyterms

/**
 * GET ?pack=  the words customers say in this pack (stations, TV names, choices and the spellings added in the
 * admin), for the agent to give the speech recogniser. Read from the data folder on every call, so an edit in
 * the admin reaches the next customer. Not for browsers: it needs the LiveKit secret.
 */
export async function GET(req: Request) {
  if (!agentAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const pack = new URL(req.url).searchParams.get("pack");
  if (!isPack(pack)) return NextResponse.json({ error: "invalid_pack" }, { status: 400 });

  const who = await identityFor(new URL(req.url).searchParams.get("shop") ?? undefined);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });

  // Most useful first: the names themselves, then the same names in other languages, then the spellings people use.
  // The agent keeps as many as fit the recogniser's limit, in this order.
  const tiers: string[][] = [[], [], []];
  const seen = new Set<string>();
  const add = (tier: number, s: unknown) => {
    if (typeof s !== "string") return;
    const t = s.trim();
    const key = t.toLowerCase();
    if (t.length < 3 || t.length > 40 || /^\d+$/.test(t) || seen.has(key)) return;
    seen.add(key);
    tiers[tier].push(t);
  };
  try {
    const places = readPlaces(pack).groups;
    const items = who.identity.shopId ? ((await shopCatalogItems(pack, who.identity.shopId)) ?? readCatalog(pack).file.items) : readCatalog(pack).file.items; // the shop's own names
    for (const g of places) for (const v of g.values) add(0, v.label);
    for (const item of items) {
      add(0, item.label);
      add(0, item.attrs.brand);
    }
    for (const g of places) for (const v of g.values) for (const n of Object.values(v.names ?? {})) add(1, n);
    for (const g of places) for (const v of g.values) for (const a of v.aliases) add(2, a);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "context_failed" }, { status: 500 });
  }
  return NextResponse.json({ pack, keyterms: tiers.flat().slice(0, MAX_TERMS) });
}
