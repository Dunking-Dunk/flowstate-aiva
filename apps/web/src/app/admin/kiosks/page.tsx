import { adminContext } from "@/core/adminPage";
import { readManifests } from "@/core/packManifest";
import KiosksConsole from "@/modules/admin/KiosksConsole";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop, listKiosks } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function KiosksPage() {
  const ctx = await adminContext("kiosks.manage");
  if (!ctx) return <Empty>You are not allowed to manage counters.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Counters belong to a shop. {ctx.actor.role === "platform_admin" ? "Open a shop first." : ""}</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  const kiosks = await listKiosks(pool, ctx.shop);
  const kinds = readManifests().map((m) => ({ id: m.id, name: m.name }));
  return (
    <>
      <PageHeader scope="shop" title="Counters" subtitle="The screens your customers talk to. Add one, then type the code it shows on the device. A counter shows as online while it is being used." />
      <KiosksConsole
        shopId={shop.id}
        shopName={shop.name}
        kiosks={kiosks.map((k) => ({ id: k.id, name: k.name, pack: k.pack, paired: k.paired, pairingOpen: k.pairingOpen, lastSeenAt: k.lastSeenAt ? new Date(k.lastSeenAt).toISOString() : null }))}
        kinds={kinds}
        vertical={shop.vertical}
        canPickKind={ctx.actor.role === "platform_admin"}
        now={Date.now()}
      />
    </>
  );
}
