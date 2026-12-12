import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DataSettingsSchema } from "./dataPolicy";
import { BrandSchema } from "./brand";
import { PersonaSchema } from "./persona";
import { AgentSettingsSchema } from "./agentPrompt";
import { ToolsSettingsSchema } from "./customTools";
import { hasLiveKeys } from "./modes";
import { NotesSchema, PaymentSchema, SellingSchema, StagesSchema, PresetSchema } from "./presets";
import { VerticalSchema } from "./verticals";
import { DATA_DIR, TENANT_CONFIG } from "./paths";

/**
 * Tenant configuration (PLAN 4.6). Server-side only.
 * tenant.config.json is merged with data/config.override.json (written by the admin, never
 * committed). Strict objects, so a misspelt key fails loudly instead of being ignored.
 */
export const LangSchema = z.enum(["en", "hi", "hinglish", "ta", "thanglish"]);

export const ConfigSchema = z.strictObject({
  tenant: z.string().min(1),
  activePack: VerticalSchema,
  /** The store that opens instead of activePack when the live voice keys are all set, unless one was picked in the admin. */
  livePack: VerticalSchema.optional(),
  languages: z.array(LangSchema).min(1),
  turnMode: z.enum(["manual", "stt"]).default("manual"),
  /** After the first tap the kiosk keeps listening between answers, so the customer just talks. */
  handsFree: z.boolean().default(true),
  /** The kiosk watches its camera, in the browser only, to greet a customer who stops and to reset when they leave. Off unless a store turns it on. */
  camera: z.boolean().default(false),
  /**
   * Tier 1 speech providers, Sarvam for both by default (built for Indian languages; it detects the language itself, which Auto needs, and
   * one voice speaks every language). hearing: sarvam | deepgram | auto (Deepgram for English, Sarvam for the Indian languages).
   * voice: sarvam | deepgram (English only) | auto (Deepgram for English, Sarvam for Hindi and Tamil).
   * Each falls back to the other provider when a key is missing.
   */
  speech: z
    .strictObject({
      hearing: z.enum(["auto", "deepgram", "sarvam"]).default("sarvam"),
      voice: z.enum(["auto", "sarvam", "deepgram"]).default("sarvam"),
    })
    .default({ hearing: "sarvam", voice: "sarvam" }),
  /** How this counter sells (packs/presets) and the switches changed from it; set on a shop or a counter. */
  preset: z.string().optional(),
  /** The version of that preset the shop chose; filled in from the shop's record, never written by hand. */
  presetCopy: PresetSchema.optional(),
  /** A second thing this counter does: its welcome screen offers both. "none" switches off what the level above set. */
  alsoSells: z.string().max(60).optional(),
  selling: SellingSchema.optional(),
  payment: PaymentSchema.optional(),
  stages: StagesSchema.optional(),
  notes: NotesSchema.optional(),
  /** The shop's own tone and a counter's note, added after the preset's manner. */
  tone: z.string().max(400).optional(),
  note: z.string().max(200).optional(),
  /** The station this kiosk stands in (an id from the Chennai Metro dataset): the guide gives routes and fares from here. */
  kioskStation: z.string().min(1).default("central"),
  /**
   * What each store's assistant is like, set in the admin: the role prompt (its manner: warm, consultative, brief) and whether the sales
   * agent may look a term up on trusted websites. Style only: facts, prices and the guard are code and never come from here.
   */
  roles: z
    .record(VerticalSchema, z.strictObject({ prompt: z.string().trim().max(800).optional(), web: z.boolean().optional() }))
    .default({}),
  /** How the assistant of one shop is worded (sections of manner, and lines it says on its own). Set by the platform team per shop; style only. */
  agent: AgentSettingsSchema.optional(),
  persona: PersonaSchema.optional(),
  brand: BrandSchema.optional(),
  data: DataSettingsSchema.optional(),
  /** The shop's own tools (calls to the store's web services) and which optional built-in tools are off. Set by the platform team per shop. */
  tools: ToolsSettingsSchema.optional(),
  /** Keep what customers say (numbers and emails hidden) for the admin's Conversations page. */
  saveConversations: z.boolean().default(true),
  thresholds: z
    .strictObject({
      sttConfidence: z.number().min(0).max(1),
      repromptMs: z.number().int().positive(),
      resetMs: z.number().int().positive(),
      maxQuestions: z.number().int().min(1).max(10),
    })
    .refine((t) => t.resetMs > t.repromptMs, {
      message: "resetMs must be greater than repromptMs",
      path: ["resetMs"],
    }),
  // Loose: each module may carry its own settings, checked by its configSchema.
  modules: z.record(z.string(), z.looseObject({ enabled: z.union([z.boolean(), z.literal("auto")]) })),
});
export type AppConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Objects merge key by key; arrays and plain values are replaced. */
export function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (key === "__proto__") continue;
    out[key] = deepMerge(base[key], value);
  }
  return out;
}

function readJson(file: string): unknown {
  // Some Windows editors add a byte order mark, which JSON.parse rejects.
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
}

export function parseConfig(raw: unknown, source: string): AppConfig {
  const result = ConfigSchema.safeParse(raw);
  if (!result.success) throw new ConfigError(`Invalid config (${source}):\n${z.prettifyError(result.error)}`);
  return result.data;
}

/**
 * With every live voice key set the store opens as `livePack` (the Chennai Metro guide, the best showcase for a Gemini conversation);
 * without them it stays on `activePack`, which needs no key. A store picked in the admin (the override) wins either way.
 */
export function withLivePack(config: AppConfig, override: unknown, env: Record<string, string | undefined> = process.env): AppConfig {
  const picked = isObject(override) && override.activePack !== undefined;
  return config.livePack && !picked && hasLiveKeys(env) ? { ...config, activePack: config.livePack } : config;
}

/** Read on every call, so changes apply to the next session without a restart. */
export function loadConfig(
  configPath: string = TENANT_CONFIG,
  overridePath: string = path.join(DATA_DIR, "config.override.json"),
  /** Extra checks (the module registry) that an override must also pass. Throws when wrong. */
  validate: (config: AppConfig) => void = () => {},
  /** Told why, when the override file exists but is not used. */
  onIgnored: (reason: string) => void = () => {},
): AppConfig {
  let base: unknown;
  try {
    base = readJson(configPath);
  } catch (err) {
    throw new ConfigError(`Cannot read ${configPath}: ${(err as Error).message}`);
  }
  const config = parseConfig(base, configPath);
  validate(config);
  if (!fs.existsSync(overridePath)) return withLivePack(config, undefined);
  try {
    const override = readJson(overridePath);
    const merged = parseConfig(deepMerge(base, override), overridePath);
    validate(merged);
    return withLivePack(merged, override);
  } catch (err) {
    // A broken override must not take the kiosk down: keep the committed config.
    console.error(`Ignoring override: ${(err as Error).message}`);
    onIgnored((err as Error).message);
    return withLivePack(config, undefined);
  }
}
