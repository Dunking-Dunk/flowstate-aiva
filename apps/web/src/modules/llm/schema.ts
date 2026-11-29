import { z } from "zod";
import type { SlotsFile, SlotUpdate } from "@/nlu";

/**
 * What the model may return, and how it is checked (PLAN 6.5). The model only EXTRACTS: it never
 * speaks to the customer, never states a price, and cannot say yes or no (a "yes" that pays must be
 * a clear one, heard by the rules). Everything it returns is validated here before the engine sees it.
 */

/**
 * Intents the model may report. Yes and no are deliberately absent; "choose" needs an ordinal the rules read.
 * "restart" is absent too: it throws away the customer's order, and in a real run Gemini read vague words
 * ("kuch aur", "phir kuch") as "start over". Only the rules' clear phrases and the Start over button restart.
 */
export const LLM_INTENTS = ["none", "staff", "compare", "repeat", "ask_price"] as const;
export type LlmIntent = Exclude<(typeof LLM_INTENTS)[number], "none">;

/** A model's own confidence is capped here: the rules' 0.95 is worth more than a model's 0.99. */
export const LLM_CONFIDENCE_CAP = 0.85;

type Json = Record<string, unknown>;

/** JSON Schema for the model's reply: one nullable field per slot, an intent, a confidence. Strict-mode friendly. */
export function buildSchema(file: SlotsFile): Json {
  const slotProps: Record<string, Json> = {};
  for (const [name, spec] of Object.entries(file.slots)) {
    slotProps[name] =
      spec.type === "entity" || spec.type === "choice"
        ? { type: ["string", "null"], enum: [...spec.values.map((v) => v.id), null] }
        : { type: ["number", "null"] };
  }
  return {
    type: "object",
    additionalProperties: false,
    required: ["slots", "intent", "confidence"],
    properties: {
      slots: { type: "object", additionalProperties: false, required: Object.keys(slotProps), properties: slotProps },
      intent: { type: "string", enum: [...LLM_INTENTS] },
      confidence: { type: "number" },
    },
  };
}

/** Gemini's response schema is an OpenAPI subset: upper-case types, `nullable`, no `additionalProperties`. */
export function toGeminiSchema(schema: Json): Json {
  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert);
    if (node === null || typeof node !== "object") return node;
    const src = node as Json;
    const out: Json = {};
    for (const [k, v] of Object.entries(src)) {
      if (k === "additionalProperties") continue;
      if (k === "type" && Array.isArray(v)) {
        const types = v.filter((t) => t !== "null") as string[];
        out.type = String(types[0] ?? "string").toUpperCase();
        if (v.includes("null")) out.nullable = true;
      } else if (k === "type" && typeof v === "string") {
        out.type = v.toUpperCase();
      } else if (k === "enum" && Array.isArray(v)) {
        out.enum = v.filter((x) => x !== null);
      } else {
        out[k] = convert(v);
      }
    }
    return out;
  };
  return convert(schema) as Json;
}

const OutputSchema = z.object({
  slots: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).default({}),
  intent: z.enum(LLM_INTENTS).default("none"),
  confidence: z.number().default(0),
});

export interface Extraction {
  slots: Record<string, string | number>;
  intent?: LlmIntent;
  /** 0 to 1, clamped (before the cap). */
  confidence: number;
  /** Slot names the model returned that were rejected (unknown slot, unknown name, number not said). */
  dropped: string[];
}

/**
 * Checks the model's reply against the pack. Returns null when it is not the expected shape.
 *  - unknown slots and names that are not in `slots.json` are dropped;
 *  - a number is kept only if the customer actually said it (`numbersInText`) and it is possible for
 *    that slot: this is how a price-like value the model invented never reaches the engine.
 */
export function validateExtraction(raw: unknown, file: SlotsFile, numbersInText: number[]): Extraction | null {
  const parsed = OutputSchema.safeParse(raw);
  if (!parsed.success) return null;
  const slots: Record<string, string | number> = {};
  const dropped: string[] = [];

  for (const [name, value] of Object.entries(parsed.data.slots)) {
    if (value === null) continue;
    const spec = file.slots[name];
    if (!spec) {
      dropped.push(name);
      continue;
    }
    if (spec.type === "entity" || spec.type === "choice") {
      const id = String(value);
      if (spec.values.some((v) => v.id === id)) slots[name] = id;
      else dropped.push(name);
      continue;
    }
    const n = typeof value === "number" ? value : Number(value);
    const said = Number.isFinite(n) && numbersInText.some((x) => Math.abs(x - n) < 1e-9);
    const possible =
      spec.type === "count" ? Number.isInteger(n) && n >= 1
      : spec.type === "money" ? n >= spec.min
      : n > 0;
    if (said && possible) slots[name] = n;
    else dropped.push(name);
  }

  return {
    slots,
    ...(parsed.data.intent !== "none" ? { intent: parsed.data.intent } : {}),
    confidence: Math.min(1, Math.max(0, parsed.data.confidence)),
    dropped,
  };
}

/**
 * Turns a validated extraction into the same updates the rules produce, so the engine treats them alike:
 * capped confidence, a lower one for unusual values (the engine then offers the nearest sensible ones),
 * and `reason` saying a model read it.
 */
export function extractionToUpdates(
  extraction: Extraction,
  file: SlotsFile,
  current: Record<string, { value: unknown } | undefined> = {},
): SlotUpdate[] {
  const base = Math.min(extraction.confidence, LLM_CONFIDENCE_CAP);
  const updates: SlotUpdate[] = [];
  for (const [slot, spec] of Object.entries(file.slots)) {
    const value = extraction.slots[slot];
    if (value === undefined) continue;
    let confidence = base;
    let reason = "understood by the language model";
    if (typeof value === "number") {
      const odd =
        (spec.type === "count" && value > spec.max) ||
        (spec.type === "number" && spec.allowed !== undefined && !spec.allowed.includes(value));
      if (odd) {
        confidence = Math.min(base, 0.6);
        reason = "unusual value (language model)";
      }
    }
    const from = current[slot]?.value as string | number | undefined;
    const label =
      spec.type === "entity" || spec.type === "choice"
        ? (spec.values.find((v) => v.id === value)?.label ?? String(value))
        : String(value);
    if (from === value) continue;
    updates.push({
      slot, value, label,
      confidence: Math.round(confidence * 100) / 100,
      parserConfidence: Math.round(confidence * 100) / 100,
      kind: from !== undefined ? "corrected" : "filled",
      ...(from !== undefined ? { from } : {}),
      reason,
    });
  }
  return updates;
}
