import { ConfigError } from "./config";
import { readShopCatalog } from "./shopCatalog";
import { forgetShop, shippedCatalog } from "./shops";
import { templateVersionOf } from "./packManifest";
import { CatalogFileSchema, type CatalogFile } from "@/modules/catalog/schema";
import { getShop, insertAudit, lastTouch, setTemplateVersion, sameItem, syncCatalog } from "@/modules/postgres/data.mjs";
import { forgetCatalog } from "@/modules/postgres/catalog";
import { getPool } from "@/modules/postgres/pool";
import { z } from "zod";

/**
 * Offering a shop the newer version of its template (docs/PLATFORM-PLAN.md, workstream F). A shop starts as a copy of its vertical's catalog, and then the shop
 * changes it. An update must bring the template's news without undoing the shop's work, so each item is settled by who touched it last:
 *
 *   in the template, not in the shop      added, unless the shop deleted it on purpose (then it stays gone)
 *   in both, the same                     nothing
 *   in both, different, the template last it is the template's older copy: updated
 *   in both, different, the shop last     the shop's own change: kept
 *   in the shop only                      the shop's own item: kept (the template never removes anything)
 *
 * "Last touched" is read from the catalog history, where the template's own writes are marked "template" and "template-update". Server-side only.
 */
export type CatalogItem = CatalogFile["items"][number];
export interface TemplatePlan {
  vertical: string;
  /** The version the shop has caught up with, and the one the template is at. */
  have: number;
  latest: number;
  add: CatalogItem[];
  update: { before: CatalogItem; after: CatalogItem }[];
  /** Items that differ from the template that the shop changed itself. They are left alone. */
  kept: { id: string; reason: "changed_by_shop" | "deleted_by_shop" }[];
  /** True when applying changes anything. */
  changes: boolean;
}

export type Touch = { change: string; by: string };
const OWN_WRITES = new Set(["template", "template-update"]);

/** Pure: what an update would do, given the template, the shop's catalog and who touched each item last. */
export function planFromCatalogs(shipped: CatalogItem[], current: CatalogItem[], touches: Map<string, Touch>): Pick<TemplatePlan, "add" | "update" | "kept"> {
  const mine = new Map(current.map((i) => [i.id, i]));
  const add: CatalogItem[] = [];
  const update: TemplatePlan["update"] = [];
  const kept: TemplatePlan["kept"] = [];
  for (const item of shipped) {
    const have = mine.get(item.id);
    const touch = touches.get(item.id);
    if (!have) {
      if (touch?.change === "deleted" && !OWN_WRITES.has(touch.by)) kept.push({ id: item.id, reason: "deleted_by_shop" });
      else add.push(item);
      continue;
    }
    if (sameItem(have, item)) continue;
    if (!touch || OWN_WRITES.has(touch.by)) update.push({ before: have, after: item });
    else kept.push({ id: item.id, reason: "changed_by_shop" });
  }
  return { add, update, kept };
}

const need = () => {
  const pool = getPool();
  if (!pool) throw new ConfigError("Shops need the database: set DATABASE_URL.");
  return pool;
};

/** What updating a shop to the template's current version would do. Writes nothing. */
export async function planTemplateUpdate(shopId: string): Promise<TemplatePlan> {
  const pool = need();
  const shop = await getShop(pool, shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);
  const { file } = await readShopCatalog(shopId, shop.vertical);
  const touches = await lastTouch(pool, shopId, shop.vertical);
  const plan = planFromCatalogs(shippedCatalog(shop.vertical).items, file.items, touches);
  return { vertical: shop.vertical, have: shop.templateVersion, latest: templateVersionOf(shop.vertical), ...plan, changes: plan.add.length + plan.update.length > 0 };
}

/** Whether a shop has a newer template to be offered, without reading its catalog. */
export async function templateOffer(shopId: string): Promise<{ have: number; latest: number; available: boolean }> {
  const shop = await getShop(need(), shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);
  const latest = templateVersionOf(shop.vertical);
  return { have: shop.templateVersion, latest, available: latest > shop.templateVersion };
}

/** Applies the update the plan shows, as `by`, and records that the shop has caught up. Items the shop changed stay as they are. */
export async function applyTemplateUpdate(shopId: string, by: string): Promise<TemplatePlan> {
  const pool = need();
  const plan = await planTemplateUpdate(shopId);
  if (plan.changes) {
    const { file } = await readShopCatalog(shopId, plan.vertical);
    const replace = new Map(plan.update.map((u) => [u.before.id, u.after]));
    const merged = { ...file, items: [...file.items.map((i) => replace.get(i.id) ?? i), ...plan.add] };
    const parsed = CatalogFileSchema.safeParse(merged);
    if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
    await syncCatalog(pool, parsed.data, { by: "template-update", shop: shopId });
    forgetCatalog(plan.vertical, shopId);
  }
  await setTemplateVersion(pool, shopId, plan.latest);
  forgetShop(shopId);
  await insertAudit(pool, "pack", "template.updated", plan.vertical, { from: plan.have, to: plan.latest, added: plan.add.length, updated: plan.update.length, kept: plan.kept.length }, Date.now(), { shop: shopId, actor: by });
  return plan;
}
