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
/** The shop everything belongs to when none is named. */
export const DEFAULT_SHOP: string;
export function syncCatalog(db: Db, file: PlainCatalogFile, opts?: { by?: string; shop?: string }): Promise<{ added: number; changed: number; deleted: number; same: number }>;
export function loadCatalogFile(db: Db, pack: string, shop?: string): Promise<PlainCatalogFile | null>;
export function catalogVersion(db: Db, pack: string, shop?: string): Promise<string>;
export function saveSession(db: Db, session: { id: string; pack?: string; shopId?: string; kioskId?: string }, ttlMs: number): Promise<void>;
export function loadSession<T = unknown>(db: Db, id: string): Promise<T | null>;
export function deleteSession(db: Db, id: string): Promise<void>;
export function extendSession(db: Db, id: string, ttlMs: number): Promise<void>;
export function sweepSessions(db: Db): Promise<number>;
export function insertTurn(db: Db, record: Record<string, unknown>, opts?: { onlyNew?: boolean }): Promise<void>;
export function insertEvent(db: Db, event: Record<string, unknown>, opts?: { onlyNew?: boolean }): Promise<void>;
export function insertAudit(db: Db, source: "config" | "pack", what: string, pack: string | null | undefined, detail: unknown, ts?: number, opts?: { onlyNew?: boolean; shop?: string; actor?: string }): Promise<void>;
export function listAudit(db: Db, shop: string, limit?: number): Promise<{ ts: Date; source: string; what: string; pack: string | null; detail: unknown; actor: string | null }[]>;
export function insertSettings(db: Db, what: string, keys: string[], override: unknown, ts?: number, opts?: { onlyNew?: boolean; shop?: string; by?: string }): Promise<void>;
export function recordOrder(db: Db, order: { orderId: string; sessionId: string; pack: string; total: number; ts?: number; shopId?: string; kioskId?: string; payMethod?: string; seats?: number; lines?: { label: string; qty: number; unitPrice: number }[] }): Promise<void>;
export function takenSeats(db: Queryable, shop: string | undefined, show: string, sessionId: string, now?: number): Promise<string[]>;
export function holdSeats(db: Db, shop: string | undefined, sessionId: string, show: string, seats: string[], until: number, now?: number): Promise<boolean>;
export function bookSeats(db: Queryable, shop: string | undefined, sessionId: string, orderId: string, until: number): Promise<void>;
export function sellSeats(db: Queryable, orderId: string, shop?: string): Promise<void>;
export function unbookSeats(db: Queryable, shop: string | undefined, orderId: string): Promise<void>;
export function releaseSeats(db: Queryable, shop: string | undefined, sessionId: string): Promise<void>;
export function markCounterPaid(db: Db, shop: string | undefined, orderId: string, who: string, ts?: number): Promise<boolean>;
export function markPaid(db: Db, orderId: string, ts?: number): Promise<void>;
export function recordHandoff(db: Db, handoff: { sessionId: string; pack: string; lang: string; ts?: number; shopId?: string; kioskId?: string }, opts?: { onlyNew?: boolean }): Promise<void>;

export interface ShopRow {
  id: string;
  name: string;
  vertical: string;
  status: "active" | "suspended";
  languages: string[];
  timezone: string;
  currency: string;
  settings: Record<string, unknown>;
  /** The preset versions this shop chose (core/presets.ts), by preset id. */
  presets?: Record<string, unknown>;
  /** Changes not published yet. */
  draft?: Record<string, unknown> | null;
  templateVersion: number;
  tags: string[];
  onboarding: Record<string, boolean>;
  createdAt: Date;
}
export function createShop(db: Db, shop: { id: string; name: string; vertical: string; languages?: string[]; timezone?: string; currency?: string }): Promise<ShopRow>;
export function getShop(db: Db, id: string): Promise<ShopRow | null>;
export function listShops(db: Db): Promise<ShopRow[]>;
export function setShopPresets(db: Db, id: string, presets: Record<string, unknown>): Promise<void>;
export interface CounterRow { kioskId: string | null; name: string | null; chats: number; orders: number; paid: number; taken: number; owed: number; calls: number }
export function counterReport(db: Db, shop: string | undefined, sinceMs: number): Promise<{ counters: CounterRow[]; items: { label: string; qty: number; taken: number }[] }>;
export function setShopStatus(db: Db, id: string, status: "active" | "suspended"): Promise<void>;
export type { CatalogItem };

export interface KioskRow {
  id: string;
  shopId: string;
  name: string;
  pack: string;
  settings: Record<string, unknown>;
  /** Changes not published yet. */
  draft?: Record<string, unknown> | null;
  paired: boolean;
  pairedAt: Date | null;
  lastSeenAt: Date | null;
  /** A pairing code has been made and has not expired or been used. */
  pairingOpen: boolean;
}
export function createKiosk(db: Db, kiosk: { id: string; shopId: string; name: string; pack: string }): Promise<{ kiosk: KioskRow; code: string; expiresAt: Date }>;
export function repairKiosk(db: Db, kioskId: string): Promise<{ code: string; expiresAt: Date }>;
export function pairKiosk(db: Db, code: string): Promise<{ token: string; kioskId: string; shopId: string } | null>;
export function kioskByToken(db: Db, token: string): Promise<{ kiosk: KioskRow; shop: ShopRow } | null>;
export function getKiosk(db: Db, id: string): Promise<KioskRow | null>;
export function listKiosks(db: Db, shopId?: string): Promise<KioskRow[]>;
export function touchKiosk(db: Db, id: string): Promise<void>;
export function deleteKiosk(db: Db, id: string): Promise<void>;
export function setShopSettings(db: Db, id: string, settings: Record<string, unknown>): Promise<void>;
export function setKioskSettings(db: Db, id: string, settings: Record<string, unknown>): Promise<void>;

export interface UserRow {
  id: string;
  email: string;
  role: "platform_admin" | "shop_manager" | "staff";
  shopId: string | null;
  disabled: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
}
export function createUser(db: Db, user: { email: string; passwordHash: string; role: UserRow["role"]; shopId?: string | null }): Promise<UserRow>;
export function userForLogin(db: Db, email: string): Promise<(UserRow & { passwordHash: string }) | null>;
export function getUser(db: Db, id: string): Promise<UserRow | null>;
export function listUsers(db: Db, shopId?: string): Promise<UserRow[]>;
export function countUsers(db: Db): Promise<number>;
export function setUserDisabled(db: Db, id: string, disabled: boolean): Promise<void>;
export function setUserPassword(db: Db, id: string, passwordHash: string): Promise<void>;
export function touchLogin(db: Db, id: string): Promise<void>;
export function deleteTurnsOfShop(db: Db, shop: string): Promise<number>;
export function deleteTurnsOlderThan(db: Db, shop: string, cutoffMs: number): Promise<number>;
export interface Contact { order_id: string; name: string | null; phone: string | null }
export function findOrder(db: Db, shop: string, orderId: string, sessionId: string): Promise<{ orderId: string; pack: string; total: number; lines: { label: string; qty: number; unitPrice: number }[] } | null>;
export function lastDelivery(db: Db, shop: string): Promise<{ what: string; detail: { ok?: boolean } | null } | null>;
export function getExamples(db: Db, shop: string): Promise<{ examples: unknown[] | null; results: Record<string, unknown> } | null>;
export function saveExamples(db: Db, shop: string, examples: unknown[] | null): Promise<void>;
export function saveExampleResult(db: Db, shop: string, id: string, result: unknown): Promise<void>;
export function saveContact(db: Db, shop: string, orderId: string, contact: { name?: string; phone?: string }): Promise<boolean>;
export function deleteContactsOlderThan(db: Db, shop: string, cutoffMs: number): Promise<number>;
export function deleteContactsOfShop(db: Db, shop: string): Promise<number>;
export interface HistoryRow {
  id: number;
  itemId: string;
  change: "added" | "changed" | "deleted";
  oldPrice: number | null;
  newPrice: number | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  by: string;
  at: Date;
}
export function catalogHistory(db: Db, shop: string, pack: string, limit?: number): Promise<HistoryRow[]>;
export function shopUsage(db: Db, shop: string, sinceMs: number): Promise<{ conversations: number; turns: number; replyChars: number; saidChars: number; orders: number; paidTotal: number }>;
export function setShopTags(db: Db, id: string, tags: string[]): Promise<string[]>;

export interface BulkResult {
  batchId?: string;
  shopId: string;
  status: "applied" | "unchanged" | "refused" | "rolled_back";
  message?: string;
  before?: unknown;
  after?: unknown;
  rolledBackAt?: Date | null;
}
export interface BulkResultRow {
  batchId: string;
  shopId: string;
  status: "applied" | "unchanged" | "refused" | "rolled_back";
  message: string;
  before: unknown;
  after: unknown;
  rolledBackAt: Date | null;
}
export interface BulkBatch {
  id: string;
  createdAt: Date;
  actor: string;
  selector: unknown;
  change: unknown;
  results: BulkResultRow[];
}
export function recordBulk(db: Db, batch: { id?: string; actor: string; selector: unknown; change: unknown; results: BulkResult[] }): Promise<string>;
export function getBulk(db: Db, id: string): Promise<BulkBatch | null>;
export function listBulk(db: Db, limit?: number): Promise<BulkBatch[]>;
export function markRolledBack(db: Db, batchId: string, shopId: string): Promise<void>;
export function setOnboardingFlag(db: Db, shopId: string, key: string, value: boolean): Promise<void>;
export function onboardingFacts(db: Db, shopId: string): Promise<{ kiosks: number; paired: number; turns: number; signedIn: number; menuEdits: number }>;
export function lastTouch(db: Db, shop: string, pack: string): Promise<Map<string, { change: string; after: Record<string, unknown> | null; by: string }>>;
export function setTemplateVersion(db: Db, id: string, version: number): Promise<void>;

export interface OrderView {
  contact: Contact | null;
  orderId: string;
  sessionId: string;
  pack: string;
  total: number;
  createdAt: Date;
  paidAt: Date | null;
  payMethod?: string | null;
  paidBy?: string | null;
  kioskId: string | null;
  lines: { label: string; qty: number; unitPrice: number }[];
}
export function listOrders(db: Db, shop: string, limit?: number): Promise<OrderView[]>;

export interface VersionRow {
  id: number;
  shopId: string;
  kioskId: string | null;
  version: number;
  settings: Record<string, unknown>;
  publishedAt: Date;
  publishedBy: string;
}
export function setDraft(db: Queryable, table: "shops" | "kiosks", id: string, draft: Record<string, unknown> | null): Promise<void>;
export function addVersion(db: Queryable, shopId: string, kioskId: string | null, settings: Record<string, unknown>, by: string): Promise<void>;
export function listVersions(db: Queryable, shopId: string, kioskId: string | null, limit?: number): Promise<VersionRow[]>;
export function getVersion(db: Queryable, id: number): Promise<VersionRow | null>;

export interface StaffBoard {
  calls: { id: number; counter: string | null; lang: string; at: Date; claimedBy: string | null }[];
  orders: { orderId: string; total: number; at: Date; counter: string | null; payMethod: string | null; paid: boolean; lines: { label: string; qty: number }[] }[];
  failed: { id: string; orderId: string; channel: string; last2: string | null; at: Date }[];
}
export function staffBoard(db: Queryable, shop: string, now?: number): Promise<StaffBoard>;
export function claimCall(db: Queryable, shop: string, callId: number, who: string, ts?: number): Promise<boolean>;
export function resolveCall(db: Queryable, shop: string, callId: number, ts?: number): Promise<boolean>;
export function cancelCalls(db: Queryable, sessionId: string, ts?: number): Promise<void>;
export function markHandedOver(db: Queryable, shop: string, orderId: string, who: string, ts?: number): Promise<boolean>;
export function saveMessage(db: Queryable, message: { id: string; shopId?: string; kioskId?: string; orderId: string; channel: string; state: string; attempts: number; last2: string | null }): Promise<void>;
