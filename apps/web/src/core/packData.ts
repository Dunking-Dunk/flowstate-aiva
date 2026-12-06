import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SlotsFileSchema, slotsFileFor, type SlotsFile } from "@/nlu";
import { CatalogFileSchema, CatalogItemSchema, type CatalogFile } from "@/modules/catalog/schema";
import { ConfigError } from "./config";
import { mirrorAudit, mirrorCatalog } from "@/modules/postgres/mirror";
import { DATA_DIR, PACKS_DIR, packOverridePath } from "./paths";
import { isVertical } from "./verticals";

/**
 * What the store sells and where it goes, edited from the admin. The shipped files in `packs/` are never
 * changed: an edited copy is written to `data/packs/<pack>/` (kept across updates, never committed) and
 * used instead. Every save checks the WHOLE file with the same rules the app loads it with, so a bad
 * edit is refused with a reason and the running app keeps what it had. Server-side only.
 */
/** A pack is a vertical (a folder of packs/vertical, see verticals.ts): the list is read from the disk, not typed here. */
export type PackId = string;
export const isPack = (v: unknown): v is PackId => isVertical(v);

const shipped = (pack: string, file: string) => path.join(PACKS_DIR, "vertical", pack, file);
const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));

function writeAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file); // a half-written file can never be read
}

function audit(what: string, pack: string, detail: string, by?: string): void {
  mirrorAudit("pack", what, pack, { detail }, undefined, by);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(path.join(DATA_DIR, "pack.audit.jsonl"), JSON.stringify({ ts: Date.now(), what, pack, detail }) + "\n", "utf8");
  } catch (err) {
    console.error(`Could not write the pack audit: ${(err as Error).message}`);
  }
}

const fail = (e: z.ZodError): never => {
  throw new ConfigError(z.prettifyError(e));
};

// --- catalog (what is sold, and its price) ---------------------------------------------------------

export function readCatalog(pack: PackId): { file: CatalogFile; edited: boolean } {
  const edited = packOverridePath(pack, "catalog.json");
  const useEdited = fs.existsSync(edited);
  const parsed = CatalogFileSchema.safeParse(readJson(useEdited ? edited : shipped(pack, "catalog.json")));
  if (!parsed.success) return fail(parsed.error);
  return { file: parsed.data, edited: useEdited };
}

function saveCatalog(pack: PackId, file: CatalogFile): CatalogFile {
  const parsed = CatalogFileSchema.safeParse(file);
  if (!parsed.success) return fail(parsed.error);
  writeAtomic(packOverridePath(pack, "catalog.json"), parsed.data);
  mirrorCatalog(parsed.data); // the database's copy (a no-op without DATABASE_URL)
  return parsed.data;
}

/** Add an item, or change the one with the same id. */
export function saveCatalogItem(pack: PackId, input: unknown, by?: string): CatalogFile {
  const item = CatalogItemSchema.safeParse(input);
  if (!item.success) return fail(item.error);
  const { file } = readCatalog(pack);
  const exists = file.items.some((i) => i.id === item.data.id);
  const items = exists ? file.items.map((i) => (i.id === item.data.id ? item.data : i)) : [...file.items, item.data];
  const saved = saveCatalog(pack, { ...file, items });
  audit(exists ? "item.changed" : "item.added", pack, item.data.id, by);
  return saved;
}

/** Ids the pack's add-on rules point at: removing one would leave the rule offering nothing. */
export function upsellItems(pack: PackId): Set<string> {
  const used = new Set<string>();
  try {
    const raw = readJson(shipped(pack, "upsell.json")) as { offers?: { item?: string; when?: { chosen?: string[] } }[] };
    for (const o of raw.offers ?? []) {
      if (o.item) used.add(o.item);
      for (const c of o.when?.chosen ?? []) used.add(c);
    }
  } catch {
    // no add-on rules
  }
  return used;
}

export function deleteCatalogItem(pack: PackId, id: string, by?: string): CatalogFile {
  const { file } = readCatalog(pack);
  if (!file.items.some((i) => i.id === id)) throw new ConfigError(`There is no item "${id}".`);
  if (upsellItems(pack).has(id)) {
    throw new ConfigError(`"${id}" is used by this pack's add-on offer. Mark it out of stock instead of deleting it.`);
  }
  const saved = saveCatalog(pack, { ...file, items: file.items.filter((i) => i.id !== id) });
  audit("item.deleted", pack, id, by);
  return saved;
}

export function resetCatalog(pack: PackId, by?: string): CatalogFile {
  fs.rmSync(packOverridePath(pack, "catalog.json"), { force: true });
  audit("catalog.reset", pack, "", by);
  const file = readCatalog(pack).file;
  mirrorCatalog(file);
  return file;
}

// --- places and choices (where to go, what it is for) ---------------------------------------------

export const PlaceInputSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+([-_][a-z0-9]+)*$/, "use lowercase words joined by '-' or '_'"),
  label: z.string().trim().min(1, "a name is needed"),
  names: z.record(z.string(), z.string().trim()).optional(),
  aliases: z.array(z.string().trim().min(1)).default([]),
  confidence: z.number().min(0).max(1).optional(),
  /** Not open yet (a station still being built): understood, never sold. The admin does not set this; saving keeps it as it was. */
  closed: z.boolean().optional(),
});
export type PlaceInput = z.infer<typeof PlaceInputSchema>;

type RawSlots = { pack?: string; slots: Record<string, { type: string; values?: PlaceInput[] } & Record<string, unknown>> };

function readSlotsRaw(pack: PackId): { raw: RawSlots; edited: boolean } {
  const file = slotsFileFor(pack);
  return { raw: readJson(file) as RawSlots, edited: file !== shipped(pack, "slots.json") };
}

/** The slots that have a list of names (stations, choices), for the admin to show. */
export function readPlaces(pack: PackId): {
  edited: boolean;
  groups: { slot: string; type: string; title: string; values: PlaceInput[] }[];
} {
  const { raw, edited } = readSlotsRaw(pack);
  const parsed = SlotsFileSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error);
  const file: SlotsFile = parsed.data;
  return {
    edited,
    groups: Object.entries(file.slots)
      .filter(([, s]) => s.type === "entity" || s.type === "choice")
      .map(([slot, s]) => ({
        slot,
        type: s.type,
        title: ("chip" in s && s.chip?.label.en) || slot,
        values: (s as { values: PlaceInput[] }).values.map((v) => ({ ...v, aliases: v.aliases ?? [] })),
      })),
  };
}

/** What a customer can say for each detail, for the assistant's tools: the ids it may set (not closed ones), the sizes allowed, the minimum budget. */
export function readDetails(pack: PackId): Record<string, { type: string; values?: string[]; allowed?: number[]; min?: number; max?: number; unit?: string }> {
  const parsed = SlotsFileSchema.safeParse(readSlotsRaw(pack).raw);
  if (!parsed.success) return fail(parsed.error);
  return Object.fromEntries(
    Object.entries(parsed.data.slots).map(([slot, s]) => [
      slot,
      s.type === "entity" || s.type === "choice"
        ? { type: s.type, values: s.values.filter((v) => !v.closed).map((v) => v.id) }
        : {
            type: s.type,
            ...("allowed" in s && s.allowed ? { allowed: s.allowed } : {}),
            ...("min" in s ? { min: s.min } : {}),
            ...("max" in s ? { max: s.max } : {}),
            ...("unit" in s ? { unit: s.unit } : {}),
          },
    ]),
  );
}

function saveSlotsRaw(pack: PackId, raw: RawSlots): void {
  const parsed = SlotsFileSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error);
  writeAtomic(packOverridePath(pack, "slots.json"), raw);
}

function listOf(raw: RawSlots, slot: string): PlaceInput[] {
  const s = raw.slots[slot];
  if (!s || !Array.isArray(s.values)) throw new ConfigError(`"${slot}" is not a list of names.`);
  return s.values;
}

export function savePlace(pack: PackId, slot: string, input: unknown, by?: string): void {
  const place = PlaceInputSchema.safeParse(input);
  if (!place.success) return fail(place.error);
  const { raw } = readSlotsRaw(pack);
  const list = listOf(raw, slot);
  const clean: PlaceInput = {
    ...place.data,
    names: Object.fromEntries(Object.entries(place.data.names ?? {}).filter(([, v]) => v !== "")),
  };
  if (Object.keys(clean.names ?? {}).length === 0) delete clean.names;
  const i = list.findIndex((v) => v.id === clean.id);
  if (i >= 0 && list[i].closed) clean.closed = true; // a station that is not open yet stays so when its names are edited
  else delete clean.closed;
  if (i >= 0) list[i] = clean;
  else list.push(clean);
  saveSlotsRaw(pack, raw);
  audit(i >= 0 ? "place.changed" : "place.added", pack, `${slot}/${clean.id}`, by);
}

export function deletePlace(pack: PackId, slot: string, id: string, by?: string): void {
  const { raw } = readSlotsRaw(pack);
  const list = listOf(raw, slot);
  if (!list.some((v) => v.id === id)) throw new ConfigError(`There is no "${id}" in "${slot}".`);
  if (list.length === 1) throw new ConfigError("The last one cannot be removed: customers need at least one to choose from.");
  raw.slots[slot].values = list.filter((v) => v.id !== id);
  saveSlotsRaw(pack, raw);
  audit("place.deleted", pack, `${slot}/${id}`, by);
}

export function resetPlaces(pack: PackId, by?: string): void {
  fs.rmSync(packOverridePath(pack, "slots.json"), { force: true });
  audit("places.reset", pack, "", by);
}
