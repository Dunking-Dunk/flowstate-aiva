import type { CatalogItem } from "@/core/ports";

/** A pg Pool or Client: anything with query(). */
export interface Db {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  connect?: () => Promise<any>;
}

export interface PlainCatalogFile {
  pack: string;
  demo: boolean;
  note: string;
  currency: string;
  items: { id: string; label: string; price: number; attrs: Record<string, string | number | boolean> }[];
}

export function canonical(value: unknown): string;
export function sameItem(a: { label: string; price: number; attrs?: object }, b: { label: string; price: number; attrs?: object }): boolean;
export function migrate(db: Db, dir: string, log?: (line: string) => void): Promise<string[]>;
export function migrationStatus(db: Db, dir: string): Promise<{ name: string; applied: boolean }[]>;
export function syncCatalog(db: Db, file: PlainCatalogFile, opts?: { by?: string }): Promise<{ added: number; changed: number; deleted: number; same: number }>;
export function loadCatalogFile(db: Db, pack: string): Promise<PlainCatalogFile | null>;
export function catalogVersion(db: Db, pack: string): Promise<string>;
export function saveSession(db: Db, session: { id: string; pack?: string }, ttlMs: number): Promise<void>;
export function loadSession<T = unknown>(db: Db, id: string): Promise<T | null>;
export function deleteSession(db: Db, id: string): Promise<void>;
export function extendSession(db: Db, id: string, ttlMs: number): Promise<void>;
export function sweepSessions(db: Db): Promise<number>;
export function insertTurn(db: Db, record: Record<string, unknown>, opts?: { onlyNew?: boolean }): Promise<void>;
export function insertEvent(db: Db, event: Record<string, unknown>, opts?: { onlyNew?: boolean }): Promise<void>;
export function insertAudit(db: Db, source: "config" | "pack", what: string, pack: string | null | undefined, detail: unknown, ts?: number, opts?: { onlyNew?: boolean }): Promise<void>;
export function insertSettings(db: Db, what: string, keys: string[], override: unknown, ts?: number, opts?: { onlyNew?: boolean }): Promise<void>;
export function recordOrder(db: Db, order: { orderId: string; sessionId: string; pack: string; total: number; ts?: number; lines?: { label: string; qty: number; unitPrice: number }[] }): Promise<void>;
export function markPaid(db: Db, orderId: string, ts?: number): Promise<void>;
export function recordHandoff(db: Db, handoff: { sessionId: string; pack: string; lang: string; ts?: number }, opts?: { onlyNew?: boolean }): Promise<void>;
export type { CatalogItem };
