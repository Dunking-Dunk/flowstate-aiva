import { currentConfig } from "@/core/configStore";
import { adminContext } from "@/core/adminPage";
import { readManifest } from "@/core/packManifest";
import { shopPacks } from "@/core/shopCatalog";
import { composeConfig } from "@/core/shops";
import ShopSettingsForm from "@/modules/admin/ShopSettingsForm";
import { Empty, PageHeader } from "@/modules/admin/ui";
import { getShop } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

export default async function ShopSettingsPage() {
  const ctx = await adminContext("shop.settings");
  if (!ctx) return <Empty>You are not allowed to change shop settings.</Empty>;
  const pool = getPool();
  if (!pool || ctx.shop === "demo") return <Empty>The demo shop uses the platform settings. {ctx.actor.role === "platform_admin" ? "Open a shop to change its own." : ""}</Empty>;
  const shop = await readOrNull(() => getShop(pool, ctx.shop), "read shop");
  if (!shop) return <Empty>That shop could not be read.</Empty>;
  const packs = await shopPacks(ctx.shop);
  let effective;
  try {
    effective = composeConfig(currentConfig().config, shop);
  } catch (err) {
    return <Empty>This shop's settings do not make a valid configuration: {(err as Error).message}</Empty>;
  }
  const kinds = packs.map((id) => {
    const m = readManifest(id);
    return { id, name: m.name, prompt: m.prompt };
  });
  return (
    <>
      <PageHeader scope="shop" title="Shop settings" subtitle={`${shop.name}. Each setting is checked against what is safe before it is saved, and reaches the next customer.`} />
      <ShopSettingsForm
        shop={{ id: shop.id, name: shop.name, languages: shop.languages }}
        effective={{
          languages: effective.languages,
          handsFree: effective.handsFree,
          camera: effective.camera,
          saveConversations: effective.saveConversations,
          roles: shop.settings.roles as never,
          thresholds: effective.thresholds,
        }}
        kinds={kinds}
        technical={ctx.actor.role === "platform_admin"}
        defaults={{ repromptMs: effective.thresholds.repromptMs, resetMs: effective.thresholds.resetMs }}
      />
    </>
  );
}
