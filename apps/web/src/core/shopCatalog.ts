import { z } from "zod";
import { planImport, type ImportMode, type ImportPlan, type Item } from "@/modules/catalog/csv";
import { ConfigError } from "./config";
import { isVertical } from "./verticals";
import { deleteCatalogItem, readCatalog, resetCatalog, saveCatalogItem, upsellItems } from "./packData";
import { DEFAULT_SHOP, ensureShopCatalog, shippedCatalog } from "./shops";
import { CatalogFileSchema, CatalogItemSchema, type CatalogFile } from "@/modules/catalog/schema";
import { canonical, catalogHistory, getShop, insertAudit, listKiosks, loadCatalogFile, syncCatalog, type HistoryRow } from "@/modules/postgres/data.mjs";
import { forgetCatalog } from "@/modules/postgres/catalog";
import { getPool } from "@/modules/postgres/pool";

/**
 * A shop's catalog, edited from the admin. The demo shop keeps its files (packData.ts); every other shop has its own copy in the database, seeded from its
 * vertical's template once. Every save checks the whole file with the rules the kiosk loads it with, writes the change to the history with who made it, and
 * makes the next customer see it. Server-side only.
 */
const need = () => {
  const pool = getPool();
  if (!pool) throw new ConfigError("A shop's catalog needs the database: set DATABASE_URL.");
  return pool;
};

/** The packs a shop runs: its vertical, and the pack of each of its kiosks. The only packs its admin may open. */
export async function shopPacks(shopId: string): Promise<string[]> {
  if (shopId === DEFAULT_SHOP) return [];
  const pool = need();
  const shop = await getShop(pool, shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);
  const kiosks = await listKiosks(pool, shopId);
  const second = [shop.settings, ...kiosks.map((k) => k.settings)].map((s) => s.alsoSells).filter((p): p is string => isVertical(p));
  return [...new Set([shop.vertical, ...kiosks.map((k) => k.pack), ...second])];
}

async function checkPack(shopId: string, pack: string): Promise<void> {
  if (shopId === DEFAULT_SHOP) return; // the demo shop's packs are checked by isPack in the route
  const own = await shopPacks(shopId);
  if (!own.includes(pack)) throw new ConfigError(`This shop does not run "${pack}". It runs: ${own.join(", ")}.`);
}

export async function readShopCatalog(shopId: string, pack: string): Promise<{ file: CatalogFile; edited: boolean }> {
  await checkPack(shopId, pack);
  if (shopId === DEFAULT_SHOP) return readCatalog(pack);
  const pool = need();
  await ensureShopCatalog(shopId, pack);
  const file = await loadCatalogFile(pool, pack, shopId);
  if (!file) throw new ConfigError(`The catalog of "${pack}" is empty.`);
  const parsed = CatalogFileSchema.safeParse(file);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  return { file: parsed.data, edited: canonical(parsed.data.items) !== canonical(shippedCatalog(pack).items) };
}

async function write(shopId: string, file: CatalogFile, by: string, what: string, detail: string): Promise<CatalogFile> {
  const parsed = CatalogFileSchema.safeParse(file);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  const pool = need();
  await syncCatalog(pool, parsed.data, { by, shop: shopId });
  await insertAudit(pool, "pack", what, parsed.data.pack, { detail }, Date.now(), { shop: shopId, actor: by });
  forgetCatalog(parsed.data.pack, shopId); // the next customer sees it
  return parsed.data;
}

/** Add an item, or change the one with the same id. */
export async function saveShopItem(shopId: string, pack: string, input: unknown, by: string): Promise<CatalogFile> {
  await checkPack(shopId, pack);
  if (shopId === DEFAULT_SHOP) return saveCatalogItem(pack, input, by);
  const item = CatalogItemSchema.safeParse(input);
  if (!item.success) throw new ConfigError(z.prettifyError(item.error));
  const { file } = await readShopCatalog(shopId, pack);
  const exists = file.items.some((i) => i.id === item.data.id);
  const items = exists ? file.items.map((i) => (i.id === item.data.id ? item.data : i)) : [...file.items, item.data];
  return write(shopId, { ...file, items }, by, exists ? "item.changed" : "item.added", item.data.id);
}

export async function deleteShopItem(shopId: string, pack: string, id: string, by: string): Promise<CatalogFile> {
  await checkPack(shopId, pack);
  if (shopId === DEFAULT_SHOP) return deleteCatalogItem(pack, id, by);
  const { file } = await readShopCatalog(shopId, pack);
  if (!file.items.some((i) => i.id === id)) throw new ConfigError(`There is no item "${id}".`);
  if (upsellItems(pack).has(id)) throw new ConfigError(`"${id}" is used by this pack's add-on offer. Mark it out of stock instead of deleting it.`);
  return write(shopId, { ...file, items: file.items.filter((i) => i.id !== id) }, by, "item.deleted", id);
}

/**
 * Brings a list of items (from a spreadsheet, or a draft read from a menu photo) into a pack's catalog. Without `confirm` it only says what would change; with it,
 * and when the plan has no problems, it saves the result as one change in the history ("catalog.imported").
 */
export async function importShopItems(shopId: string, pack: string, incoming: Item[], mode: ImportMode, by: string, confirm: boolean): Promise<{ plan: ImportPlan; saved: boolean }> {
  await checkPack(shopId, pack);
  const { file } = await readShopCatalog(shopId, pack);
  const plan = planImport(file, incoming, mode, upsellItems(pack));
  const nothing = plan.added.length + plan.changed.length + plan.removed.length === 0;
  if (!confirm || nothing) return { plan, saved: false };
  if (plan.problems.length) throw new ConfigError(plan.problems.join("; "));
  if (shopId === DEFAULT_SHOP) {
    // The demo shop keeps its files, which are changed an item at a time: combos last when adding and first when removing, so each step is a valid catalog.
    const isCombo = (i: Item) => i.attrs.includes !== undefined;
    for (const r of plan.removed.filter(isCombo)) deleteCatalogItem(pack, r.id, by);
    for (const r of plan.removed.filter((i) => !isCombo(i))) deleteCatalogItem(pack, r.id, by);
    const todo = [...plan.added, ...plan.changed.map((c) => c.after)];
    for (const i of todo.filter((i) => !isCombo(i))) saveCatalogItem(pack, i, by);
    for (const i of todo.filter(isCombo)) saveCatalogItem(pack, i, by);
  } else {
    await write(shopId, { ...file, items: plan.result }, by, "catalog.imported", `+${plan.added.length} ~${plan.changed.length} -${plan.removed.length}`);
  }
  return { plan, saved: true };
}

/** Back to the template's catalog. */
export async function resetShopCatalog(shopId: string, pack: string, by: string): Promise<CatalogFile> {
  await checkPack(shopId, pack);
  if (shopId === DEFAULT_SHOP) return resetCatalog(pack, by);
  return write(shopId, shippedCatalog(pack), by, "catalog.reset", "");
}

export async function shopCatalogHistory(shopId: string, pack: string): Promise<HistoryRow[]> {
  await checkPack(shopId, pack);
  return catalogHistory(need(), shopId, pack, 100);
}

/** Undoes one change from the history: puts the item back as it was before (or removes one that was added). Each undo is itself a change in the history. */
export async function rollbackShopItem(shopId: string, pack: string, historyId: number, by: string): Promise<CatalogFile> {
  await checkPack(shopId, pack);
  const row = (await catalogHistory(need(), shopId, pack, 500)).find((h) => h.id === historyId);
  if (!row) throw new ConfigError("That change is not in this shop's history.");
  if (row.change === "added") return deleteShopItem(shopId, pack, row.itemId, by);
  if (!row.before) throw new ConfigError("There is nothing to go back to.");
  return saveShopItem(shopId, pack, row.before, by);
}
