import { sharedMap } from "@/core/shared";
import type { CatalogPort } from "@/core/ports";
import { FileCatalog } from "@/modules/catalog/catalog";
import { CatalogFileSchema } from "@/modules/catalog/schema";
import { z } from "zod";
import { catalogVersion, loadCatalogFile } from "./data.mjs";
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

async function load(pack: string): Promise<Cached | null> {
  const pool = getPool();
  if (!pool) return null;
  const file = await readOrNull(() => loadCatalogFile(pool, pack), "read catalog");
  if (!file) return null;
  const parsed = CatalogFileSchema.safeParse(file);
  if (!parsed.success) {
    console.error(`Postgres catalog for "${pack}" is not valid, the file is used instead:\n${z.prettifyError(parsed.error)}`);
    return null;
  }
  const version = (await readOrNull(() => catalogVersion(pool, pack), "read catalog version")) ?? "";
  return { catalog: new FileCatalog(parsed.data), version, checkedAt: Date.now(), checking: false };
}

/** The pack's catalog from the database, or null (no database, none stored, down, invalid): then use the file. */
export async function postgresCatalog(pack: string): Promise<CatalogPort | null> {
  const hot = cache().get(pack);
  if (hot) {
    if (!hot.checking && Date.now() - hot.checkedAt > CHECK_EVERY_MS) {
      hot.checking = true;
      void guarded(async () => {
        const pool = getPool();
        if (!pool) return;
        const version = await catalogVersion(pool, pack);
        if (version !== hot.version) {
          const fresh = await load(pack);
          if (fresh) cache().set(pack, fresh);
          else cache().delete(pack);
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
  const first = await load(pack);
  if (first) cache().set(pack, first);
  return first?.catalog ?? null;
}

/** After this copy changed the catalog: the next turn reads it again. */
export function forgetCatalog(pack: string): void {
  cache().delete(pack);
}
