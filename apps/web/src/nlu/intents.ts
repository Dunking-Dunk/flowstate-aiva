import { findPhrases, tokenize } from "./match";

/**
 * Intents (PLAN 5.4): affirm, deny, staff, compare, restart, repeat, ask_price, choose, inform, unknown.
 * Phrases come from the language pack (`intents`). When two phrases overlap, the longer one wins
 * ("phir se bolo" is repeat, not restart; "pehle do compare karo" is compare, not choose).
 * The flow decides what an intent means in the current state.
 */
export type Intent =
  | "staff"
  | "restart"
  | "compare"
  | "repeat"
  | "ask_price"
  | "choose"
  | "deny"
  | "affirm"
  | "inform"
  | "unknown";

/** Highest priority first. */
export const INTENT_PRIORITY: Intent[] = ["staff", "restart", "compare", "repeat", "ask_price", "choose", "deny", "affirm"];

export interface IntentHit {
  intent: Intent;
  phrase: string;
  start: number;
  end: number;
}

export interface IntentResult {
  /** Unique intents found, highest priority first. */
  intents: Intent[];
  /** The top intent, or `inform` when the utterance carries slot values, else `unknown`. */
  primary: Intent;
  hits: IntentHit[];
  /** A clean "yes": affirm only (no deny), in a short utterance. Only this lets CONFIRM continue. */
  clearAffirm: boolean;
  /** A clean "no": deny only (no affirm), in a short utterance. */
  clearDeny: boolean;
  /** Both a yes and a no were heard, so ask again. */
  conflict: boolean;
}

const SHORT_UTTERANCE = 6; // tokens

export function detectIntents(
  text: string,
  intentPhrases: Record<string, string[]>,
  opts: { hasSlotValues?: boolean } = {},
): IntentResult {
  const all: IntentHit[] = [];
  for (const intent of INTENT_PRIORITY) {
    for (const h of findPhrases(text, intentPhrases[intent] ?? [])) {
      all.push({ intent, phrase: h.phrase, start: h.start, end: h.end });
    }
  }

  // Longest phrase first; drop any hit that overlaps one already kept.
  const kept: IntentHit[] = [];
  for (const h of [...all].sort((a, b) => b.end - b.start - (a.end - a.start))) {
    if (!kept.some((k) => h.start < k.end && h.end > k.start)) kept.push(h);
  }
  kept.sort((a, b) => a.start - b.start);

  const present = new Set(kept.map((h) => h.intent));
  const intents = INTENT_PRIORITY.filter((i) => present.has(i));
  const tokens = tokenize(text).length;
  const conflict = present.has("affirm") && present.has("deny");

  return {
    intents,
    primary: intents[0] ?? (opts.hasSlotValues ? "inform" : "unknown"),
    hits: kept,
    clearAffirm: present.has("affirm") && !present.has("deny") && tokens <= SHORT_UTTERANCE,
    clearDeny: present.has("deny") && !present.has("affirm") && tokens <= SHORT_UTTERANCE,
    conflict,
  };
}
