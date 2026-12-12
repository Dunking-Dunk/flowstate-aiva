import { describeChanges } from "@/core/changeWords";
import { checkShop } from "@/core/doctor";
import { exampleStatus } from "@/core/exampleRun";
import { shopPacks } from "@/core/shopCatalog";
import { history } from "@/core/publish";
import { getShop, listKiosks, type ShopRow } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";
import DraftBar from "./DraftBar";
import Findings from "./Findings";
import History from "./History";
import { Card } from "./ui";
import { versionViews } from "./versions";

/** What a page shows and edits: the draft when there is one, else what is published. */
export const working = (shop: ShopRow): ShopRow => (shop.draft ? { ...shop, settings: shop.draft } : shop);

/** Above each of the four pages: the draft waiting (if any) and the settings check of what the page shows. */
export async function ShopChanges({ shop }: { shop: ShopRow }) {
  const pool = getPool();
  const kiosks = (pool ? await readOrNull(() => listKiosks(pool, shop.id), "list counters") : null) ?? [];
  const findings = await checkShop(working(shop), kiosks);
  // Only a draft is held against the examples; a shop whose settings cannot be composed is already told so by the check.
  const examples = shop.draft ? ((await readOrNull(async () => exampleStatus(shop, kiosks, await shopPacks(shop.id)), "read examples")) ?? undefined) : undefined;
  return (
    <>
      {shop.draft && <DraftBar changes={describeChanges(shop.settings, shop.draft)} counters={kiosks.map((k) => ({ id: k.id, name: k.name }))} examples={examples} />}
      <Findings findings={findings} />
    </>
  );
}

/** On a shop's Overview: what the check finds in what customers get now, and whether a draft is waiting. */
export async function ShopHealth({ shopId }: { shopId: string }) {
  const pool = getPool();
  const shop = pool ? await readOrNull(() => getShop(pool, shopId), "read shop") : null;
  if (!pool || !shop) return null;
  const kiosks = (await readOrNull(() => listKiosks(pool, shop.id), "list counters")) ?? [];
  const findings = await checkShop(shop, kiosks);
  return (
    <>
      {shop.draft && <p className="mb-3 text-sm text-amber-700 dark:text-amber-400">A settings draft is waiting to be published. See the Agent, Tools, Persona, Data or Examples page.</p>}
      <Findings findings={findings} />
    </>
  );
}

/** Below each of the four pages: this shop's published versions, any of which can be put back. */
export async function ShopHistory({ shop }: { shop: ShopRow }) {
  const versions = versionViews((await readOrNull(() => history({ shopId: shop.id }, 11), "read versions")) ?? []).slice(0, 10);
  return (
    <Card title="Published versions" className="mt-5">
      <History versions={versions} url="/api/admin/shop-versions" method="POST" />
    </Card>
  );
}
