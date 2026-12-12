import { adminContext } from "@/core/adminPage";
import { BrandSchema } from "@/core/brand";
import { currentConfig } from "@/core/configStore";
import { readManifest } from "@/core/packManifest";
import { PersonaSchema, type Face } from "@/core/persona";
import { shopPacks } from "@/core/shopCatalog";
import { composeConfig, composeForPack } from "@/core/shops";
import PersonaConsole from "@/modules/admin/PersonaConsole";
import { ShopChanges, ShopHistory, working } from "@/modules/admin/ShopChanges";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** Who the assistant is for this shop: name, manner, voice, pace and face. Our team's page; a shop manager never sees it. */
export default async function PersonaPage() {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Open a shop first: the demo shop uses the platform settings.</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  const packs = await shopPacks(ctx.shop);
  let effective, starts;
  try {
    effective = composeConfig(currentConfig().config, working(shop));
    // What each type of counter the shop runs would sound like with nothing chosen for the shop.
    starts = packs.map((id) => ({ name: readManifest(id).name, warmth: composeForPack(currentConfig().config, { ...shop, settings: {} }, id).persona?.warmth ?? "" }));
  } catch (err) {
    return <Empty>This shop&apos;s settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const parsed = PersonaSchema.safeParse(effective.persona ?? {});
  const brand = BrandSchema.safeParse(effective.brand ?? {});
  const face: Face = effective.modules["avatar.video"]?.enabled === true ? "photoreal" : effective.modules["avatar.character"]?.enabled === false ? "drawn" : "character";
  return (
    <>
      <PageHeader scope="shop" title="Persona" subtitle={`${shop.name}. Who the assistant is: its name, how it sounds and how it looks, and the shop's colour and logo. Reaches the next customer.`} />
      <ShopChanges shop={shop} />
      <PersonaConsole
        key={JSON.stringify(working(shop).settings)}
        drafting={!!shop.draft}
        shop={{ id: shop.id, name: shop.name }} initial={parsed.success ? parsed.data : {}} face={face} brand={brand.success ? brand.data : {}} starts={starts} warmthChosen={(working(shop).settings.persona as { warmth?: string } | undefined)?.warmth !== undefined} />
      <ShopHistory shop={shop} />
    </>
  );
}
