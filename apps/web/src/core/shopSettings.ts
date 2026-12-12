import { z } from "zod";
import { DataSettingsSchema } from "./dataPolicy";
import { PersonaSchema } from "./persona";
import { AgentSettingsSchema } from "./agentPrompt";
import { ToolsSettingsSchema } from "./customTools";
import { LangSchema } from "./config";
import { PresetIdSchema, NotesSchema, PaymentSchema, SellingSchema, StagesSchema } from "./presets";
import { VerticalSchema } from "./verticals";

/**
 * What a shop (or one of its kiosks) may choose for itself. A shop manager can set exactly these keys, each inside a safe range; anything else is refused with the
 * key named, so a typo or an attempt to reach a setting that is ours fails loudly. The platform admin can also set the speech, the model switches and the
 * modules for a shop (they cost us money or change what runs). Never here: the active pack (a kiosk has its own), the live pack, keys.
 * A vertical template's `defaults.json` is checked against the shop schema as well.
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

/** What the platform admin may set for a shop: the above, and what the shop manager never sees. */
export const PlatformShopSettingsSchema = ShopSettingsSchema.extend({
  /** How the assistant is worded for this shop, and which tools it has. Our team sets these; a shop manager never sees them (docs/AGENT-CONFIG-PLAN.md 2.1). */
  agent: AgentSettingsSchema.optional(),
  persona: PersonaSchema.optional(),
  data: DataSettingsSchema.optional(),
  tools: ToolsSettingsSchema.optional(),
  turnMode: z.enum(["manual", "stt"]).optional(),
  speech: z.strictObject({ hearing: z.enum(["auto", "deepgram", "sarvam"]), voice: z.enum(["auto", "sarvam", "deepgram"]) }).partial().optional(),
  modules: z.record(z.string(), z.strictObject({ enabled: z.union([z.boolean(), z.literal("auto")]) })).optional(),
});

export type SettingsActor = "platform_admin" | "shop_manager";
export const settingsSchemaFor = (actor: SettingsActor) => (actor === "platform_admin" ? PlatformShopSettingsSchema : ShopSettingsSchema);
