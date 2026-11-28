import type { LangCode } from "@/core/types";
import { loadLangData } from "./langdata";
import { detectIntents, type IntentResult } from "./intents";
import type { NumberSpan } from "./numbers";
import { extractSlots, type ExtractContext, type SlotsFile, type SlotUpdate } from "./slots";

/**
 * One call for the whole utterance: aliases, numbers, slots and intents (task 1.3).
 * The flow (1.4) takes it from here. Server-side only.
 */
export interface Understanding {
  /** Normalised text after aliases (use it for catalog search). */
  text: string;
  intents: IntentResult;
  updates: SlotUpdate[];
  numbers: NumberSpan[];
}

export function understand(
  input: string,
  opts: { lang: LangCode; slots: SlotsFile; dir?: string } & ExtractContext,
): Understanding {
  const data = loadLangData(opts.lang, opts.dir);
  const { text, updates, numbers } = extractSlots(input, opts.slots, data, opts);
  const intents = detectIntents(text, data.intents, {
    hasSlotValues: updates.length > 0,
    blockers: [...(data.words.negation ?? []), ...(data.words.hold ?? [])],
  });

  // "55 nahi, 50 inch" is a correction, not a refusal: when slots were filled, a bare yes or
  // no word does not count as the customer's answer to a yes/no question.
  if (updates.length > 0) {
    const rest = intents.intents.filter((i) => i !== "deny" && i !== "affirm");
    return {
      text, updates, numbers,
      intents: { ...intents, primary: rest[0] ?? "inform", clearAffirm: false, clearDeny: false },
    };
  }
  return { text, intents, updates, numbers };
}
