import type { CatalogFile } from "@/modules/catalog/schema";
import type { TurnRecord } from "@/modules/analytics/conversations";
import { maskRecord, type LogRecord } from "@/modules/analytics/records";
import type { CartLine } from "@/core/types";
import { sharedMap } from "@/core/shared";
import { forgetCatalog } from "./catalog";
import { insertAudit, insertEvent, insertSettings, insertTurn, markPaid, cancelCalls, recordHandoff, recordOrder, syncCatalog } from "./data.mjs";
import { getPool, guarded, inBackground } from "./pool";

/**
 * The second copy: what the app writes to its files is also written to Postgres, in the background, when DATABASE_URL is set (step 3 of the migration
 * in docs/PRODUCT-PLAN.md: write to both, compare, then switch the reads). Every function does nothing without a database, and none can fail a turn.
 * Records are masked exactly as before they go to the file: a phone number or an email never reaches the database either.
 */

/**
 * Writes about one session's order must happen in the order they were made: "paid" must not run before the order row exists (taps can arrive within
 * the same millisecond). One chain per session; each link never throws (guarded), and the chain forgets the session when it is empty.
 */
function inOrder(sessionId: string, work: () => Promise<unknown>, what: string): void {
  if (!getPool()) return;
  // One chain per session for the whole process: the order is written by one route's copy of this module and the payment event by another's (Next.js bundles each route separately).
  const chains = sharedMap<string, Promise<void>>("pgOrderChains");
  const next = (chains.get(sessionId) ?? Promise.resolve()).then(() => guarded(work, what));
  chains.set(sessionId, next);
  void next.then(() => {
    if (chains.get(sessionId) === next) chains.delete(sessionId);
  });
}

export function mirrorEvent(record: LogRecord): void {
  const pool = getPool();
  if (!pool || record.type === "speech.partial") return;
  const masked = maskRecord(record) as unknown as Record<string, unknown>;
  inBackground(() => insertEvent(pool, masked), "write event");
  if (record.type === "payment.success") inOrder(record.sessionId, () => markPaid(pool, record.orderId, record.ts), "mark paid");
  if (record.type === "handoff.requested") {
    inOrder(record.sessionId, () => recordHandoff(pool, { sessionId: record.sessionId, pack: record.pack, lang: record.lang, ts: record.ts, shopId: record.shopId, kioskId: record.kioskId }), "write handoff");
  }
}

export function mirrorTurn(record: TurnRecord): void {
  const pool = getPool();
  if (pool) inBackground(() => insertTurn(pool, record as unknown as Record<string, unknown>), "write turn");
}

/** The customer left the "staff are coming" screen for the assistant: written after the call itself, in the visit's own order. */
export function mirrorCallCancelled(sessionId: string): void {
  const pool = getPool();
  if (pool) inOrder(sessionId, () => cancelCalls(pool, sessionId), "cancel call");
}

/** An order was created this turn: its lines are what the cart showed. */
export function mirrorOrder(order: { orderId: string; sessionId: string; pack: string; total: number; cart: CartLine[]; payMethod?: string; shopId?: string; kioskId?: string }): void {
  const pool = getPool();
  if (!pool) return;
  const lines = order.cart.map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice }));
  const seats = order.cart.reduce((n, l) => n + (l.seats?.length ?? 0), 0);
  inOrder(order.sessionId, () => recordOrder(pool, { ...order, lines, seats, ts: Date.now() }), "write order");
}

/** The admin changed the catalog: the database's copy is made equal to the file's, with a history row for each item that changed. */
export function mirrorCatalog(file: CatalogFile, shop?: string): void {
  const pool = getPool();
  if (!pool) return;
  inBackground(async () => {
    await syncCatalog(pool, file, { by: "admin", shop });
    forgetCatalog(file.pack, shop); // the next turn reads the new catalog
  }, "write catalog");
}

export function mirrorAudit(source: "config" | "pack", what: string, pack: string | null, detail: unknown, shop?: string, actor?: string): void {
  const pool = getPool();
  if (pool) inBackground(() => insertAudit(pool, source, what, pack, detail, Date.now(), { shop, actor }), "write audit");
}

export function mirrorSettings(what: string, keys: string[], override: unknown, shop?: string, by?: string): void {
  const pool = getPool();
  if (pool) inBackground(() => insertSettings(pool, what, keys, override, Date.now(), { shop, by }), "write settings");
}
