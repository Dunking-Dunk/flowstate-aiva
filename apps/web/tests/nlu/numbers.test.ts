import { describe, expect, it } from "vitest";
import { buildLexicon, extractNumbers, loadLexicon, normaliseText, replaceNumbers } from "@/nlu";
import type { LangCode } from "@/core/types";
import phrases from "../fixtures/phrases.json";

interface Phrase {
  source: string;
  lang: LangCode;
  text: string;
  numbers: { value: number; ambiguous?: boolean }[];
  note?: string;
}

describe("number words (fixtures in tests/fixtures/phrases.json)", () => {
  for (const p of phrases as Phrase[]) {
    it(`${p.lang}: ${p.text}`, () => {
      const got = extractNumbers(p.text, loadLexicon(p.lang)).map((s) => ({ value: s.value, ambiguous: s.ambiguous }));
      const want = p.numbers.map((n) => ({ value: n.value, ambiguous: n.ambiguous ?? false }));
      expect(got).toEqual(want);
    });
  }
});

describe("replaceNumbers", () => {
  const hinglish = loadLexicon("hinglish");

  it("turns the main demo sentence into digits", () => {
    expect(replaceNumbers("55 inch ka TV chahiye, budget pachas hazaar", hinglish)).toBe(
      "55 inch ka tv chahiye, budget 50000",
    );
  });

  it("leaves an ambiguous word alone unless asked", () => {
    expect(replaceNumbers("Do ticket chahiye", hinglish)).toBe("do ticket chahiye");
    expect(replaceNumbers("Do ticket chahiye", hinglish, { includeAmbiguous: true })).toBe("2 ticket chahiye");
  });

  it("reports spans against the normalised text", () => {
    const [s] = extractNumbers("Budget Pachas Hazaar", hinglish);
    expect(s.text).toBe("pachas hazaar");
    expect(s.value).toBe(50000);
  });
});

describe("normaliseText", () => {
  it("makes spelling variants of the same Hindi word equal", () => {
    expect(normaliseText("हज़ार")).toBe(normaliseText("हजार"));
    expect(normaliseText("पाँच")).toBe(normaliseText("पांच"));
  });

  it("converts Devanagari and Tamil digits", () => {
    expect(normaliseText("५५ और ௨")).toBe("55 और 2");
  });

  it("lowercases and removes zero-width characters", () => {
    expect(normaliseText("Pachas​ HAZAAR")).toBe("pachas hazaar");
  });
});

describe("lexicon", () => {
  it("English alone does not treat Hindi 'do' as a number", () => {
    expect(extractNumbers("what do you want", loadLexicon("en"))).toEqual([]);
  });

  it("adding a language is data: a tiny pack is enough", () => {
    const lex = buildLexicon([
      { code: "xx", numbers: { small: { uno: 1, dos: 2 }, multipliers: { mil: 1000 } } },
    ]);
    expect(extractNumbers("dos mil", lex)[0].value).toBe(2000);
  });

  it("caches the lexicon per language", () => {
    expect(loadLexicon("hinglish")).toBe(loadLexicon("hinglish"));
  });
});
