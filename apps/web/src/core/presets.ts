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

/** The stages of a sale a counter may change (docs/MARKET-KIOSK-PLAN.md section 5). Confirmation is not one of them: it is never skipped. */
export const StagesSchema = z
  .strictObject({
    /** "ask": find out what they need first. "skip": show products straight away (only where the catalogue type holds several products). */
    needs: z.enum(["ask", "skip"]),
    /** How many products are shown at once. */
    cards: z.number().int().min(1).max(4),
    compare: z.boolean(),
    /** Add-on offers in one visit; 0 means as many as the catalogue type makes. */
    offers: z.number().int().min(0).max(5),
    /** Where this counter's receipts can go. A channel also needs its keys on the server. */
    /** "print": the receipt prints by itself (a thermal printer set as the browser's printer). */
    receipt: z.strictObject({ qr: z.boolean(), whatsapp: z.boolean(), email: z.boolean(), sms: z.boolean(), print: z.boolean() }).partial(),
  })
  .partial();
export type Stages = z.infer<typeof StagesSchema>;

/** Told to the assistant only at that point of a sale. Wording and emphasis, never prices or offers. */
export const NotesSchema = z.strictObject({ finding: z.string().max(200), offering: z.string().max(200) }).partial();
export type Notes = z.infer<typeof NotesSchema>;

export const PaymentSchema = z.enum(["online", "counter", "none"]);

export const PresetSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  /** Raised when the preset is improved: shops that chose an older one are offered the update (core/presetUpdates.ts). */
  version: z.number().int().min(1).default(1),
  name: z.string().min(1),
  summary: z.string().min(1),
  manner: z.string().min(1).max(400),
  /** The catalogue types it fits. */
  packs: z.array(z.string()).min(1),
  selling: z.strictObject(switches),
  stages: StagesSchema.optional(),
  notes: NotesSchema.optional(),
  /** "none": nothing is paid (an office pantry). A counter's own choice wins. */
  payment: PaymentSchema.optional(),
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

/**
 * The preset in force for a counter of this catalogue type: none when it says "standard", nothing, or a preset that does not fit it. `presetCopy` is the
 * version the shop chose; without one it is the shipped file.
 */
export const presetOf = (config: { preset?: string; presetCopy?: Preset }, pack: string): Preset | undefined => {
  const copy = config.presetCopy;
  return copy && copy.id === config.preset && copy.packs.includes(pack) ? copy : presetsFor(pack).find((p) => p.id === config.preset);
};

/** What a counter does differently from its catalogue type: the preset's switches, then the counter's own. Only what is set. */
type Chosen = { preset?: string; presetCopy?: Preset };
export const sellingFor = (config: Chosen & { selling?: Selling }, pack: string): Selling => ({ ...presetOf(config, pack)?.selling, ...config.selling });

export const stagesFor = (config: Chosen & { stages?: Stages }, pack: string): Stages => {
  const own = presetOf(config, pack)?.stages;
  return { ...own, ...config.stages, receipt: { ...own?.receipt, ...config.stages?.receipt } };
};
export const notesFor = (config: Chosen & { notes?: Notes }, pack: string): Notes => ({ ...presetOf(config, pack)?.notes, ...config.notes });
export const paymentFor = (config: Chosen & { payment?: z.infer<typeof PaymentSchema> }, pack: string) => config.payment ?? presetOf(config, pack)?.payment ?? "online";

export const PresetIdSchema = z.string().max(60).refine((id) => id === STANDARD || listPresets().some((p) => p.id === id), "there is no such preset");
