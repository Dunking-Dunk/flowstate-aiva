import { describe, expect, it } from "vitest";
import { loadLangData } from "@/nlu/langdata";
import { detectIntents } from "@/nlu/intents";
import { normaliseText } from "@/nlu/text";
import type { LangCode } from "@/core/types";

function yes(text: string, lang: LangCode) {
  const data = loadLangData(lang);
  return detectIntents(normaliseText(text), data.intents, { blockers: [...(data.words.negation ?? []), ...(data.words.hold ?? [])] }).clearAffirm;
}

describe("a question is never a yes", () => {
  it.each<[string, LangCode]>([
    ["is this correct?", "en"],
    ["is that right", "en"],
    ["ok how much is it", "en"],
    ["can you confirm the total", "en"],
    ["is that the right price?", "en"],
    ["ok tell me the total", "en"],
    ["okay what is the fare", "en"],
    ["ok kitna hua", "hinglish"],
    ["haan?", "hinglish"],
    ["ठीक है, कितना हुआ", "hi"],
  ])("%s", (text, lang) => {
    expect(yes(text, lang)).toBe(false);
  });

  it.each<[string, LangCode]>([
    ["yes", "en"],
    ["yes please go ahead", "en"],
    ["ok confirm", "en"],
    ["yes that is right", "en"],
    ["yes do it", "en"],
    ["haan ji", "hinglish"],
    ["haan theek hai", "hinglish"],
    ["हाँ", "hi"],
  ])("%s is still a yes", (text, lang) => {
    expect(yes(text, lang)).toBe(true);
  });
});
