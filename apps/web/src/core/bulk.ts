import crypto from "node:crypto";
import { z } from "zod";
import { ConfigError, deepMerge, loadConfig } from "./config";
import { createRegistry } from "./builtins";
import { deleteShopItem, readShopCatalog, saveShopItem, shopPacks } from "./shopCatalog";
import { composeConfig, replaceSettings, saveSettings } from "./shops";
import { settingsSchemaFor } from "./shopSettings";
import { CatalogFileSchema, CatalogItemSchema, type CatalogFile } from "@/modules/catalog/schema";
import { canonical, getBulk, getShop, insertAudit, listBulk, listShops, markRolledBack, recordBulk, sameItem, type BulkBatch, type ShopRow } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

/**
 * One change to several shops (docs/PLATFORM-PLAN.md, workstream F). Three rules keep it safe to use on shops that are open for customers:
 *
 *   - It is previewed first: `planBulk` says, shop by shop, what would change and which shops would refuse and why. It writes nothing.
 *   - Each shop is its own change. One shop that refuses (it does not run that pack, the result would not be valid) does not stop the others, and the answer says so.
 *   - It can be put back one shop at a time (`rollbackBulk`), and only while that shop still holds what the change left, so putting it back never undoes a later edit.
 *
 * The demo shop is the platform's own install and is never part of a bulk change. Server-side only.
 */
export class Conflict extends ConfigError {
  constructor(message: string) {
    super(message);
    this.name = "Conflict";
  }
}

export const SelectorSchema = z
  .strictObject({
    shops: z.array(z.string().min(1)).min(1).max(200).optional(),
    vertical: z.string().min(1).optional(),
    tag: z.string().min(1).optional(),
  })
  .refine((s) => s.shops || s.vertical || s.tag, "Choose which shops: name them, pick a kind of shop, or pick a tag.");
export type Selector = z.infer<typeof SelectorSchema>;

const Pack = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const ChangeSchema = z.discriminatedUnion("type", [
  /** Set these settings on each shop (the keys a platform admin may set; merged over what the shop has). */
  z.strictObject({ type: z.literal("settings"), patch: z.record(z.string(), z.unknown()) }),
  /** Add this item to the pack's catalog, or replace the one with the same id. */
  z.strictObject({ type: z.literal("item"), pack: Pack, item: z.unknown() }),
  /** Mark one item sold out, or back in stock. */
  z.strictObject({ type: z.literal("stock"), pack: Pack, id: z.string().min(1), inStock: z.boolean() }),
  /** Set one item's price. */
  z.strictObject({ type: z.literal("price"), pack: Pack, id: z.string().min(1), price: z.number().int().positive() }),
]);
export type Change = z.infer<typeof ChangeSchema>;

export type RowStatus = "will_apply" | "applied" | "unchanged" | "refused" | "rolled_back";
export interface BulkRow {
  shopId: string;
  name: string;
  status: RowStatus;
  message: string;
  before: unknown;
  after: unknown;
}

const need = () => {
  const pool = getPool();
  if (!pool) throw new ConfigError("Changes to several shops need the database: set DATABASE_URL.");
  return pool;
};

const problems = (error: z.ZodError) => z.prettifyError(error);

/** The shops a selector reaches (all must be criteria-matching), and the names it asked for that do not exist. */
async function select(selector: Selector): Promise<{ shops: ShopRow[]; missing: string[] }> {
  const all = (await listShops(need())).filter((s) => s.id !== "demo");
  const byId = new Map(all.map((s) => [s.id, s]));
  const missing = (selector.shops ?? []).filter((id) => !byId.has(id));
  const shops = all.filter((s) => (!selector.shops || selector.shops.includes(s.id)) && (!selector.vertical || s.vertical === selector.vertical) && (!selector.tag || s.tags.includes(selector.tag)));
  return { shops, missing };
}

type Planned = { row: BulkRow; apply?: (who: string) => Promise<void>; /** Named in the selector but not a shop: answered, never recorded (a record needs a shop). */ unknown?: boolean };

/** What the change would do to one shop, and how to do it. */
async function planOne(shop: ShopRow, change: Change): Promise<Planned> {
  const row = (status: RowStatus, message: string, before: unknown = null, after: unknown = null): BulkRow => ({ shopId: shop.id, name: shop.name, status, message, before, after });
  if (shop.status !== "active") return { row: row("refused", "This shop is suspended.") };

  if (change.type === "settings") {
    const next = deepMerge(shop.settings, change.patch) as Record<string, unknown>;
    if (canonical(next) === canonical(shop.settings)) return { row: row("unchanged", "Already set that way.", shop.settings, next) };
    try {
      composeConfig(loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c)), { ...shop, settings: next });
    } catch (err) {
      return { row: row("refused", (err as Error).message) };
    }
    return { row: row("will_apply", "Settings change.", shop.settings, next), apply: async (who) => void (await saveSettings({ shopId: shop.id }, change.patch, "platform_admin", who)) };
  }

  if (!(await shopPacks(shop.id)).includes(change.pack)) return { row: row("refused", `This shop does not run "${change.pack}".`) };
  const { file } = await readShopCatalog(shop.id, change.pack);
  const current = (id: string) => file.items.find((i) => i.id === id) ?? null;
  let before: CatalogFile["items"][number] | null;
  let after: CatalogFile["items"][number];
  if (change.type === "item") {
    const parsed = CatalogItemSchema.safeParse(change.item);
    if (!parsed.success) throw new ConfigError(problems(parsed.error)); // the same for every shop: refuse the whole change
    after = parsed.data;
    before = current(after.id);
  } else {
    before = current(change.id);
    if (!before) return { row: row("refused", `There is no item "${change.id}" here.`) };
    after = change.type === "stock" ? { ...before, attrs: { ...before.attrs, stock: change.inStock } } : { ...before, price: change.price };
  }
  if (before && sameItem(before, after)) return { row: row("unchanged", "Already like that.", { pack: change.pack, item: before }, { pack: change.pack, item: after }) };
  const items = before ? file.items.map((i) => (i.id === after.id ? after : i)) : [...file.items, after];
  const valid = CatalogFileSchema.safeParse({ ...file, items });
  if (!valid.success) return { row: row("refused", problems(valid.error)) };
  return {
    row: row("will_apply", before ? "Item changes." : "Item is added.", { pack: change.pack, item: before }, { pack: change.pack, item: after }),
    apply: async (who) => void (await saveShopItem(shop.id, change.pack, after, who)),
  };
}

async function planAll(selector: Selector, change: Change) {
  const { shops, missing } = await select(selector);
  const planned: Planned[] = [];
  for (const id of missing) planned.push({ unknown: true, row: { shopId: id, name: id, status: "refused", message: "There is no such shop.", before: null, after: null } });
  for (const shop of shops) {
    try {
      planned.push(await planOne(shop, change));
    } catch (err) {
      if (err instanceof ConfigError && change.type === "item") throw err; // the item itself is wrong, whichever shop it goes to
      planned.push({ row: { shopId: shop.id, name: shop.name, status: "refused", message: (err as Error).message, before: null, after: null } });
    }
  }
  return planned;
}

const parse = (selector: unknown, change: unknown) => {
  const s = SelectorSchema.safeParse(selector);
  if (!s.success) throw new ConfigError(problems(s.error));
  const c = ChangeSchema.safeParse(change);
  if (!c.success) throw new ConfigError(problems(c.error));
  if (c.data.type === "settings") {
    const checked = settingsSchemaFor("platform_admin").safeParse(c.data.patch);
    if (!checked.success) throw new ConfigError(problems(checked.error));
  }
  return { selector: s.data, change: c.data };
};

/** What the change would do to each shop it reaches. Writes nothing. */
export async function planBulk(selectorIn: unknown, changeIn: unknown): Promise<BulkRow[]> {
  const { selector, change } = parse(selectorIn, changeIn);
  return (await planAll(selector, change)).map((p) => p.row);
}

/** Does the change, shop by shop, and records the batch. One shop's refusal does not stop the rest. Returns the batch id and what happened to each shop. */
export async function applyBulk(selectorIn: unknown, changeIn: unknown, who: string): Promise<{ batchId: string; rows: BulkRow[] }> {
  const { selector, change } = parse(selectorIn, changeIn);
  const pool = need();
  const batchId = crypto.randomUUID();
  const rows: BulkRow[] = [];
  const unknown = new Set<string>();
  for (const p of await planAll(selector, change)) {
    if (p.unknown) unknown.add(p.row.shopId);
    if (p.row.status !== "will_apply" || !p.apply) {
      rows.push(p.row);
      continue;
    }
    try {
      await p.apply(who);
      rows.push({ ...p.row, status: "applied", message: "Done." });
    } catch (err) {
      rows.push({ ...p.row, status: "refused", message: (err as Error).message });
    }
  }
  const recorded = rows.filter((r) => !unknown.has(r.shopId));
  if (recorded.length) {
    await recordBulk(pool, { id: batchId, actor: who, selector, change, results: recorded.map((r) => ({ shopId: r.shopId, status: r.status as "applied" | "unchanged" | "refused", message: r.message, before: r.before, after: r.after })) }).catch((err) => {
      // The shops are already changed; the record of it failing must be seen, not hidden.
      throw new Error(`The change was made but could not be recorded: ${(err as Error).message}`);
    });
    for (const r of recorded) if (r.status === "applied") await insertAudit(pool, "config", "bulk.applied", null, { batch: batchId, change: change.type }, Date.now(), { shop: r.shopId, actor: who });
  }
  return { batchId, rows };
}

export const bulkHistory = (limit = 20): Promise<BulkBatch[]> => listBulk(need(), limit);

/**
 * Puts one shop of a batch back as it was before. Refused (Conflict) when the shop has been changed since, so a later edit is never undone by accident.
 */
export async function rollbackBulk(batchId: string, shopId: string, who: string): Promise<void> {
  const pool = need();
  const batch = await getBulk(pool, batchId);
  if (!batch) throw new ConfigError("There is no such change.");
  const result = batch.results.find((r) => r.shopId === shopId);
  if (!result) throw new ConfigError("That change did not reach this shop.");
  if (result.status === "rolled_back") throw new ConfigError("That change has already been put back on this shop.");
  if (result.status !== "applied") throw new ConfigError("That change was not made on this shop, so there is nothing to put back.");
  const change = batch.change as Change;
  const shop = await getShop(pool, shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);

  if (change.type === "settings") {
    if (canonical(shop.settings) !== canonical(result.after)) throw new Conflict("This shop's settings have changed since, so they were not put back. Change them by hand.");
    await replaceSettings(shopId, (result.before ?? {}) as Record<string, unknown>, who);
  } else {
    const before = result.before as { pack: string; item: CatalogFile["items"][number] | null };
    const after = result.after as { pack: string; item: CatalogFile["items"][number] };
    const { file } = await readShopCatalog(shopId, after.pack);
    const now = file.items.find((i) => i.id === after.item.id);
    if (!now || !sameItem(now, after.item)) throw new Conflict(`"${after.item.id}" has been changed in this shop since, so it was not put back. Change it by hand.`);
    if (before.item) await saveShopItem(shopId, after.pack, before.item, who);
    else await deleteShopItem(shopId, after.pack, after.item.id, who);
  }
  await markRolledBack(pool, batchId, shopId);
  await insertAudit(pool, "config", "bulk.rolled_back", null, { batch: batchId, change: change.type }, Date.now(), { shop: shopId, actor: who });
}
