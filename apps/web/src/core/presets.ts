import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR } from "./paths";

/**
 * Presets: HOW a counter sells, apart from WHAT it sells (the catalogue type in packs/vertical). One file each in packs/presets/ (docs/MARKET-KIOSK-PLAN.md, phase 0).
 * A preset is a manner and three switches. A shop or a counter picks one and may flip any switch; "standard" means the catalogue type's own behaviour.
 * A switch can only take behaviour away or keep it: several products needs a catalogue type that supports it. Server-side only (it reads the disk).
 */
export const STANDARD = "standard";

const switches = {
  /** One order holds several products (only where the catalogue type allows it). */
  severalProducts: z.boolean(),
  /** Offer an add-on after a choice. Off: never offered, still added when asked for. */
  upsell: z.boolean(),
  /** Pictures and the shop's own words about a product on the screen. */
  pictures: z.boolean(),
};
export const SellingSchema = z.strictObject(switches).partial();
export type Selling = z.infer<typeof SellingSchema>;

const PresetSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  name: z.string().min(1),
  summary: z.string().min(1),
  manner: z.string().min(1).max(400),
  /** The catalogue types it fits. */
  packs: z.array(z.string()).min(1),
  selling: z.strictObject(switches),
});
export type Preset = z.infer<typeof PresetSchema>;

let cached: Preset[] | null = null;

export function listPresets(): Preset[] {
  if (cached) return cached;
  const dir = path.join(PACKS_DIR, "presets");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  cached = files.map((f) => PresetSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8").replace(/^﻿/, ""))));
  return cached;
}

export const presetsFor = (pack: string): Preset[] => listPresets().filter((p) => p.packs.includes(pack));

/** The preset in force for a counter of this catalogue type: none when it says "standard", nothing, or a preset that does not fit it. */
export const presetOf = (config: { preset?: string }, pack: string): Preset | undefined => presetsFor(pack).find((p) => p.id === config.preset);

/** What a counter does differently from its catalogue type: the preset's switches, then the counter's own. Only what is set. */
export const sellingFor = (config: { preset?: string; selling?: Selling }, pack: string): Selling => ({ ...presetOf(config, pack)?.selling, ...config.selling });

export const PresetIdSchema = z.string().max(60).refine((id) => id === STANDARD || listPresets().some((p) => p.id === id), "there is no such preset");
