import type { CatalogFile } from "@/modules/catalog/schema";
import type { TurnRecord } from "@/modules/analytics/conversations";
import { maskRecord, type LogRecord } from "@/modules/analytics/records";
import type { CartLine } from "@/core/types";
import { forgetCatalog } from "./catalog";
import { insertAudit, insertEvent, insertSettings, insertTurn, markPaid, recordHandoff, recordOrder, syncCatalog } from "./data.mjs";
import { getPool, inBackground } from "./pool";

/**
 * The second copy: what the app writes to its files is also written to Postgres, in the background, when DATABASE_URL is set (step 3 of the migration
 * in docs/PRODUCT-PLAN.md: write to both, compare, then switch the reads). Every function does nothing without a database, and none can fail a turn.
 * Records are masked exactly as before they go to the file: a phone number or an email never reaches the database either.
 */

export function mirrorEvent(record: LogRecord): void {
  const pool = getPool();
  if (!pool || record.type === "speech.partial") return;
  const masked = maskRecord(record) as unknown as Record<string, unknown>;
  inBackground(() => insertEvent(pool, masked), "write event");
  if (record.type === "payment.success") inBackground(() => markPaid(pool, record.orderId, record.ts), "mark paid");
  if (record.type === "handoff.requested") inBackground(() => recordHandoff(pool, { sessionId: record.sessionId, pack: record.pack, lang: record.lang, ts: record.ts }), "write handoff");
}

export function mirrorTurn(record: TurnRecord): void {
  const pool = getPool();
  if (pool) inBackground(() => insertTurn(pool, record as unknown as Record<string, unknown>), "write turn");
}

/** An order was created this turn: its lines are what the cart showed. */
export function mirrorOrder(order: { orderId: string; sessionId: string; pack: string; total: number; cart: CartLine[] }): void {
  const pool = getPool();
  if (!pool) return;
  const lines = order.cart.map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice }));
  inBackground(() => recordOrder(pool, { ...order, lines, ts: Date.now() }), "write order");
}

/** The admin changed the catalog: the database's copy is made equal to the file's, with a history row for each item that changed. */
export function mirrorCatalog(file: CatalogFile): void {
  const pool = getPool();
  if (!pool) return;
  inBackground(async () => {
    await syncCatalog(pool, file, { by: "admin" });
    forgetCatalog(file.pack); // the next turn reads the new catalog
  }, "write catalog");
}

export function mirrorAudit(source: "config" | "pack", what: string, pack: string | null, detail: unknown): void {
  const pool = getPool();
  if (pool) inBackground(() => insertAudit(pool, source, what, pack, detail, Date.now()), "write audit");
}

export function mirrorSettings(what: string, keys: string[], override: unknown): void {
  const pool = getPool();
  if (pool) inBackground(() => insertSettings(pool, what, keys, override, Date.now()), "write settings");
}
