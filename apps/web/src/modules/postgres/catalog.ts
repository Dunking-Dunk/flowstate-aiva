import { sharedMap } from "@/core/shared";
import type { CatalogPort } from "@/core/ports";
import { FileCatalog } from "@/modules/catalog/catalog";
import { CatalogFileSchema, type CatalogFile } from "@/modules/catalog/schema";
import { z } from "zod";
import { DEFAULT_SHOP, catalogVersion, loadCatalogFile } from "./data.mjs";
import { getPool, guarded, readOrNull } from "./pool";

/**
 * The catalog from Postgres, for the turn. It is READ INTO MEMORY once and served from there, so a turn makes no query: a check for changes runs in the
 * background at most every few seconds and reloads only when something changed (stale while revalidating). The same search and compare code as the file
 * catalog answers, so the two cannot drift. When the database has no catalog for the pack, or is down, the caller falls back to the file.
 */
const CHECK_EVERY_MS = process.env.CATALOG_CHECK_MS?.trim() ? Number(process.env.CATALOG_CHECK_MS) : 5_000; // 0 checks on every call (tests)

interface Cached {
  catalog: FileCatalog;
  version: string;
  checkedAt: number;
  checking: boolean;
}

const cache = () => sharedMap<string, Cached>("pgCatalog");

/** One catalog per shop and pack. The default shop's key is the pack alone, so the name of an existing cache entry does not change. */
const keyOf = (pack: string, shop?: string): string => (shop && shop !== DEFAULT_SHOP ? `${shop}/${pack}` : pack);

async function load(pack: string, shop?: string): Promise<Cached | null> {
  const pool = getPool();
  if (!pool) return null;
  const file = await readOrNull(() => loadCatalogFile(pool, pack, shop), "read catalog");
  if (!file) return null;
  const parsed = CatalogFileSchema.safeParse(file);
  if (!parsed.success) {
    console.error(`Postgres catalog for "${keyOf(pack, shop)}" is not valid, the file is used instead:\n${z.prettifyError(parsed.error)}`);
    return null;
  }
  const version = (await readOrNull(() => catalogVersion(pool, pack, shop), "read catalog version")) ?? "";
  return { catalog: new FileCatalog(parsed.data), version, checkedAt: Date.now(), checking: false };
}

/** The shop's catalog for a pack from the database, or null (no database, none stored, down, invalid): then use the file. */
export async function postgresCatalog(pack: string, shop?: string): Promise<CatalogPort | null> {
  const key = keyOf(pack, shop);
  const hot = cache().get(key);
  if (hot) {
    if (!hot.checking && Date.now() - hot.checkedAt > CHECK_EVERY_MS) {
      hot.checking = true;
      void guarded(async () => {
        const pool = getPool();
        if (!pool) return;
        const version = await catalogVersion(pool, pack, shop);
        if (version !== hot.version) {
          const fresh = await load(pack, shop);
          if (fresh) cache().set(key, fresh);
          else cache().delete(key);
        } else {
          hot.checkedAt = Date.now();
        }
      }, "check catalog").finally(() => {
        hot.checking = false;
        hot.checkedAt = Date.now(); // after a failure too: do not retry on every turn
      });
    }
    return hot.catalog;
  }
  const first = await load(pack, shop);
  if (first) cache().set(key, first);
  return first?.catalog ?? null;
}

/** After this copy changed the catalog: the next turn reads it again. */
export function forgetCatalog(pack: string, shop?: string): void {
  cache().delete(keyOf(pack, shop));
}

/** The shop's catalog for a pack as plain items (for the voice agent's role and word list), or null when the database has none, is down or is slow: then use the file. */
export async function shopCatalogItems(pack: string, shop: string): Promise<CatalogFile["items"] | null> {
  const pool = getPool();
  if (!pool) return null;
  const file = await readOrNull(() => loadCatalogFile(pool, pack, shop), "read catalog");
  const parsed = file ? CatalogFileSchema.safeParse(file) : null;
  return parsed?.success ? parsed.data.items : null;
}
