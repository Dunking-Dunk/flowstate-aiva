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
  | "hear"
  | "help"
  | "thanks"
  | "greet"
  | "deny"
  | "affirm"
  | "inform"
  | "unknown";

/** Highest priority first. */
// The four small-talk intents (hear, help, thanks, greet) come after the real requests, so "hello, I want a ticket" is a request.
export const INTENT_PRIORITY: Intent[] = ["staff", "restart", "compare", "repeat", "ask_price", "choose", "hear", "help", "thanks", "greet", "deny", "affirm"];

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
  /**
   * A clean "yes": affirm only (no deny), in a short utterance, and no negation or hold word anywhere
   * ("that is not right", "ok wait", "confirm mat karna" are not a yes), and not a question. Only this lets CONFIRM continue.
   */
  clearAffirm: boolean;
  /** A clean "no": deny only (no affirm), in a short utterance. */
  clearDeny: boolean;
  /** Both a yes and a no were heard, so ask again. */
  conflict: boolean;
}

const SHORT_UTTERANCE = 6; // tokens

// A question is never consent: "is this correct?" and "ok how much is it" hold yes-words but ask for something.
// Speech may arrive without a question mark, so the usual question openings count too. A wrong match only asks again.
const QUESTION =
  /\?|(^|\s)(how much|how many|what|why|which|tell me|show me|(is|are) (this|that|it|the|there|my)|(can|could|will|would|do|does|did) (i|you|we|this|that)|kya|kitna|kitne|kitni|evlo|evvalavu|क्या|कितना|कितने|कितनी|எவ்வளவு)(?=$|[\s,.!])/u;

export function detectIntents(
  text: string,
  intentPhrases: Record<string, string[]>,
  opts: { hasSlotValues?: boolean; /** Negation and hold words (wait, but, not): any of them stops a "yes" from counting. */ blockers?: string[] } = {},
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
  const asking = QUESTION.test(text) || present.has("ask_price") || present.has("repeat") || present.has("compare");
  // A blocker inside an affirm phrase itself ("no problem" would be one) is part of that phrase, not a refusal.
  const affirmSpans = kept.filter((h) => h.intent === "affirm");
  const blocked = findPhrases(text, opts.blockers ?? []).some(
    (b) => !affirmSpans.some((a) => b.start >= a.start && b.end <= a.end),
  );

  return {
    intents,
    primary: intents[0] ?? (opts.hasSlotValues ? "inform" : "unknown"),
    hits: kept,
    clearAffirm: present.has("affirm") && !present.has("deny") && !blocked && !asking && tokens <= SHORT_UTTERANCE,
    clearDeny: present.has("deny") && !present.has("affirm") && tokens <= SHORT_UTTERANCE,
    conflict,
  };
}
