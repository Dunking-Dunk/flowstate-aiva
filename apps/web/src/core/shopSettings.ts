import { z } from "zod";
import { DataSettingsSchema } from "./dataPolicy";
import { BrandSchema } from "./brand";
import { PersonaSchema } from "./persona";
import { AgentSettingsSchema } from "./agentPrompt";
import { ToolsSettingsSchema } from "./customTools";
import { LangSchema } from "./config";
import { PresetIdSchema, NotesSchema, PaymentSchema, SellingSchema, StagesSchema } from "./presets";
import { VerticalSchema } from "./verticals";

/**
 * Everything a shop (or one of its kiosks) can be set to by the platform team: each key inside a safe range. What a shop MANAGER may set is the narrower
 * `ManagerSettingsSchema` below. A vertical template's `defaults.json` and every stored layer are checked against this one. Never here: the active pack (a kiosk
 * has its own), the live pack, keys.
 */
export const ShopSettingsSchema = z.strictObject({
  languages: z.array(LangSchema).min(1),
  handsFree: z.boolean(),
  /** Camera presence: greet a customer who stops, reset when they leave. */
  camera: z.boolean(),
  saveConversations: z.boolean(),
  /** How this counter sells (packs/presets), and the switches changed from it. */
  preset: PresetIdSchema,
  /** "online": the customer pays on the screen (Stripe when its key is set, else the demo). "counter": staff take the money. */
  payment: PaymentSchema.optional(),
  stages: StagesSchema.optional(),
  notes: NotesSchema.optional(),
  alsoSells: z.union([z.literal("none"), VerticalSchema]).optional(),
  tone: z.string().max(400).optional(),
  note: z.string().max(200).optional(),
  selling: SellingSchema,
  /** Where this counter stands (a metro station id): the guide gives routes and fares from here. */
  kioskStation: z.string().trim().min(1).max(60),
  /** How the assistant sounds for each vertical in this shop (manner only: facts, prices and the guard are code). */
  roles: z.record(VerticalSchema, z.strictObject({ prompt: z.string().trim().max(800).optional(), web: z.boolean().optional() })),
  /** Timings and the confidence below which the kiosk asks again. The ranges keep a kiosk usable whatever is typed. */
  thresholds: z
    .strictObject({
      sttConfidence: z.number().min(0.4).max(0.95),
      repromptMs: z.number().int().min(3_000).max(60_000),
      resetMs: z.number().int().min(10_000).max(300_000),
      maxQuestions: z.number().int().min(1).max(5),
    })
    .partial(),
}).partial();
export type ShopSettings = z.infer<typeof ShopSettingsSchema>;

/**
 * What `packs/vertical/<v>/defaults.json` may set: a shop's settings, and how a shop of this type starts out for Persona and Data. A pack never says where orders
 * are sent: that address, number or mailbox is one shop's own.
 */
export const PackDefaultsSchema = ShopSettingsSchema.extend({ persona: PersonaSchema.optional(), data: DataSettingsSchema.omit({ webhook: true }).optional() });

/**
 * The keys that are technical: how the assistant sells, words and times itself. Our team sets them (docs/AGENT-CONFIG-PLAN.md 2.1); a shop manager is refused them
 * by name, and cannot reset or restore them either. Of `stages` only `receipt` (where the receipt may go) stays with the manager.
 */
export const TECHNICAL_KEYS = ["thresholds", "roles", "notes", "selling", "preset", "persona", "brand"] as const;

/**
 * What a shop manager may set: the plain-word choices of a shop. Anything else is refused with the key named, so a typo or an attempt to reach a setting that is
 * ours fails loudly. Kept: languages, hands-free, camera, saving conversations, how customers pay, the receipt channels, a second service at the counter, a short
 * note, the tone line and the station the counter stands at (where it physically is).
 */
export const ManagerSettingsSchema = ShopSettingsSchema.omit({ thresholds: true, roles: true, notes: true, selling: true, preset: true, stages: true }).extend({
  stages: z.strictObject({ receipt: StagesSchema.shape.receipt }).optional(),
});
/** True for a settings path (as the counter form names them, "stages.receipt.qr") that a shop manager may change or hand back. */
export const managerMay = (path: string): boolean => {
  const [top, second] = path.split(".");
  return top === "stages" ? second === "receipt" : !(TECHNICAL_KEYS as readonly string[]).includes(top);
};

/** What the platform admin may set for a shop: the above, and what the shop manager never sees. */
export const PlatformShopSettingsSchema = ShopSettingsSchema.extend({
  /** How the assistant is worded for this shop, and which tools it has. Our team sets these; a shop manager never sees them (docs/AGENT-CONFIG-PLAN.md 2.1). */
  agent: AgentSettingsSchema.optional(),
  persona: PersonaSchema.optional(),
  brand: BrandSchema.optional(),
  data: DataSettingsSchema.optional(),
  tools: ToolsSettingsSchema.optional(),
  turnMode: z.enum(["manual", "stt"]).optional(),
  speech: z.strictObject({ hearing: z.enum(["auto", "deepgram", "sarvam"]), voice: z.enum(["auto", "sarvam", "deepgram"]) }).partial().optional(),
  modules: z.record(z.string(), z.strictObject({ enabled: z.union([z.boolean(), z.literal("auto")]) })).optional(),
});

export type SettingsActor = "platform_admin" | "shop_manager";
export const settingsSchemaFor = (actor: SettingsActor) => (actor === "platform_admin" ? PlatformShopSettingsSchema : ManagerSettingsSchema);
