import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { ToolsSettingsSchema } from "@/core/customTools";
import { effectiveRole } from "@/core/packManifest";
import { allowedHostsFrom } from "@/core/safeFetch";
import { shopPacks } from "@/core/shopCatalog";
import { composeForPack } from "@/core/shops";
import ToolsConsole from "@/modules/admin/ToolsConsole";
import { ShopChanges, ShopHistory, working } from "@/modules/admin/ShopChanges";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** The shop's own tools: web services the assistant may ask while it talks. Our team's page: a shop manager never sees it (docs/AGENT-CONFIG-PLAN.md 2.1). */
export default async function ToolsPage() {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Open a shop first: the demo shop uses the platform settings.</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  const parsed = ToolsSettingsSchema.safeParse(working(shop).settings.tools ?? {});
  const names = new Set((parsed.success ? (parsed.data.list ?? []) : []).flatMap((t) => t.headers.map((h) => h.secret)));
  let kinds: { id: string; name: string; tools: string[] }[] = [];
  try {
    kinds = (await shopPacks(ctx.shop)).map((id) => {
      const role = effectiveRole(id, composeForPack(currentConfig().config, working(shop), id));
      return { id, name: role.name, tools: role.tools };
    });
  } catch (err) {
    return <Empty>This shop&apos;s settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  return (
    <>
      <PageHeader scope="shop" title="Tools" subtitle={`${shop.name}. Web services the assistant may ask while it talks, such as stock or a booking. It only ever says the fields you choose from the answer.`} />
      <ShopChanges shop={shop} />
      <ToolsConsole
        key={JSON.stringify(working(shop).settings)}
        drafting={!!shop.draft}
        shop={{ id: shop.id, name: shop.name }}
        initial={parsed.success ? parsed.data : {}}
        kinds={kinds}
        allowedHosts={allowedHostsFrom()}
        secrets={Object.fromEntries([...names].map((n) => [n, !!process.env[n]]))}
      />
      <ShopHistory shop={shop} />
    </>
  );
}
