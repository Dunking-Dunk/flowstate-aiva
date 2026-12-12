import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { phraseDefaults } from "@/core/agentDefaults";
import { effectiveRole, readManifest } from "@/core/packManifest";
import { shopPacks } from "@/core/shopCatalog";
import { composeConfig, composeForPack } from "@/core/shops";
import AgentConsole from "@/modules/admin/AgentConsole";
import { ShopChanges, ShopHistory, working } from "@/modules/admin/ShopChanges";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** How the shop's assistant is worded: five short sections and the lines the counter says on its own. Our team's page; a shop manager never sees it. */
export default async function AgentPage() {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Open a shop first: the demo shop uses the platform settings.</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  const packs = await shopPacks(ctx.shop);
  let effective;
  try {
    effective = composeConfig(currentConfig().config, working(shop));
  } catch (err) {
    return <Empty>This shop's settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  // The standard manner of each kind of counter the shop runs, without the shop's own sections: the preview lays them over it.
  const kinds = packs.map((id) => ({ id, name: readManifest(id).name, standard: effectiveRole(id, { ...composeForPack(currentConfig().config, working(shop), id), agent: undefined }).prompt }));
  return (
    <>
      <PageHeader scope="shop" title="Agent" subtitle={`${shop.name}. How the assistant talks and what the counter says on its own. Wording only: prices, stock and every safety rule stay in code and cannot be changed here.`} />
      <ShopChanges shop={shop} />
      <AgentConsole
        key={JSON.stringify(working(shop).settings)}
        drafting={!!shop.draft}
        shop={{ id: shop.id, name: shop.name }} initial={effective.agent ?? {}} kinds={kinds} defaults={phraseDefaults(packs)} />
      <ShopHistory shop={shop} />
    </>
  );
}
