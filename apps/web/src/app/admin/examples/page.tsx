import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { examplesOf, stampFor } from "@/core/exampleRun";
import { readManifest } from "@/core/packManifest";
import { shopPacks } from "@/core/shopCatalog";
import { composeConfig } from "@/core/shops";
import ExamplesConsole from "@/modules/admin/ExamplesConsole";
import { ShopChanges, working } from "@/modules/admin/ShopChanges";
import { Empty, HowItWorks, PageHeader } from "@/modules/admin/ui";
import { getShop, listKiosks } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** What customers of this shop say, and what must be true of the answer. Run on the draft before publishing. Our team's page. */
export default async function ExamplesPage() {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Open a shop first: the demo shop uses the platform settings.</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  let data;
  try {
    const packs = await shopPacks(shop.id);
    const kiosks = await listKiosks(pool, shop.id);
    const kept = await examplesOf(shop, packs);
    data = {
      ...kept,
      stale: kept.examples.filter((e) => kept.results[e.id] && kept.results[e.id].stamp !== stampFor(shop, kiosks, e)).map((e) => e.id),
      kinds: packs.map((id) => ({ id, name: readManifest(id).name })),
      langs: composeConfig(currentConfig().config, working(shop)).languages,
    };
  } catch (err) {
    return <Empty>The examples could not be read: {(err as Error).message}</Empty>;
  }
  return (
    <>
      <PageHeader scope="shop" title="Examples" subtitle={`${shop.name}. What customers say, and what must be true of the answer. Run them before you publish a change.`} />
      <ShopChanges shop={shop} />
      <HowItWorks>
        Each line is typed to the assistant as a customer would type it at the counter, on the draft if there is one. Nothing is recorded, no money moves and no
        message is sent. What is checked is what is shown, what is added to the order and which words are in the answer. It does not try the spoken voice&apos;s
        own wording or the shop&apos;s own tools: use &ldquo;Try it&rdquo; for those.
      </HowItWorks>
      <ExamplesConsole initial={data.examples} own={data.own} results={data.results} stale={data.stale} kinds={data.kinds} langs={data.langs} />
    </>
  );
}
