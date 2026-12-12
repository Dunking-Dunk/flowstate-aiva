import { checkShop } from "./doctor";
import { keepPreset } from "./presetUpdates";
import { z } from "zod";
import { loadConfig, deepMerge, ConfigError } from "./config";
import { createRegistry } from "./builtins";
import { managerMay, settingsSchemaFor, type SettingsActor } from "./shopSettings";
import { composeConfig, forgetShop } from "./shops";
import { addVersion, getKiosk, getShop, getVersion, listKiosks, listVersions, setDraft, setKioskSettings, setShopSettings, type KioskRow, type ShopRow, type VersionRow } from "@/modules/postgres/data.mjs";
import { mirrorAudit } from "@/modules/postgres/mirror";
import { getPool } from "@/modules/postgres/pool";

/**
 * Draft and publish (docs/MARKET-KIOSK-PLAN.md section 4). Changes to a counter wait as a draft, which a preview shows, until they are published. Every
 * published set is a numbered version that can be put back. A customer already at the counter keeps what they started with.
 */
export interface Target {
  shopId: string;
  kioskId?: string;
}

type Settings = Record<string, unknown>;

/** The keys that can be handed back to the level above ("Reset"). */
export const RESETTABLE = [
  "preset", "selling.severalProducts", "selling.upsell", "selling.pictures", "payment", "tone", "note", "kioskStation", "roles", "stages.needs", "stages.cards",
  "stages.compare", "stages.offers", "stages.receipt.qr", "stages.receipt.whatsapp", "stages.receipt.email", "stages.receipt.sms", "stages.receipt.print", "alsoSells", "notes.finding", "notes.offering",
  "persona.voice.sarvam", "persona.voice.deepgram", "persona.voice.gemini",
];

async function load(target: Target): Promise<{ pool: NonNullable<ReturnType<typeof getPool>>; shop: ShopRow; kiosk?: KioskRow }> {
  const pool = getPool();
  if (!pool) throw new ConfigError("Publishing needs the database: set DATABASE_URL.");
  const shop = await getShop(pool, target.shopId);
  if (!shop) throw new ConfigError(`There is no shop "${target.shopId}".`);
  const kiosk = target.kioskId ? ((await getKiosk(pool, target.kioskId)) ?? undefined) : undefined;
  if (target.kioskId && (!kiosk || kiosk.shopId !== shop.id)) throw new ConfigError(`There is no kiosk "${target.kioskId}" in this shop.`);
  return { pool, shop, kiosk };
}

/** The whole configuration these settings would make is checked, so a draft or an old version that no longer works is refused with the reason. */
function check(shop: ShopRow, kiosk: KioskRow | undefined, settings: Settings): void {
  const platform = loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c));
  if (kiosk) composeConfig(platform, shop, { ...kiosk, settings });
  else composeConfig(platform, { ...shop, settings }, undefined);
}

const stable = (v: unknown): string =>
  v && typeof v === "object" && !Array.isArray(v)
    ? `{${Object.keys(v as Settings).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Settings)[k])}`).join(",")}}`
    : JSON.stringify(v);

function without(settings: Settings, path: string): Settings {
  const [key, ...rest] = path.split(".");
  if (!(key in settings)) return settings;
  const out = { ...settings };
  if (rest.length === 0) delete out[key];
  else {
    const inner = without((out[key] ?? {}) as Settings, rest.join("."));
    if (Object.keys(inner).length === 0) delete out[key];
    else out[key] = inner;
  }
  return out;
}

/** Records what is live now as a version; the first time, what was live before it too, so the very first change can also be undone. */
export async function recordVersion(pool: NonNullable<ReturnType<typeof getPool>>, target: Target, before: Settings, after: Settings, by?: string): Promise<void> {
  const kioskId = target.kioskId ?? null;
  await keepPreset(pool, target.shopId, after);
  if (stable(before) === stable(after)) return;
  if ((await listVersions(pool, target.shopId, kioskId, 1)).length === 0) await addVersion(pool, target.shopId, kioskId, before, "before the first change");
  await addVersion(pool, target.shopId, kioskId, after, by ?? "admin");
}

/** Saves a change as a draft: `patch` is merged over the draft (or what is live), and `reset` hands keys back to the level above. */
export async function saveDraft(target: Target, patch: unknown, reset: string[], actor: SettingsActor): Promise<{ draft: Settings | null }> {
  const parsed = settingsSchemaFor(actor).safeParse(patch);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  const bad = reset.find((key) => !RESETTABLE.includes(key) || (actor === "shop_manager" && !managerMay(key)));
  if (bad) throw new ConfigError(`"${bad}" cannot be reset.`);
  const { pool, shop, kiosk } = await load(target);
  const live = (kiosk ?? shop).settings;
  const next = reset.reduce(without, deepMerge((kiosk ?? shop).draft ?? live, parsed.data) as Settings);
  check(shop, kiosk, next);
  const draft = stable(next) === stable(live) ? null : next;
  await setDraft(pool, target.kioskId ? "kiosks" : "shops", target.kioskId ?? shop.id, draft);
  forgetShop(shop.id);
  return { draft };
}

async function goLive(target: Target, settings: Settings, event: string, by?: string): Promise<void> {
  const { pool, shop, kiosk } = await load(target);
  check(shop, kiosk, settings);
  const before = (kiosk ?? shop).settings;
  if (kiosk) await setKioskSettings(pool, kiosk.id, settings);
  else await setShopSettings(pool, shop.id, settings);
  await setDraft(pool, kiosk ? "kiosks" : "shops", kiosk?.id ?? shop.id, null);
  await recordVersion(pool, target, before, settings, by);
  forgetShop(shop.id);
  mirrorAudit("config", event, null, { ...(kiosk ? { kiosk: kiosk.id } : {}) }, shop.id, by);
}

/** Returns how long the published settings keep conversations, when the draft itself says so. */
export async function publishDraft(target: Target, by?: string): Promise<number | undefined> {
  const { shop, kiosk } = await load(target);
  const draft = (kiosk ?? shop).draft;
  if (!draft) throw new ConfigError("There is nothing to publish.");
  await refuseNewProblems(target, draft);
  await goLive(target, draft, "settings.published", by);
  return (draft.data as { retentionDays?: number } | undefined)?.retentionDays;
}

/** A draft is not published when it would break something that works now. What is already broken is shown on the pages, and does not stop other changes. */
async function refuseNewProblems(target: Target, draft: Settings): Promise<void> {
  const { pool, shop, kiosk } = await load(target);
  const kiosks = kiosk ? [kiosk] : await listKiosks(pool, shop.id);
  const reds = async (s: ShopRow, k: KioskRow[]) => (await checkShop(s, k)).filter((f) => f.level === "red").map((f) => f.text);
  const now = new Set(await reds(shop, kiosks));
  const next = kiosk ? await reds(shop, [{ ...kiosk, settings: draft }]) : await reds({ ...shop, settings: draft }, kiosks);
  const broken = next.filter((t) => !now.has(t));
  if (broken.length) throw new ConfigError(`Not published. Fix this first: ${broken.join(" ")}`);
}

export async function discardDraft(target: Target): Promise<void> {
  const { pool, shop, kiosk } = await load(target);
  await setDraft(pool, kiosk ? "kiosks" : "shops", kiosk?.id ?? shop.id, null);
  forgetShop(shop.id);
}

/** Puts an earlier version back, as a new version. A manager cannot change by this what only the platform admin may set: those keys stay as they are. */
export async function restoreVersion(target: Target, versionId: number, actor: SettingsActor, by?: string): Promise<void> {
  const { pool, shop, kiosk } = await load(target);
  const old = await getVersion(pool, versionId);
  if (!old || old.shopId !== shop.id || old.kioskId !== (kiosk?.id ?? null)) throw new ConfigError("There is no such version here.");
  let settings = old.settings;
  if (actor === "shop_manager") {
    const mine = Object.keys(settingsSchemaFor(actor).shape).filter((k) => k !== "stages");
    const live = (kiosk ?? shop).settings;
    settings = { ...Object.fromEntries(Object.entries(old.settings).filter(([k]) => mine.includes(k))), ...Object.fromEntries(Object.entries(live).filter(([k]) => !mine.includes(k) && k !== "stages")) };
    // Of the stages only the receipt channels are the manager's: the rest stays as it is live now.
    const stages = { ...((live.stages as Settings | undefined) ?? {}), ...((old.settings.stages as Settings | undefined)?.receipt ? { receipt: (old.settings.stages as Settings).receipt } : {}) };
    if (!(old.settings.stages as Settings | undefined)?.receipt) delete stages.receipt;
    if (Object.keys(stages).length) settings.stages = stages;
  }
  await goLive(target, settings, "settings.restored", by);
}

export async function history(target: Target, limit = 10): Promise<VersionRow[]> {
  const pool = getPool();
  return pool ? listVersions(pool, target.shopId, target.kioskId ?? null, limit) : [];
}
