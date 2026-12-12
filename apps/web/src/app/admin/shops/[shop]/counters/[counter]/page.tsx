import Link from "next/link";
import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { integrations } from "@/core/integrations";
import { loadMetro } from "@/core/metroData";
import { readManifest } from "@/core/packManifest";
import { listVerticals } from "@/core/verticals";
import { STANDARD, notesFor, paymentFor, presetOf, presetsFor, sellingFor, stagesFor, type Preset } from "@/core/presets";
import { history } from "@/core/publish";
import { checkShop } from "@/core/doctor";
import { composeConfig } from "@/core/shops";
import Findings from "@/modules/admin/Findings";
import { loadPack } from "@/engine";
import CounterForm, { type Source, type Values } from "@/modules/admin/CounterForm";
import History from "@/modules/admin/History";
import OpenShop from "@/modules/admin/OpenShop";
import { Card, Empty, PageHeader } from "@/modules/admin/ui";
import { versionViews } from "@/modules/admin/versions";
import { getKiosk, getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

const has = (settings: unknown, path: string): boolean => {
  let at = settings as Record<string, unknown> | undefined;
  for (const key of path.split(".")) {
    if (!at || !(key in at)) return false;
    at = at[key] as Record<string, unknown>;
  }
  return true;
};

/** What a preset sets, by the settings' own paths. */
function presetSets(p: Preset): Values {
  const out: Values = {};
  for (const [k, v] of Object.entries(p.selling)) out[`selling.${k}`] = v;
  for (const [k, v] of Object.entries(p.stages ?? {})) {
    if (typeof v === "object") for (const [c, on] of Object.entries(v)) out[`stages.receipt.${c}`] = on;
    else out[`stages.${k}`] = v;
  }
  for (const [k, v] of Object.entries(p.notes ?? {})) out[`notes.${k}`] = v;
  if (p.payment) out.payment = p.payment;
  return out;
}

/** One counter: how it sells, how it talks, how it is paid, its draft and its published versions. The address names the shop and the counter. */
export default async function CounterPage({ params }: { params: Promise<{ shop: string; counter: string }> }) {
  const ctx = await adminContext("kiosks.manage");
  if (!ctx) return <Empty>You are not allowed to manage counters.</Empty>;
  const pool = getPool();
  const { shop: shopParam, counter } = await params;
  const kiosk = pool ? await readOrNull(() => getKiosk(pool, decodeURIComponent(counter)), "read kiosk") : null;
  if (!pool || !kiosk || kiosk.shopId !== decodeURIComponent(shopParam) || (ctx.actor.role === "shop_manager" && kiosk.shopId !== ctx.shop))
    return <Empty>There is no such counter. <Link href="/admin/kiosks" className="underline">All counters</Link></Empty>;
  const shop = await readOrNull(() => getShop(pool, kiosk.shopId), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  // The form shows the draft when there is one: it is what the preview shows and what Publish makes live.
  const mine = kiosk.draft ?? kiosk.settings;
  let config;
  try {
    config = composeConfig(currentConfig().config, shop, { ...kiosk, settings: mine });
  } catch (err) {
    return <Empty>This counter&apos;s settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const pack = kiosk.pack;
  const manifest = readManifest(pack);
  const flow = loadPack(pack).flow;
  const canHoldSeveral = flow.catalog.severalProducts;
  const preset = presetOf(config, pack);
  const selling = sellingFor(config, pack);
  const stages = stagesFor(config, pack);
  const notes = notesFor(config, pack);
  const standard: Values = {
    "selling.severalProducts": canHoldSeveral, "selling.upsell": true, "selling.pictures": true,
    "stages.needs": "ask", "stages.cards": flow.catalog.maxCards, "stages.compare": true, "stages.offers": 0,
    "stages.receipt.qr": true, "stages.receipt.whatsapp": true, "stages.receipt.email": true, "stages.receipt.sms": true, "stages.receipt.print": false,
    "notes.finding": "", "notes.offering": "", payment: "online", alsoSells: "none",
  };
  const saved: Values = {
    preset: preset?.id ?? STANDARD,
    "selling.severalProducts": canHoldSeveral && selling.severalProducts !== false,
    "selling.upsell": selling.upsell !== false,
    "selling.pictures": selling.pictures !== false,
    "stages.needs": stages.needs ?? "ask",
    "stages.cards": stages.cards ?? flow.catalog.maxCards,
    "stages.compare": stages.compare !== false,
    "stages.offers": stages.offers ?? 0,
    "stages.receipt.qr": stages.receipt?.qr !== false,
    "stages.receipt.whatsapp": stages.receipt?.whatsapp !== false,
    "stages.receipt.email": stages.receipt?.email !== false,
    "stages.receipt.sms": stages.receipt?.sms !== false,
    "stages.receipt.print": stages.receipt?.print === true,
    roles: config.roles?.[pack]?.prompt ?? "",
    "notes.finding": notes.finding ?? "",
    "notes.offering": notes.offering ?? "",
    note: config.note ?? "",
    kioskStation: config.kioskStation,
    payment: paymentFor(config, pack),
    alsoSells: config.alsoSells ?? "none",
    // Our team only: "" is the standard voice, or the shop's when the counter has none of its own.
    ...(ctx.actor.role === "platform_admin" ? { "persona.voice.sarvam": config.persona?.voice?.sarvam ?? "", "persona.voice.deepgram": config.persona?.voice?.deepgram ?? "", "persona.voice.gemini": config.persona?.voice?.gemini ?? "" } : {}),
  };
  const sets = preset ? presetSets(preset) : {};
  const sources = Object.fromEntries(Object.keys(saved).map((k): [string, Source] => [k, has(mine, k) ? "here" : has(shop.settings, k) ? "shop" : k in sets ? "preset" : "standard"]));
  const stations = pack === "chennai-metro" ? loadMetro().fare_order.map((s) => ({ id: s, name: loadMetro().stations[s]?.name ?? s })) : [];
  const versions = versionViews((await readOrNull(() => history({ shopId: shop.id, kioskId: kiosk.id }, 11), "read versions")) ?? []).slice(0, 10);
  return (
    <>
      {ctx.actor.role === "platform_admin" && ctx.shop !== shop.id && <OpenShop shop={shop.id} />}
      <p className="mb-3 text-[15px]">
        {ctx.actor.role === "platform_admin" && <><Link href="/admin/shops" className="font-semibold underline">Shops</Link><span className="text-muted-foreground"> › </span></>}
        <Link href={`/admin/shops/${encodeURIComponent(shop.id)}`} className="font-semibold underline">{shop.name}</Link>
        <span className="text-muted-foreground"> › {kiosk.name}</span>
      </p>
      <PageHeader scope="shop" scopeDetail="This counter only" title={kiosk.name} subtitle={`${manifest.name}. Save a draft, preview it, then publish it for this counter's next customer.`} />
      {ctx.actor.role === "platform_admin" && (
        <>
          <p className="mb-3 text-[15px]"><Link href={`/admin/shops/${encodeURIComponent(shop.id)}/counters/${encodeURIComponent(kiosk.id)}/live`} className="font-semibold underline">Live settings: every value and where it comes from</Link></p>
          <Findings findings={await checkShop({ ...shop, settings: shop.draft ?? shop.settings }, [{ ...kiosk, settings: mine }])} />
        </>
      )}
      <CounterForm
        key={JSON.stringify([saved, sources, !!kiosk.draft])}
        id={kiosk.id}
        pack={pack}
        others={listVerticals().filter((v) => v !== pack).map((v) => ({ id: v, name: readManifest(v).name }))}
        presets={presetsFor(pack).map((p) => ({ id: p.id, name: p.name, summary: p.summary, manner: p.manner, sets: presetSets(p) }))}
        canHoldSeveral={canHoldSeveral}
        technical={ctx.actor.role === "platform_admin"}
        standardManner={manifest.prompt}
        standard={standard}
        saved={saved}
        sources={sources}
        stations={stations}
        services={integrations()}
        draft={!!kiosk.draft}
      />
      <Card title="Published versions" className="mt-5">
        <History versions={versions} url={`/api/admin/kiosks/${encodeURIComponent(kiosk.id)}`} method="PATCH" />
      </Card>
    </>
  );
}
