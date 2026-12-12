import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { cookieFromHeader, overHttps } from "./adminAuth";
import { ConfigError, deepMerge, loadConfig, parseConfig, type AppConfig } from "./config";
import { createRegistry } from "./builtins";
import { PACKS_DIR } from "./paths";
import { recordVersion } from "./publish";
import { sharedMap } from "./shared";
import { settingsSchemaFor, type SettingsActor, PackDefaultsSchema } from "./shopSettings";
import { isVertical } from "./verticals";
import { CatalogFileSchema } from "@/modules/catalog/schema";
import { mirrorAudit } from "@/modules/postgres/mirror";
import {
  DEFAULT_SHOP, createKiosk, createShop, deleteKiosk, getKiosk, getShop, kioskByToken, pairKiosk, repairKiosk, setKioskSettings, setShopSettings, setDraft, syncCatalog,
  touchKiosk, type KioskRow, type ShopRow,
} from "@/modules/postgres/data.mjs";
import { getPool, inBackground, readOrNull } from "@/modules/postgres/pool";
import { forgetCatalog } from "@/modules/postgres/catalog";

/**
 * Shops and their counters, on the request path (docs/PLATFORM-PLAN.md, workstream C). Server-side only.
 *
 * Who is asking: a paired kiosk carries a cookie with its device token; the token's hash finds the kiosk and its shop. No cookie means the single-shop install
 * (shop "demo", the platform's own config and the files), unless KIOSK_PAIRING=required, which refuses an unpaired kiosk. The voice agent is trusted (it proves
 * itself with the LiveKit secret) and is told the shop in the room's metadata, which only our server writes.
 *
 * Isolation is the point: a conversation belongs to the shop it started in, and a request for another shop's conversation is refused (ShopMismatch).
 */
export const KIOSK_COOKIE = "aiva_kiosk";
export { DEFAULT_SHOP };

export interface Identity {
  /** An admin looking at a counter: nothing from this visit is recorded. */
  preview?: boolean;
  shopId?: string;
  kioskId?: string;
  shop?: ShopRow;
  kiosk?: KioskRow;
}
export type IdentityResult = { ok: true; identity: Identity } | { ok: false; status: 401 | 403 | 503; error: "kiosk_unpaired" | "shop_suspended" | "shop_unavailable" };

export class ShopMismatch extends Error {
  constructor() {
    super("That conversation belongs to another shop.");
    this.name = "ShopMismatch";
  }
}

/** The shop could not be identified (signed-out device, suspended shop, database down with nothing remembered). */
export class ShopUnavailable extends Error {
  constructor(readonly reason: "kiosk_unpaired" | "shop_suspended" | "shop_unavailable") {
    super(`The shop is not available (${reason}).`);
    this.name = "ShopUnavailable";
  }
}

/** The shop an identity stands for, with "demo" when it names none. */
export const shopKey = (id?: { shopId?: string } | null): string => id?.shopId || DEFAULT_SHOP;

const CACHE_MS = (): number => (process.env.KIOSK_CACHE_MS?.trim() ? Number(process.env.KIOSK_CACHE_MS) : 30_000); // 0 checks every time (tests)
const pairingRequired = (): boolean => process.env.KIOSK_PAIRING?.trim().toLowerCase() === "required";
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// --- caches: a request makes no query when it is warm; a change reaches the next customer within CACHE_MS ------------------------------------------

type Resolved = { kiosk: KioskRow; shop: ShopRow };
const tokens = () => sharedMap<string, { at: number; value: Resolved | null }>("kioskTokens");
const shops = () => sharedMap<string, { at: number; value: ShopRow | null }>("shopRecords");
const touched = () => sharedMap<string, number>("kioskTouched");

/** After a change to a shop or kiosk: the next request reads it again. */
export function forgetShop(shopId?: string): void {
  if (!shopId) {
    tokens().clear();
    shops().clear();
    return;
  }
  shops().delete(shopId);
  for (const [key, v] of tokens()) if (v.value?.shop.id === shopId) tokens().delete(key);
}

/** undefined: could not tell (database down and nothing remembered). null: no such device (signed out). */
async function resolveToken(token: string): Promise<Resolved | null | undefined> {
  const key = sha256(token);
  const hot = tokens().get(key);
  if (hot && Date.now() - hot.at < CACHE_MS()) return hot.value;
  const pool = getPool();
  const read = pool ? await readOrNull(async () => ({ v: await kioskByToken(pool, token) }), "read kiosk") : null;
  if (!read) return hot ? hot.value : undefined; // the database cannot say: what we knew a moment ago, else nothing
  tokens().set(key, { at: Date.now(), value: read.v });
  if (tokens().size > 500) tokens().delete(tokens().keys().next().value!);
  if (read.v && pool) {
    const last = touched().get(read.v.kiosk.id) ?? 0;
    if (Date.now() - last > 60_000) {
      touched().set(read.v.kiosk.id, Date.now());
      inBackground(() => touchKiosk(pool, read.v!.kiosk.id), "touch kiosk");
    }
  }
  return read.v;
}

async function shopById(id: string): Promise<ShopRow | null | undefined> {
  const hot = shops().get(id);
  if (hot && Date.now() - hot.at < CACHE_MS()) return hot.value;
  const pool = getPool();
  const read = pool ? await readOrNull(async () => ({ v: await getShop(pool, id) }), "read shop") : null;
  if (!read) return hot ? hot.value : undefined;
  shops().set(id, { at: Date.now(), value: read.v });
  return read.v;
}

// --- preview: an admin looks at a counter without pairing a device. A short-lived cookie, signed with a key made at start-up, so it cannot be forged. ------

export const PREVIEW_COOKIE = "aiva_preview";
const PREVIEW_SECONDS = 30 * 60;
const previewKeys = () => sharedMap<string, Buffer>("previewKey");
function previewSign(payload: string): string {
  let key = previewKeys().get("key");
  if (!key) previewKeys().set("key", (key = crypto.randomBytes(32)));
  return crypto.createHmac("sha256", key).update(payload).digest("hex");
}

/** The Set-Cookie value that makes this browser show one counter for half an hour. Empty kiosk id: stop previewing. */
export function previewCookie(kioskId: string, req: Request, now: number = Date.now()): string {
  const payload = `${kioskId}.${now + PREVIEW_SECONDS * 1000}`;
  const value = kioskId ? `${encodeURIComponent(payload)}.${previewSign(payload)}` : "";
  return `${PREVIEW_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${kioskId ? PREVIEW_SECONDS : 0}${overHttps(req) ? "; Secure" : ""}`;
}

/** The counter a preview cookie names, if it is ours and not expired. */
export function previewedKiosk(cookie: string | undefined, now: number = Date.now()): string | undefined {
  if (!cookie) return undefined;
  const dot = cookie.lastIndexOf(".");
  if (dot < 0) return undefined;
  const payload = decodeURIComponent(cookie.slice(0, dot));
  const mac = Buffer.from(cookie.slice(dot + 1));
  const good = Buffer.from(previewSign(payload));
  if (mac.length !== good.length || !crypto.timingSafeEqual(mac, good)) return undefined;
  const at = payload.lastIndexOf(".");
  return Number(payload.slice(at + 1)) > now ? payload.slice(0, at) : undefined;
}

// --- open counters: a shop to show someone by link -------------------------------------------------------------------------------------------------

export const OPEN_COOKIE = "aiva_open";

/** The counters anyone may open at /shop/<kiosk id>, without pairing: PUBLIC_KIOSKS, ids separated by commas. Empty (the default): none. */
export const publicKiosks = (): string[] => (process.env.PUBLIC_KIOSKS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** The Set-Cookie value that keeps this browser on an open counter for half a day. Empty id: back to the platform's own demo. */
export function openCookie(kioskId: string, req: Request): string {
  return `${OPEN_COOKIE}=${encodeURIComponent(kioskId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${kioskId ? 12 * 3600 : 0}${overHttps(req) ? "; Secure" : ""}`;
}

/** Who is asking, from the kiosk's cookie (a preview, while it lasts, comes first; a paired device next; then an open counter's link). */
export async function identify(req: Request): Promise<IdentityResult> {
  const previewed = previewedKiosk(cookieFromHeader(req.headers.get("cookie"), PREVIEW_COOKIE));
  const pool = previewed ? getPool() : null;
  if (previewed && pool) {
    const kiosk = await readOrNull(() => getKiosk(pool, previewed), "read kiosk");
    const shop = kiosk ? await shopById(kiosk.shopId) : null;
    if (kiosk && shop && shop.status === "active") return { ok: true, identity: { shopId: shop.id, kioskId: kiosk.id, shop, kiosk, preview: true } };
  }
  const token = cookieFromHeader(req.headers.get("cookie"), KIOSK_COOKIE);
  // The cookie only names a counter: it opens nothing that the server's own list does not already offer to everyone.
  const opened = token ? "" : decodeURIComponent(cookieFromHeader(req.headers.get("cookie"), OPEN_COOKIE) ?? "");
  if (opened && publicKiosks().includes(opened)) {
    const db = getPool();
    const kiosk = db ? await readOrNull(() => getKiosk(db, opened), "read kiosk") : null;
    const shop = kiosk ? await shopById(kiosk.shopId) : null;
    if (!kiosk || !shop) return { ok: false, status: 503, error: "shop_unavailable" }; // never quietly show another shop's prices
    if (shop.status !== "active") return { ok: false, status: 403, error: "shop_suspended" };
    return { ok: true, identity: { shopId: shop.id, kioskId: kiosk.id, shop, kiosk } };
  }
  if (!token) return pairingRequired() ? { ok: false, status: 401, error: "kiosk_unpaired" } : { ok: true, identity: {} };
  const r = await resolveToken(token);
  if (r === undefined) return { ok: false, status: 503, error: "shop_unavailable" };
  if (r === null) return { ok: false, status: 401, error: "kiosk_unpaired" };
  if (r.shop.status !== "active") return { ok: false, status: 403, error: "shop_suspended" };
  return { ok: true, identity: { shopId: r.shop.id, kioskId: r.kiosk.id, shop: r.shop, kiosk: r.kiosk } };
}

/** For the trusted voice agent, which names the shop it was dispatched for. The demo shop is the single-shop install. */
export async function identityFor(shopId: string | undefined, kioskId?: string): Promise<IdentityResult> {
  if (!shopId || shopId === DEFAULT_SHOP) return { ok: true, identity: {} };
  const shop = await shopById(shopId);
  if (shop === undefined) return { ok: false, status: 503, error: "shop_unavailable" };
  if (shop === null) return { ok: false, status: 401, error: "kiosk_unpaired" };
  if (shop.status !== "active") return { ok: false, status: 403, error: "shop_suspended" };
  const pool = getPool();
  const kiosk = kioskId && pool ? await readOrNull(() => getKiosk(pool, kioskId), "read kiosk") : null;
  return { ok: true, identity: { shopId, kioskId: kiosk && kiosk.shopId === shopId ? kiosk.id : undefined, shop, kiosk: kiosk && kiosk.shopId === shopId ? kiosk : undefined } };
}

// --- the cookie ---------------------------------------------------------------------------------------------------------------------------------

/** The Set-Cookie value for a paired device. A year: a kiosk is a fixture. HttpOnly, so nothing on the page can read it. */
export function kioskCookie(token: string, req: Request): string {
  return `${KIOSK_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 24 * 3600}${overHttps(req) ? "; Secure" : ""}`;
}

// --- config: platform, then the vertical's defaults, then the shop, then the kiosk ----------------------------------------------------------------------

const defaultsCache = () => sharedMap<string, { stamp: number; value: Record<string, unknown> }>("verticalDefaults");

/** `packs/vertical/<v>/defaults.json`: the settings this kind of shop starts with. Optional; invalid content is ignored with a message. */
export function verticalDefaults(vertical: string): Record<string, unknown> {
  const file = path.join(PACKS_DIR, "vertical", vertical, "defaults.json");
  let stamp = 0;
  try {
    stamp = fs.statSync(file).mtimeMs;
  } catch {
    return {};
  }
  const hot = defaultsCache().get(vertical);
  if (hot && hot.stamp === stamp) return hot.value;
  let value: Record<string, unknown> = {};
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    const parsed = PackDefaultsSchema.safeParse(raw);
    if (parsed.success) value = parsed.data;
    else console.error(`Ignoring ${file}:\n${z.prettifyError(parsed.error)}`);
  } catch (err) {
    console.error(`Cannot read ${file}: ${(err as Error).message}`);
  }
  defaultsCache().set(vertical, { stamp, value });
  return value;
}

/** A layer from the database is used only if it passes the check; a bad one is skipped (and said so), so one bad row never takes a kiosk down. */
function sanitized(layer: unknown, where: string, actor: SettingsActor = "platform_admin"): Record<string, unknown> {
  const parsed = settingsSchemaFor(actor).safeParse(layer ?? {});
  if (parsed.success) return parsed.data as Record<string, unknown>;
  console.error(`Ignoring the settings of ${where}:\n${z.prettifyError(parsed.error)}`);
  return {};
}

/**
 * The configuration one counter runs on: the platform's own (tenant.config.json and the admin's override) with the shop's languages, the vertical's defaults,
 * the shop's settings and the kiosk's settings merged over it, in that order. The pack is the kiosk's. Checked like any config; throws ConfigError when it is not valid.
 */
export function composeConfig(platform: AppConfig, shop: ShopRow, kiosk?: KioskRow, validate: (c: AppConfig) => void = (c) => void createRegistry().resolve(c)): AppConfig {
  const pack = kiosk?.pack ?? shop.vertical;
  const layers = deepMerge(
    deepMerge(deepMerge({ languages: shop.languages }, verticalDefaults(pack)), sanitized(shop.settings, `shop ${shop.id}`)),
    sanitized(kiosk?.settings, `kiosk ${kiosk?.id ?? "-"}`),
  );
  const merged = deepMerge(platform, layers) as Record<string, unknown>;
  merged.activePack = pack;
  merged.tenant = shop.id;
  const copy = typeof merged.preset === "string" ? shop.presets?.[merged.preset] : undefined;
  if (copy) merged.presetCopy = copy;
  delete merged.livePack; // the platform's showcase pack is for the unpaired demo, never for a shop's counter
  const config = parseConfig(merged, `shop ${shop.id}`);
  validate(config);
  return config;
}

/** What a counter of one type in this shop runs on, before anything set for that counter. For the admin's pages, which show a shop with more than one type. */
export function composeForPack(platform: AppConfig, shop: ShopRow, pack: string): AppConfig {
  return composeConfig(platform, shop, { id: `type:${pack}`, shopId: shop.id, name: "", pack, settings: {}, paired: false, pairedAt: null, lastSeenAt: null, pairingOpen: false });
}

// --- creating and changing shops ----------------------------------------------------------------------------------------------------------------

const needDb = () => {
  const pool = getPool();
  if (!pool) throw new ConfigError("Shops need the database: set DATABASE_URL.");
  return pool;
};

/** The catalog a vertical ships with, as the starting point of a shop's own. */
export function shippedCatalog(vertical: string) {
  const file = path.join(PACKS_DIR, "vertical", vertical, "catalog.json");
  const parsed = CatalogFileSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")));
  if (!parsed.success) throw new ConfigError(`The ${vertical} catalog is not valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** Gives a shop its own copy of a pack's starting catalog, once. A catalog the shop already has is never overwritten. */
export async function ensureShopCatalog(shopId: string, pack: string): Promise<void> {
  const pool = needDb();
  const has = (await pool.query("select 1 from catalog_packs where shop_id = $1 and pack = $2", [shopId, pack])).rowCount;
  if (has) return;
  await syncCatalog(pool, shippedCatalog(pack), { by: "template", shop: shopId });
  forgetCatalog(pack, shopId);
}

function failed(err: unknown): never {
  const message = (err as Error).message ?? String(err);
  throw err instanceof ConfigError ? err : new ConfigError(message);
}

export async function createShopFromTemplate(input: { id: string; name: string; vertical: string; languages?: string[]; timezone?: string; currency?: string }, by?: string): Promise<ShopRow> {
  const pool = needDb();
  if (!isVertical(input.vertical)) throw new ConfigError(`"${input.vertical}" is not a vertical here.`);
  try {
    const shop = await createShop(pool, input);
    await ensureShopCatalog(shop.id, input.vertical);
    mirrorAudit("config", "shop.created", null, { vertical: input.vertical }, shop.id, by);
    return shop;
  } catch (err) {
    return failed(err);
  }
}

export async function addKiosk(input: { id: string; shopId: string; name: string; pack: string }, by?: string) {
  const pool = needDb();
  if (!isVertical(input.pack)) throw new ConfigError(`"${input.pack}" is not a vertical here.`);
  try {
    const made = await createKiosk(pool, input);
    await ensureShopCatalog(input.shopId, input.pack);
    mirrorAudit("config", "kiosk.created", null, { kiosk: input.id, pack: input.pack }, input.shopId, by);
    return made;
  } catch (err) {
    return failed(err);
  }
}

/** A new code for an existing kiosk; the device that was paired is signed out. */
export async function newPairingCode(kioskId: string, by?: string) {
  const pool = needDb();
  try {
    const kiosk = await getKiosk(pool, kioskId);
    const made = await repairKiosk(pool, kioskId);
    forgetShop(kiosk?.shopId);
    mirrorAudit("config", "kiosk.repair", null, { kiosk: kioskId }, kiosk?.shopId, by);
    return made;
  } catch (err) {
    return failed(err);
  }
}

export async function removeKiosk(kioskId: string, by?: string): Promise<void> {
  const pool = needDb();
  try {
    const kiosk = await getKiosk(pool, kioskId);
    await deleteKiosk(pool, kioskId);
    forgetShop(kiosk?.shopId);
    mirrorAudit("config", "kiosk.deleted", null, { kiosk: kioskId }, kiosk?.shopId, by);
  } catch (err) {
    failed(err);
  }
}

/** A device enters its code. null: wrong, used or expired (the same answer for all three, so a guess learns nothing). */
export async function pairDevice(code: string): Promise<{ token: string; kioskId: string; shopId: string } | null> {
  const pool = getPool();
  if (!pool) return null;
  const paired = await pairKiosk(pool, code);
  if (paired) forgetShop(paired.shopId);
  return paired;
}

/**
 * Saves settings for a shop (or one of its kiosks): the change is checked against what `actor` may set, merged over what is there, and the WHOLE resulting
 * configuration is checked before anything is written, so a bad value is refused with a reason and the kiosk keeps what it had.
 */
export async function saveSettings(target: { shopId: string; kioskId?: string }, patch: unknown, actor: SettingsActor, by?: string): Promise<AppConfig> {
  const pool = needDb();
  const parsed = settingsSchemaFor(actor).safeParse(patch);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  const shop = await getShop(pool, target.shopId);
  if (!shop) throw new ConfigError(`There is no shop "${target.shopId}".`);
  const kiosk = target.kioskId ? await getKiosk(pool, target.kioskId) : undefined;
  if (target.kioskId && (!kiosk || kiosk.shopId !== shop.id)) throw new ConfigError(`There is no kiosk "${target.kioskId}" in this shop.`);
  const platform = loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c));
  const next = deepMerge(kiosk ? kiosk.settings : shop.settings, parsed.data) as Record<string, unknown>;
  const effective = kiosk
    ? composeConfig(platform, shop, { ...kiosk, settings: next })
    : composeConfig(platform, { ...shop, settings: next }, undefined);
  try {
    if (kiosk) await setKioskSettings(pool, kiosk.id, next);
    else await setShopSettings(pool, shop.id, next);
    const draft = (kiosk ?? shop).draft;
    if (draft) await setDraft(pool, kiosk ? "kiosks" : "shops", kiosk?.id ?? shop.id, deepMerge(draft, parsed.data) as Record<string, unknown>);
    await recordVersion(pool, target, (kiosk ?? shop).settings, next, by);
  } catch (err) {
    return failed(err);
  }
  forgetShop(shop.id);
  mirrorAudit("config", kiosk ? "kiosk.settings.changed" : "shop.settings.changed", null, { keys: Object.keys(parsed.data), by: actor, ...(kiosk ? { kiosk: kiosk.id } : {}) }, shop.id, by);
  return effective;
}

/**
 * Puts a shop's own settings back to exactly `settings` (what they were before a bulk change). The whole configuration they make is checked first, like any
 * other save, so a value that has become invalid since is refused with the reason.
 */
export async function replaceSettings(shopId: string, settings: Record<string, unknown>, by?: string): Promise<void> {
  const pool = needDb();
  const shop = await getShop(pool, shopId);
  if (!shop) throw new ConfigError(`There is no shop "${shopId}".`);
  const checked = settingsSchemaFor("platform_admin").safeParse(settings);
  if (!checked.success) throw new ConfigError(z.prettifyError(checked.error));
  composeConfig(loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c)), { ...shop, settings: checked.data as Record<string, unknown> });
  try {
    await setShopSettings(pool, shop.id, checked.data as Record<string, unknown>);
    await setDraft(pool, "shops", shop.id, null);
    await recordVersion(pool, { shopId }, shop.settings, checked.data as Record<string, unknown>, by);
  } catch (err) {
    return failed(err);
  }
  forgetShop(shop.id);
  mirrorAudit("config", "shop.settings.restored", null, { keys: Object.keys(checked.data) }, shop.id, by);
}

/** The configuration a request runs on: the platform's own for the single-shop install, else the shop's and kiosk's layers over it. */
export function configFor(identity: Identity, platform: () => AppConfig): AppConfig {
  const base = platform();
  if (!identity.shop) return base;
  if (!identity.preview) return composeConfig(base, identity.shop, identity.kiosk);
  // A preview shows what is waiting to be published.
  const { shop, kiosk } = identity;
  return composeConfig(base, { ...shop, settings: shop.draft ?? shop.settings }, kiosk && { ...kiosk, settings: kiosk.draft ?? kiosk.settings });
}
