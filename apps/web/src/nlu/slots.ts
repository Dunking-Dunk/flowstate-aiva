import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { existsSync, statSync } from "node:fs";
import { PACKS_DIR, packOverridePath } from "@/core/paths";
import type { BusEvent, InputSource, SlotValue } from "@/core/types";
import { withAliases, type LangData } from "./langdata";
import { findPhrases, hasAny, nextTokens, normalisePhrase, prevTokens, tokenize } from "./match";
import { parseNumbers, type NumberSpan } from "./numbers";
import { normaliseText } from "./text";

/**
 * Slot filler (PLAN 5.4, task 1.3). Reads what the customer said and proposes slot values and
 * corrections; it never decides what happens next (that is the flow, 1.4) and never invents a
 * price (values come only from the pack's `slots.json`). Pure: pass the pack file and language data.
 *
 * A number is claimed by at most one slot, in this order: number-with-unit ("55 inch"), count next
 * to a ticket word ("do ticket"), money near a budget word or scaled ("50 hazaar"), then "the answer
 * to the question I just asked" (`expecting`). Names that contain digits ("Sector 12") are claimed
 * first, so their digits are never read as a passenger count.
 */

// --- pack file ---------------------------------------------------------------------------------

const ValueSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** The name to show in another language, by language code ("hi", "hinglish"). Falls back to `label`. */
  names: z.record(z.string(), z.string()).optional(),
  aliases: z.array(z.string()).default([]),
  /** Understood but not available (a station still being built): the kiosk says so and never takes it as an answer. */
  closed: z.boolean().optional(),
  /** Lower this when the alias is also an ordinary word ("kal" means both yesterday and tomorrow). */
  confidence: z.number().min(0).max(1).optional(),
});

/** How a slot shows on the screen's detail chips. `{value}` is replaced; `formatOne` is used when the value is 1. */
const ChipSchema = z.object({
  label: z.record(z.string(), z.string()),
  format: z.record(z.string(), z.string()).optional(),
  formatOne: z.record(z.string(), z.string()).optional(),
});

const SlotSpecSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("entity"), chip: ChipSchema.optional(), values: z.array(ValueSchema).min(1) }),
  z.object({ type: z.literal("choice"), chip: ChipSchema.optional(), values: z.array(ValueSchema).min(1) }),
  z.object({
    type: z.literal("count"),
    chip: ChipSchema.optional(),
    min: z.number(),
    max: z.number(),
    /** The values to offer as tappable choices after two misses. */
    options: z.array(z.number()).optional(),
    /** A number with no other use is this count ("two cappuccinos"), not only one next to a ticket word. For packs that sell things by the piece. */
    anyNoun: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("number"),
    chip: ChipSchema.optional(),
    unit: z.string(),
    allowed: z.array(z.number()).optional(),
    options: z.array(z.number()).optional(),
  }),
  z.object({
    type: z.literal("money"),
    chip: ChipSchema.optional(),
    min: z.number(),
    options: z.array(z.number()).optional(),
  }),
]);

export const SlotsFileSchema = z.object({
  pack: z.string(),
  slots: z.record(z.string(), SlotSpecSchema),
});

export type SlotsFile = z.infer<typeof SlotsFileSchema>;
export type SlotSpec = SlotsFile["slots"][string];

/** The slots file in use: the admin's edited copy (data folder) when there is one, else the shipped file. */
export function slotsFileFor(packId: string, dir: string = PACKS_DIR): string {
  if (dir === PACKS_DIR) {
    const edited = packOverridePath(packId, "slots.json");
    if (existsSync(edited)) return edited;
  }
  return path.join(dir, "vertical", packId, "slots.json");
}

/** Changes when the file in use changes, so cached copies know to reload. */
export const slotsStamp = (packId: string, dir: string = PACKS_DIR): string => {
  const f = slotsFileFor(packId, dir);
  return `${f}|${statSync(f).mtimeMs}`;
};

export function loadSlots(packId: string, dir: string = PACKS_DIR): SlotsFile {
  return SlotsFileSchema.parse(JSON.parse(readFileSync(slotsFileFor(packId, dir), "utf8").replace(/^﻿/, "")));
}

// --- extraction --------------------------------------------------------------------------------

export interface SlotUpdate {
  slot: string;
  value: string | number;
  label: string;
  /** min(parser confidence, speech-recognition confidence when the browser gave one). */
  confidence: number;
  parserConfidence: number;
  kind: "filled" | "corrected";
  /** The value this replaces (a slot already filled, or one the customer took back in the same sentence). */
  from?: string | number;
  /** Other values that were just as likely: the recovery screen can offer them as options. */
  ambiguousWith?: (string | number)[];
  reason: string;
}

export interface ExtractContext {
  /** The slot the assistant just asked about: a bare number then answers it. */
  expecting?: string;
  current?: Record<string, { value: unknown } | undefined>;
  sttConfidence?: number;
}

export interface ExtractResult {
  /** Normalised text after aliases: what the rest of the pipeline (and the catalog search) should read. */
  text: string;
  updates: SlotUpdate[];
  numbers: NumberSpan[];
}

interface Cand {
  slot: string;
  value: string | number;
  label: string;
  conf: number;
  start: number;
  end: number;
  reason: string;
  prio: number;
  retracted?: string | number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function extractSlots(
  input: string,
  file: SlotsFile,
  data: LangData,
  ctx: ExtractContext = {},
): ExtractResult {
  const text = withAliases(normaliseText(input), data);
  const toks = tokenize(text);
  const { spans } = parseNumbers(text, data.numbers);
  const negations = [...(data.words.negation ?? []), ...(data.words.correction_cue ?? [])];
  // "not central": these words reject the value right after them, so the earlier value stays.
  const negatesNext = (gap: string) => {
    const last = tokenize(gap).pop();
    return last !== undefined && (data.words.negation_next ?? []).some((w) => normalisePhrase(w).split(" ").pop() === last.text);
  };
  const nouns = new Set(data.words.count_noun ?? []);

  const claimed: { start: number; end: number }[] = [];
  const free = (s: number, e: number) => !claimed.some((c) => s < c.end && e > c.start);
  const claim = (start: number, end: number) => claimed.push({ start, end });
  const cands: Cand[] = [];

  // 1. Names and choices. The longest match wins ("central park" over "central").
  const hits: Cand[] = [];
  for (const [slot, spec] of Object.entries(file.slots)) {
    if (spec.type !== "entity" && spec.type !== "choice") continue;
    for (const v of spec.values) {
      for (const h of findPhrases(text, [v.label, v.id.replace(/-/g, " "), ...v.aliases])) {
        hits.push({
          slot, value: v.id, label: v.label, conf: v.confidence ?? 0.9,
          start: h.start, end: h.end, reason: "matched a known name", prio: 0,
        });
      }
    }
  }
  hits.sort((a, b) => b.end - b.start - (a.end - a.start));
  for (const h of hits) {
    if (free(h.start, h.end)) {
      claim(h.start, h.end);
      cands.push(h);
    }
  }

  // 2. Numbers: each span goes to the best slot for it, or to none.
  for (const s of spans) {
    if (!free(s.start, s.end)) continue;
    const next = nextTokens(toks, s.end, 1)[0];
    const prev = prevTokens(toks, s.start, 1)[0];
    const window = text.slice(Math.max(0, s.start - 24), s.end + 24);
    let best: Cand | null = null;
    const offer = (c: Omit<Cand, "start" | "end">) => {
      if (!best || c.prio < best.prio || (c.prio === best.prio && c.conf > best.conf)) {
        best = { ...c, start: s.start, end: s.end };
      }
    };

    for (const [slot, spec] of Object.entries(file.slots)) {
      if (spec.type === "number") {
        if (s.ambiguous) continue;
        const ok = !spec.allowed || spec.allowed.includes(s.value);
        if (next && (data.words[spec.unit] ?? []).includes(next.text)) {
          offer({ slot, value: s.value, label: String(s.value), conf: ok ? 0.95 : 0.6, prio: 1,
            reason: ok ? "number before its unit" : "unusual value" });
        } else if (ctx.expecting === slot) {
          offer({ slot, value: s.value, label: String(s.value), conf: ok ? 0.85 : 0.5, prio: 4,
            reason: "answer to the question" });
        }
      } else if (spec.type === "count") {
        const inRange = Number.isInteger(s.value) && s.value >= spec.min && s.value <= spec.max;
        const nounNear = (next && nouns.has(next.text)) || (prev && nouns.has(prev.text));
        if (nounNear) {
          offer({ slot, value: s.value, label: String(s.value), conf: inRange ? (s.ambiguous ? 0.9 : 0.95) : 0.4, prio: 2,
            reason: inRange ? "number next to a ticket word" : "unusual count" });
        } else if (ctx.expecting === slot) {
          offer({ slot, value: s.value, label: String(s.value), conf: inRange ? (s.ambiguous ? 0.7 : 0.85) : 0.4, prio: 4,
            reason: "answer to the question" });
        } else if (spec.anyNoun && inRange && !s.ambiguous) {
          offer({ slot, value: s.value, label: String(s.value), conf: 0.8, prio: 3.5, reason: "a number with nothing else to be" });
        }
      } else if (spec.type === "money") {
        if (s.ambiguous || s.value < spec.min) continue;
        const cue = hasAny(window, data.words.money_cue ?? []);
        const scaled = /\p{L}/u.test(s.text) || s.text.endsWith("k");
        if (cue) {
          offer({ slot, value: s.value, label: String(s.value), conf: 0.95, prio: 3, reason: "number near a budget word" });
        } else if (ctx.expecting === slot) {
          offer({ slot, value: s.value, label: String(s.value), conf: 0.9, prio: 3, reason: "answer to the question" });
        } else if (scaled || s.value >= spec.min * 5) {
          offer({ slot, value: s.value, label: String(s.value), conf: 0.8, prio: 3.5, reason: "large number, no budget word" });
        }
      }
    }
    if (best) {
      claim(s.start, s.end);
      cands.push(best);
    }
  }

  // 3. "55 nahi, 50 inch": an unclaimed number taken back just before a numeric slot's value.
  const leftover = spans.filter((s) => free(s.start, s.end) && !s.ambiguous);
  for (const c of cands) {
    const spec = file.slots[c.slot];
    if (typeof c.value !== "number" || !spec || spec.type === "entity" || spec.type === "choice") continue;
    const takenBack = leftover.find((a) => {
      if (a.end > c.start || a.value === c.value) return false;
      const gap = text.slice(a.end, c.start);
      if (tokenize(gap).length > 3 || !hasAny(gap, negations) || negatesNext(gap)) return false;
      if (spec.type === "number") return !spec.allowed || spec.allowed.includes(a.value);
      if (spec.type === "count") return Number.isInteger(a.value) && a.value >= spec.min && a.value <= spec.max;
      return a.value >= spec.min;
    });
    if (takenBack) {
      c.retracted = takenBack.value;
      claim(takenBack.start, takenBack.end);
    }
  }

  // 4. One value per slot.
  const updates: SlotUpdate[] = [];
  for (const slot of Object.keys(file.slots)) {
    let list = cands.filter((c) => c.slot === slot).sort((a, b) => a.start - b.start);
    if (list.length === 0) continue;

    // A later value that follows a "no" or "I mean" replaces the earlier one ("55 nahi, 50 inch").
    // But "airport not central" rejects the later one: the word just before it is a "not".
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i];
      const b = list[i + 1];
      const gap = text.slice(a.end, b.start);
      if (a.value !== b.value && tokenize(gap).length <= 4 && hasAny(gap, negations)) {
        if (negatesNext(gap)) {
          list = list.filter((c) => c !== b);
        } else {
          b.retracted ??= a.value;
          list = list.filter((c) => c !== a);
        }
        i = -1;
      }
    }

    const distinct = [...new Set(list.map((c) => c.value))];
    let chosen = list[list.length - 1];
    let parserConfidence = chosen.conf;
    let ambiguousWith: (string | number)[] | undefined;
    if (distinct.length > 1) {
      chosen = [...list].sort((a, b) => b.conf - a.conf || a.start - b.start)[0];
      ambiguousWith = distinct.filter((v) => v !== chosen.value);
      parserConfidence = Math.min(chosen.conf, 0.5);
    }

    const current = ctx.current?.[slot]?.value as string | number | undefined;
    if (current !== undefined && current === chosen.value && chosen.retracted === undefined) continue;
    const from = current !== undefined && current !== chosen.value ? current : chosen.retracted;
    const confidence = ctx.sttConfidence !== undefined ? Math.min(parserConfidence, ctx.sttConfidence) : parserConfidence;

    updates.push({
      slot,
      value: chosen.value,
      label: chosen.label,
      confidence: round2(confidence),
      parserConfidence: round2(parserConfidence),
      kind: from !== undefined ? "corrected" : "filled",
      ...(from !== undefined ? { from } : {}),
      ...(ambiguousWith ? { ambiguousWith } : {}),
      reason: chosen.reason,
    });
  }

  return { text, updates, numbers: spans };
}

// --- applying ----------------------------------------------------------------------------------

/**
 * Puts updates into a session's slots (a new object; the input is not changed) and returns the
 * bus events to emit. Nothing is confirmed here: critical slots need an explicit yes (1.5).
 */
export function applySlotUpdates(
  slots: Record<string, SlotValue>,
  updates: SlotUpdate[],
  source: InputSource,
): { slots: Record<string, SlotValue>; events: BusEvent[] } {
  const next = { ...slots };
  const events: BusEvent[] = [];
  for (const u of updates) {
    next[u.slot] = { value: u.value, confidence: u.confidence, source, confirmed: false };
    events.push(
      u.kind === "corrected"
        ? { type: "slot.corrected", slot: u.slot, from: u.from, to: u.value }
        : { type: "slot.filled", slot: u.slot, value: u.value },
    );
  }
  return { slots: next, events };
}

/** Required slots still to ask about, in the flow's order. A slot with a default is never asked. */
export function missingRequired(
  flowSlots: Record<string, { required?: boolean; default?: string }>,
  slots: Record<string, SlotValue | undefined>,
): string[] {
  return Object.entries(flowSlots)
    .filter(([name, s]) => s.required && s.default === undefined && !slots[name])
    .map(([name]) => name);
}
