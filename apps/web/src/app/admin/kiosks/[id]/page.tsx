import Link from "next/link";
import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { integrations } from "@/core/integrations";
import { loadMetro } from "@/core/metroData";
import { readManifest } from "@/core/packManifest";
import { STANDARD, presetOf, presetsFor, sellingFor } from "@/core/presets";
import { composeConfig } from "@/core/shops";
import { loadPack } from "@/engine";
import CounterForm from "@/modules/admin/CounterForm";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getKiosk, getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** One counter: how it sells (preset and switches), where it stands, and a look at its screen. The address names the counter, so it can be linked to. */
export default async function CounterPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await adminContext("kiosks.manage");
  if (!ctx) return <Empty>You are not allowed to manage counters.</Empty>;
  const pool = getPool();
  const { id } = await params;
  const kiosk = pool ? await readOrNull(() => getKiosk(pool, decodeURIComponent(id)), "read kiosk") : null;
  if (!pool || !kiosk || (ctx.actor.role === "shop_manager" && kiosk.shopId !== ctx.shop)) return <Empty>There is no such counter. <Link href="/admin/kiosks" className="underline">All counters</Link></Empty>;
  const shop = await readOrNull(() => getShop(pool, kiosk.shopId), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  let config;
  try {
    config = composeConfig(currentConfig().config, shop, kiosk);
  } catch (err) {
    return <Empty>This counter&apos;s settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const manifest = readManifest(kiosk.pack);
  const canHoldSeveral = loadPack(kiosk.pack).flow.catalog.severalProducts;
  const selling = sellingFor(config, kiosk.pack);
  const stations = kiosk.pack === "chennai-metro" ? loadMetro().fare_order.map((s) => ({ id: s, name: loadMetro().stations[s]?.name ?? s })) : [];
  return (
    <>
      <p className="mb-3 text-[15px]">
        <Link href="/admin/kiosks" className="font-semibold underline">Counters</Link>
        <span className="text-[#5B6270]"> › {shop.name} › {kiosk.name}</span>
      </p>
      <PageHeader scope="shop" scopeDetail="This counter only" title={kiosk.name} subtitle={`${manifest.name}. What you change here reaches this counter's next customer.`} />
      <CounterForm
        id={kiosk.id}
        pack={kiosk.pack}
        presets={presetsFor(kiosk.pack).map((p) => ({ id: p.id, name: p.name, summary: p.summary, manner: p.manner, selling: p.selling }))}
        canHoldSeveral={canHoldSeveral}
        standardManner={manifest.prompt}
        saved={{
          preset: presetOf(config, kiosk.pack)?.id ?? STANDARD,
          severalProducts: canHoldSeveral && selling.severalProducts !== false,
          upsell: selling.upsell !== false,
          pictures: selling.pictures !== false,
          manner: config.roles?.[kiosk.pack]?.prompt ?? "",
          station: config.kioskStation,
          payment: config.payment ?? "online",
        }}
        services={integrations()}
        stations={stations}
      />
    </>
  );
}
