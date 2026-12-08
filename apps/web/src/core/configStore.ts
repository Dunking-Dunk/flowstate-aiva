import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { mirrorAudit, mirrorSettings } from "@/modules/postgres/mirror";
import { createRegistry } from "./builtins";
import { ConfigError, LangSchema, deepMerge, loadConfig, parseConfig, withLivePack, type AppConfig } from "./config";
import { DATA_DIR, TENANT_CONFIG } from "./paths";
import { VerticalSchema } from "./verticals";

/**
 * Editing the settings from the admin (PLAN 8, T1.10). Only these keys can be changed here; an edit
 * is checked exactly like the committed file (strict keys, ranges, module rules) BEFORE anything is
 * written, so a bad value is refused and the kiosk keeps running on what it had. Changes go to
 * `data/config.override.json` (never committed) and apply from the next customer. Server-side only.
 */
export const ConfigPatchSchema = z.strictObject({
  activePack: VerticalSchema.optional(),
  languages: z.array(LangSchema).min(1).optional(),
  turnMode: z.enum(["manual", "stt"]).optional(),
  handsFree: z.boolean().optional(),
  camera: z.boolean().optional(),
  kioskStation: z.string().min(1).optional(),
  speech: z
    .strictObject({ hearing: z.enum(["auto", "deepgram", "sarvam"]), voice: z.enum(["auto", "sarvam", "deepgram"]) })
    .partial()
    .optional(),
  roles: z
    .record(VerticalSchema, z.strictObject({ prompt: z.string().trim().max(800).optional(), web: z.boolean().optional() }))
    .optional(),
  saveConversations: z.boolean().optional(),
  thresholds: z
    .strictObject({
      sttConfidence: z.number().min(0).max(1),
      repromptMs: z.number().int().positive(),
      resetMs: z.number().int().positive(),
      maxQuestions: z.number().int().min(1).max(10),
    })
    .partial()
    .optional(),
  modules: z
    .record(z.string(), z.strictObject({ enabled: z.union([z.boolean(), z.literal("auto")]) }))
    .optional(),
});
export type ConfigPatch = z.infer<typeof ConfigPatchSchema>;

const files = () => ({
  base: TENANT_CONFIG,
  override: path.join(DATA_DIR, "config.override.json"),
  audit: path.join(DATA_DIR, "config.audit.jsonl"),
});

function readJson(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {};
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {}; // a broken file is replaced by the next save; loadConfig already ignores it
  }
}

/** Paths in the patch, for the audit line: names only, never values. Module ids contain dots, so they are kept whole. */
function pathsOf(obj: unknown, prefix = "", depth = 0): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) =>
    prefix === "modules" ? [`modules[${k}]`] : pathsOf(v, prefix ? `${prefix}.${k}` : k, depth + 1),
  );
}

function audit(what: string, keys: string[], by?: string): void {
  mirrorAudit("config", what, null, { keys }, undefined, by);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(files().audit, JSON.stringify({ ts: Date.now(), what, keys, ...(by ? { by } : {}) }) + "\n", "utf8");
  } catch (err) {
    console.error(`Could not write the settings audit: ${(err as Error).message}`);
  }
}

/** What the settings are now, and whether anything is overridden. */
export function currentConfig(): { config: AppConfig; overridden: boolean } {
  const registry = createRegistry();
  const config = loadConfig(undefined, undefined, (c) => void registry.resolve(c));
  return { config, overridden: fs.existsSync(files().override) };
}

/**
 * Validates and saves a change. Throws ConfigError with a readable reason and writes nothing when
 * the result would not be a valid configuration.
 */
export function saveConfigPatch(input: unknown, by?: string): AppConfig {
  const parsed = ConfigPatchSchema.safeParse(input);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  const patch = parsed.data;
  const { base, override } = files();

  const nextOverride = deepMerge(readJson(override), patch) as Record<string, unknown>;
  const effective = parseConfig(deepMerge(readJson(base), nextOverride), "the new settings");
  createRegistry().resolve(effective); // module rules, e.g. a module that needs another one on

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${override}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(nextOverride, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, override); // a half-written file can never be read
  audit("changed", pathsOf(patch), by);
  mirrorSettings("changed", pathsOf(patch), nextOverride, undefined, by);
  return withLivePack(effective, nextOverride);
}

/** Back to the committed defaults. */
export function resetConfig(by?: string): AppConfig {
  const { override } = files();
  if (fs.existsSync(override)) fs.rmSync(override);
  audit("reset", [], by);
  mirrorSettings("reset", [], {}, undefined, by);
  return currentConfig().config;
}
