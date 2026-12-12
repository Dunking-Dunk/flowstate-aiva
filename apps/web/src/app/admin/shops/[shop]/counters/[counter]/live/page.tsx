import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { checkShop } from "@/core/doctor";
import { liveRows, type LiveRow } from "@/core/liveSettings";
import { readManifest } from "@/core/packManifest";
import { history } from "@/core/publish";
import Findings from "@/modules/admin/Findings";
import { Badge, Empty, PageHeader } from "@/modules/admin/ui";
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
  const groups = [...new Set(rows.map((r) => r.group))];
  const back = `/admin/shops/${encodeURIComponent(shop.id)}/counters/${encodeURIComponent(kiosk.id)}`;
  return (
    <>
      <p className="mb-3 text-[15px]"><Link href={back} className="font-semibold underline">{shop.name} › {kiosk.name}</Link><span className="text-muted-foreground"> › Live settings</span></p>
      <PageHeader scope="shop" scopeDetail="This counter only" title="Live settings"
        subtitle={`${readManifest(kiosk.pack).name}. What customers get now: shop version ${shopVersion}, counter version ${counterVersion} (0 means never changed).${shop.draft || kiosk.draft ? " A draft is waiting and is not included." : ""}`} />
      <Findings findings={await checkShop(shop, [kiosk])} />
      {groups.map((group) => (
        <div key={group} className="mb-5 overflow-x-auto rounded-xl border border-border bg-card">
          <Table className="w-full min-w-[560px] text-[15px]">
            <TableHeader>
              <TableRow className="text-muted-foreground">
                <TableHead scope="col" className="w-[34%] border-b border-border px-4 py-3 font-semibold">{group}</TableHead>
                <TableHead scope="col" className="border-b border-border px-4 py-3 font-semibold">Value</TableHead>
                <TableHead scope="col" className="w-40 border-b border-border px-4 py-3 font-semibold">Set by</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.filter((r) => r.group === group).map((r) => (
                <TableRow key={r.label}>
                  <TableCell className="border-b border-border px-4 py-2.5">{r.label}</TableCell>
                  <TableCell className="border-b border-border px-4 py-2.5 break-words">{r.value}</TableCell>
                  <TableCell className="border-b border-border px-4 py-2.5"><Badge tone={r.from === "Standard" ? "soft" : "good"}>{r.from}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ))}
    </>
  );
}
