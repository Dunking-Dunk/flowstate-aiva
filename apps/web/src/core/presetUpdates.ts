import { listPresets, PresetSchema, STANDARD, type Preset } from "./presets";
import { getShop, listKiosks, setShopPresets } from "@/modules/postgres/data.mjs";
import type { getPool } from "@/modules/postgres/pool";

/**
 * A shop keeps the version of each preset it chose (shops.presets), so improving a shipped preset changes nothing by itself: the shop's page says what is new and
 * the manager takes it or leaves it. Server-side only.
 */
type Pool = NonNullable<ReturnType<typeof getPool>>;

const copies = (stored: Record<string, unknown> | undefined): Record<string, Preset> =>
  Object.fromEntries(Object.entries(stored ?? {}).flatMap(([id, raw]) => {
    const p = PresetSchema.safeParse(raw);
    return p.success ? [[id, p.data]] : [];
  }));

/** Called when settings go live: a preset chosen for the first time is kept as it is today. */
export async function keepPreset(pool: Pool, shopId: string, settings: Record<string, unknown>): Promise<void> {
  const id = settings.preset;
  if (typeof id !== "string" || id === STANDARD) return;
  const shop = await getShop(pool, shopId);
  const shipped = listPresets().find((p) => p.id === id);
  if (!shop || !shipped || shop.presets?.[id]) return;
  await setShopPresets(pool, shopId, { ...shop.presets, [id]: shipped });
}

const FIELDS: [string, (p: Preset) => unknown][] = [
  ["Assistant's manner", (p) => p.manner],
  ["Several products", (p) => p.selling.severalProducts],
  ["Add-on offers", (p) => p.selling.upsell],
  ["Pictures", (p) => p.selling.pictures],
  ["Ask first", (p) => p.stages?.needs ?? "ask"],
  ["Products shown", (p) => p.stages?.cards ?? "standard"],
  ["Compare", (p) => p.stages?.compare !== false],
  ["Offers in a visit", (p) => p.stages?.offers ?? 0],
  ["Receipts", (p) => p.stages?.receipt ?? {}],
  ["Payment", (p) => p.payment ?? "online"],
  ["Notes at each stage", (p) => p.notes ?? {}],
];

const words = (v: unknown): string => (typeof v === "boolean" ? (v ? "on" : "off") : typeof v === "string" ? v : JSON.stringify(v));

export interface PresetUpdate {
  id: string;
  name: string;
  from: number;
  to: number;
  changes: { what: string; from: string; to: string }[];
}

export function presetUpdates(stored: Record<string, unknown> | undefined, shipped: Preset[] = listPresets()): PresetUpdate[] {
  return Object.values(copies(stored)).flatMap((mine) => {
    const next = shipped.find((p) => p.id === mine.id);
    if (!next || next.version <= mine.version) return [];
    const changes = FIELDS.flatMap(([what, read]) => (JSON.stringify(read(mine)) === JSON.stringify(read(next)) ? [] : [{ what, from: words(read(mine)), to: words(read(next)) }]));
    return [{ id: mine.id, name: next.name, from: mine.version, to: next.version, changes }];
  });
}

/** Takes the shipped version of one preset for this shop. False when there is nothing newer. */
export async function takePresetUpdate(pool: Pool, shopId: string, id: string, shipped: Preset[] = listPresets()): Promise<boolean> {
  const shop = await getShop(pool, shopId);
  if (!shop || !presetUpdates(shop.presets, shipped).some((u) => u.id === id)) return false;
  await setShopPresets(pool, shopId, { ...shop.presets, [id]: shipped.find((p) => p.id === id) });
  return true;
}

/** The counters a preset's update would change. */
export async function countersUsing(pool: Pool, shopId: string, id: string): Promise<string[]> {
  const shop = await getShop(pool, shopId);
  return (await listKiosks(pool, shopId)).filter((k) => (k.settings.preset ?? shop?.settings.preset) === id).map((k) => k.name);
}
