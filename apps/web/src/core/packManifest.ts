import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AppConfig } from "./config";
import type { PackId } from "./packData";
import { listVerticals } from "./verticals";
import { PACKS_DIR } from "./paths";
import { notesFor, presetOf, sellingFor, stagesFor, type Notes } from "./presets";
import { agentVoice, personaLines, type AgentVoice } from "./persona";
import { composePrompt } from "./agentPrompt";
import { declarationOf, liveTools, type AgentToolDeclaration } from "./customTools";

/**
 * A pack is an add-on: its data (flow, slots, catalog, replies) plus `pack.json`, which says what kind of assistant it is. The manifest holds
 * the assistant's default role prompt (its manner, editable in the admin), where it works, and the tools it may use. The prompt is STYLE only:
 * every fact, price and the safety guard are code, so no prompt can make the assistant say something the store did not decide.
 * Server-side only.
 */
export const TOOLS = ["guide", "nearest", "screen", "advise", "explain"] as const;
export type Tool = (typeof TOOLS)[number];

const ManifestSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  /** The version of the template. A shop remembers the version it started from or last caught up with, and is offered the newer one. Starts at 1. */
  version: z.number().int().min(1).optional(),
  role: z.enum(["guide", "sales"]),
  place: z.string().min(1),
  summary: z.string().min(1),
  prompt: z.string().min(1).max(800),
  tools: z.array(z.enum(TOOLS)),
  /** Websites a sales agent may quote when it explains a term. Only these count as a source. */
  web: z.strictObject({ sources: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).min(1) }).optional(),
});
export type PackManifest = z.infer<typeof ManifestSchema>;

export function readManifest(pack: PackId): PackManifest {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(PACKS_DIR, "vertical", pack, "pack.json"), "utf8").replace(/^﻿/, ""));
  return ManifestSchema.parse(raw);
}

/** The version of a vertical's template as shipped. */
export const templateVersionOf = (vertical: PackId): number => readManifest(vertical).version ?? 1;

export const readManifests = (): PackManifest[] => listVerticals().map(readManifest);

/** What the assistant is like for this store right now: the manifest, with the admin's prompt and web switch applied. */
export interface EffectiveRole {
  pack: PackId;
  name: string;
  role: PackManifest["role"];
  place: string;
  prompt: string;
  tools: Tool[];
  web: { enabled: boolean; sources: string[] };
  /** Whether it offers add-ons on its own. */
  upsell: boolean;
  /** "skip": show products without asking about them first. */
  needs: "ask" | "skip";
  /** Told to the assistant for one point of the sale: finding what they need, offering an add-on. */
  notes: Notes;
  /** The shop's own tools, as the model is told of them: how to call each, never where it goes or which secret it uses. */
  customTools: AgentToolDeclaration[];
  /** The voice this shop chose for the assistant (empty when it takes the standard one). */
  voice: AgentVoice;
}

export function effectiveRole(pack: PackId, config: AppConfig): EffectiveRole {
  const m = readManifest(pack);
  const over = config.roles?.[pack];
  const sources = m.web?.sources ?? [];
  const preset = presetOf(config, pack);
  // The manner is built up: the catalogue type's, then the preset's, then the shop's tone, then the counter's note. All of it is wording only.
  const standard = [
    m.prompt,
    preset && `How this counter sells (where it differs from the above, follow this): ${preset.manner}`,
    config.tone?.trim() && `The shop's tone: ${config.tone.trim()}`,
    config.note?.trim() && `About this counter: ${config.note.trim()}`,
  ].filter(Boolean).join("\n\n");
  const explainOff = config.tools?.off?.includes("explain") === true;
  return {
    pack,
    name: m.name,
    role: m.role,
    place: m.place,
    prompt: composePrompt(over?.prompt?.trim() ? over.prompt.trim() : standard, config.agent?.sections, personaLines(config.persona)),
    upsell: sellingFor(config, pack).upsell !== false,
    needs: stagesFor(config, pack).needs ?? "ask",
    notes: notesFor(config, pack),
    tools: m.tools.filter((t) => t !== "explain" || (sources.length > 0 && over?.web !== false && !explainOff)),
    web: { enabled: sources.length > 0 && over?.web !== false && !explainOff, sources },
    customTools: liveTools(config.tools).map(declarationOf),
    voice: agentVoice(config.persona),
  };
}
