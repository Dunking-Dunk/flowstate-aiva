import Link from "next/link";
import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { countersUsing, presetUpdates } from "@/core/presetUpdates";
import { presetOf } from "@/core/presets";
import TakePreset from "@/modules/admin/TakePreset";
import { history } from "@/core/publish";
import { composeConfig } from "@/core/shops";
import History from "@/modules/admin/History";
import OpenShop from "@/modules/admin/OpenShop";
import { Card, Empty, PageHeader, packName, when } from "@/modules/admin/ui";
import { versionViews } from "@/modules/admin/versions";
import { getShop, listKiosks, type KioskRow, type ShopRow } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

function presetName(shop: ShopRow, kiosk: KioskRow): string {
  try {
    return presetOf(composeConfig(currentConfig().config, shop, kiosk), kiosk.pack)?.name ?? "Standard";
  } catch {
    return "Settings need attention";
  }
}

/** One shop: its counters and what each does, and the shop's published versions. */
export default async function ShopPage({ params }: { params: Promise<{ shop: string }> }) {
  const ctx = await adminContext("kiosks.manage");
  if (!ctx) return <Empty>You are not allowed to see this shop.</Empty>;
  const pool = getPool();
  const id = decodeURIComponent((await params).shop);
  if (!pool || (ctx.actor.role === "shop_manager" && id !== ctx.shop)) return <Empty>There is no such shop.</Empty>;
  const shop = await readOrNull(() => getShop(pool, id), "read shop");
  if (!shop) return <Empty>There is no such shop.</Empty>;
  const kiosks = (await readOrNull(() => listKiosks(pool, shop.id), "list kiosks")) ?? [];
  const versions = versionViews((await readOrNull(() => history({ shopId: shop.id }, 11), "read versions")) ?? []).slice(0, 10);
  const updates = await Promise.all(presetUpdates(shop.presets).map(async (u) => ({ ...u, counters: (await readOrNull(() => countersUsing(pool, shop.id, u.id), "list counters")) ?? [] })));
  return (
    <>
      {ctx.actor.role === "platform_admin" && ctx.shop !== shop.id && <OpenShop shop={shop.id} />}
      {ctx.actor.role === "platform_admin" && (
        <p className="mb-3 text-[15px]">
          <Link href="/admin/shops" className="font-semibold underline">Shops</Link>
          <span className="text-muted-foreground"> › {shop.name}</span>
        </p>
      )}
      <PageHeader scope="shop" title={shop.name} subtitle={`${packName(shop.vertical)}. ${kiosks.length} ${kiosks.length === 1 ? "counter" : "counters"}.`} />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {kiosks.map((k) => (
          <Card key={k.id}>
            <p className="text-lg font-bold">{k.name}</p>
            <p className="text-[15px]">{presetName(shop, k)}</p>
            <p className="text-sm text-muted-foreground">{!k.paired ? "Not paired yet" : k.lastSeenAt ? `Last used ${when(new Date(k.lastSeenAt).getTime())}` : "Paired, not used yet"}{k.draft ? " · has a draft" : ""}</p>
            <p className="mt-3">
              <Link href={`/admin/shops/${encodeURIComponent(shop.id)}/counters/${encodeURIComponent(k.id)}`} className="font-semibold underline">Open</Link>
            </p>
          </Card>
        ))}
        <Card>
          <p className="text-[15px]"><Link href="/admin/kiosks" className="font-semibold underline">Add or pair a counter</Link></p>
          <p className="mt-2 text-[15px]"><Link href="/admin/shop" className="font-semibold underline">Shop settings</Link></p>
        </Card>
      </div>
      {updates.map((u) => (
        <Card key={u.id} title={`${u.name}: an update is available`} note={`Version ${u.from} is in use${u.counters.length ? ` at ${u.counters.join(", ")}` : ""}; version ${u.to} is newer. Nothing changes until you take it.`} className="mb-5">
          {u.changes.length ? (
            <ul className="mb-3 list-disc pl-5 text-[15px]">
              {u.changes.map((c) => <li key={c.what}>{c.what}: {c.from} → {c.to}</li>)}
            </ul>
          ) : (
            <p className="mb-3 text-[15px]">Only its description changed.</p>
          )}
          <TakePreset preset={u.id} />
        </Card>
      ))}
      <Card title="Shop settings: published versions" note="Shop settings are live as soon as they are saved; every save is kept here.">
        <History versions={versions} url="/api/admin/shop-versions" method="POST" />
      </Card>
    </>
  );
}
