import Link from "next/link";
import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { checkShop } from "@/core/doctor";
import { liveRows, type LiveRow } from "@/core/liveSettings";
import { readManifest } from "@/core/packManifest";
import { history } from "@/core/publish";
import Findings from "@/modules/admin/Findings";
import LiveSettingsTable from "@/modules/admin/LiveSettingsTable";
import { Empty, PageHeader, Tile } from "@/modules/admin/ui";
import { getKiosk, getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** What one counter is running on right now, and where each value came from. Our team's page; nothing is changed here. */
export default async function LiveSettingsPage({ params }: { params: Promise<{ shop: string; counter: string }> }) {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  const { shop: shopParam, counter } = await params;
  const kiosk = pool ? await readOrNull(() => getKiosk(pool, decodeURIComponent(counter)), "read kiosk") : null;
  const shop = pool && kiosk && kiosk.shopId === decodeURIComponent(shopParam) ? await readOrNull(() => getShop(pool, kiosk.shopId), "read shop") : null;
  if (!kiosk || !shop) return <Empty>There is no such counter. <Link href="/admin/shops" className="underline">All shops</Link></Empty>;
  let rows: LiveRow[];
  try {
    rows = liveRows(currentConfig().config, shop, kiosk);
  } catch (err) {
    return <Empty>These settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const version = async (kioskId?: string) => (await readOrNull(() => history({ shopId: shop.id, kioskId }, 1), "read version"))?.[0]?.version ?? 0;
  const [shopVersion, counterVersion] = [await version(), await version(kiosk.id)];
  const back = `/admin/shops/${encodeURIComponent(shop.id)}/counters/${encodeURIComponent(kiosk.id)}`;
  return (
    <>
      <p className="mb-3 text-[15px]"><Link href={back} className="font-semibold underline">{shop.name} › {kiosk.name}</Link><span className="text-muted-foreground"> › Live settings</span></p>
      <PageHeader scope="shop" scopeDetail="This counter only" title="Live settings" subtitle={`${readManifest(kiosk.pack).name}. What customers get now.${shop.draft || kiosk.draft ? " A draft is waiting and is not included." : ""}`} />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Tile label="Shop version" value={String(shopVersion)} note={shopVersion ? "Published" : "Never changed"} />
        <Tile label="Counter version" value={String(counterVersion)} note={counterVersion ? "Published" : "Never changed"} />
        <Tile label="Draft" value={shop.draft || kiosk.draft ? "Waiting" : "None"} note={shop.draft || kiosk.draft ? "Not live yet" : "All is live"} />
      </div>
      <Findings findings={await checkShop(shop, [kiosk])} />
      <LiveSettingsTable rows={rows} />
    </>
  );
}
