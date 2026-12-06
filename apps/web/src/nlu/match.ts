import { sharedMap } from "@/core/shared";
import { normaliseText } from "./text";

/**
 * Unicode-aware word and phrase matching. JavaScript's `\b` only knows ASCII letters, so it
 * never matches Devanagari or Tamil; every match here uses explicit letter/mark/digit
 * boundaries instead. All input is expected to be `normaliseText` output.
 */

export interface Token {
  text: string;
  start: number;
  end: number;
}

export interface PhraseHit {
  phrase: string;
  start: number;
  end: number;
}

const WORD = "[\\p{L}\\p{M}\\p{N}]";
const NOT_WORD = "[^\\p{L}\\p{M}\\p{N}]";

export function tokenize(text: string): Token[] {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({
    text: m[0],
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));
}

/** Normalise a phrase from pack data: same folding as input text, punctuation to single spaces. */
export function normalisePhrase(phrase: string): string {
  return normaliseText(phrase)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

const regexCache = sharedMap<string, RegExp>("nlu_regex");

/** Regex for a whole phrase: its words in order, separated by anything that is not a letter or digit. */
export function phraseRegex(phrase: string): RegExp {
  const key = normalisePhrase(phrase);
  let re = regexCache.get(key);
  if (!re) {
    const body = key.split(" ").join(`${NOT_WORD}+`);
    re = new RegExp(`(?<!${WORD})${body}(?!${WORD})`, "gu");
    regexCache.set(key, re);
  }
  re.lastIndex = 0;
  return re;
}

export function findPhrases(text: string, phrases: string[]): PhraseHit[] {
  const hits: PhraseHit[] = [];
  for (const phrase of phrases) {
    if (!normalisePhrase(phrase)) continue;
    for (const m of text.matchAll(phraseRegex(phrase))) {
      const start = m.index ?? 0;
      hits.push({ phrase, start, end: start + m[0].length });
    }
  }
  return hits;
}

export const hasAny = (text: string, phrases: string[]): boolean => findPhrases(text, phrases).length > 0;

/** The `n` tokens that start at or after char offset `from`. */
export function nextTokens(tokens: Token[], from: number, n: number): Token[] {
  return tokens.filter((t) => t.start >= from).slice(0, n);
}

/** The `n` tokens that end at or before char offset `before`, nearest last. */
export function prevTokens(tokens: Token[], before: number, n: number): Token[] {
  return tokens.filter((t) => t.end <= before).slice(-n);
}
