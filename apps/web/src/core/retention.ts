import { pruneConversations } from "@/modules/analytics/conversations";
import { deleteContactsOlderThan, deleteTurnsOlderThan } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";
import { CONTACT_DEFAULT_DAYS, retentionCutoff } from "./dataPolicy";

/**
 * Keeps a shop's conversations no longer than the shop's retention. Deletes from the saved files and from the database; orders and counts are not conversations
 * and stay. Runs when the setting is saved and, at most once an hour per shop, after a saved turn, so it needs no scheduler.
 */
const EVERY_MS = 3_600_000;
const lastRun: Map<string, number> = ((globalThis as { __aivaPurge?: Map<string, number> }).__aivaPurge ??= new Map());

export async function purgeShop(shop: string, days: number | undefined, who = "retention", now = Date.now()): Promise<number> {
  const pool = getPool();
  // Names and numbers go even when conversations are kept until deleted by hand.
  const contacts = pool ? await deleteContactsOlderThan(pool, shop, retentionCutoff(days || CONTACT_DEFAULT_DAYS, now)!) : 0;
  if (contacts > 0) mirrorAudit("config", "contacts.expired", null, { removed: contacts, days: days || CONTACT_DEFAULT_DAYS }, shop, who);
  const cutoff = retentionCutoff(days, now);
  if (cutoff === null) return 0;
  let removed = pruneConversations(shop, cutoff);
  if (pool) removed += await deleteTurnsOlderThan(pool, shop, cutoff);
  if (removed > 0) mirrorAudit("config", "conversations.expired", null, { removed, days }, shop, who);
  return removed;
}

/** Cheap enough to call after every saved turn: it does nothing unless an hour has passed. */
export function maybePurge(shop: string, days: number | undefined, now = Date.now()): void {
  if (now - (lastRun.get(shop) ?? 0) < EVERY_MS) return; // also with no retention: names and numbers still have their default
  lastRun.set(shop, now);
  purgeShop(shop, days, "retention", now).catch((err) => console.error("retention:", (err as Error).message));
}
