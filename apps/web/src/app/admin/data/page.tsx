import { adminContext } from "@/core/adminPage";
import { currentConfig } from "@/core/configStore";
import { DataSettingsSchema } from "@/core/dataPolicy";
import { allowedHostsFrom } from "@/core/safeFetch";
import { composeConfig } from "@/core/shops";
import { emailConfig, whatsappConfig } from "@/modules/notify/providers";
import DataConsole from "@/modules/admin/DataConsole";
import { ShopChanges, ShopHistory, working } from "@/modules/admin/ShopChanges";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** What the shop keeps of its conversations, for how long, what the customer is told, and where finished orders are sent. Our team's page; a shop manager only has the Save switch. */
export default async function DataPage() {
  const ctx = await adminContext("shop.agent");
  if (!ctx) return <Empty>This page is for the platform team.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>Open a shop first: the demo shop uses the platform settings.</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  let effective;
  try {
    effective = composeConfig(currentConfig().config, working(shop));
  } catch (err) {
    return <Empty>This shop&apos;s settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const data = DataSettingsSchema.safeParse(effective.data ?? {});
  const secret = data.success ? data.data.webhook?.secret : undefined;
  return (
    <>
      <PageHeader scope="shop" title="Data" subtitle={`${shop.name}. What is kept of conversations, for how long, what customers are told, and where finished orders go.`} />
      <ShopChanges shop={shop} />
      <DataConsole
        key={JSON.stringify(working(shop).settings)}
        drafting={!!shop.draft}
        shop={{ id: shop.id, name: shop.name }}
        initial={data.success ? data.data : {}}
        managerSaves={effective.saveConversations}
        allowedHosts={allowedHostsFrom()}
        secretSet={!!(secret && process.env[secret])}
        ready={{ whatsapp: !!whatsappConfig(), email: !!emailConfig() }}
      />
      <ShopHistory shop={shop} />
    </>
  );
}
