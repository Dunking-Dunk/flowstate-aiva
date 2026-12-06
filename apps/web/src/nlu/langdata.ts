import { sharedMap } from "@/core/shared";
import { PACKS_DIR } from "@/core/paths";
import type { LangCode } from "@/core/types";
import { applyAliases, buildAliases, type AliasEntry } from "./aliases";
import { buildLexicon, resolvePacks, type NumberLexicon } from "./lexicon";
import { normalisePhrase } from "./match";

/**
 * Everything the parser needs for one language, built from the language packs.
 * Hinglish extends English and Hindi, so its lists are the union of both.
 * Server-side only (reads files).
 */
export interface LangData {
  lang: LangCode;
  numbers: NumberLexicon;
  /** Named word lists: inch, money_cue, count_noun, negation, correction_cue, ... (normalised phrases). */
  words: Record<string, string[]>;
  /** Intent phrases: affirm, deny, staff, compare, restart, repeat, ask_price, choose (normalised). */
  intents: Record<string, string[]>;
  aliases: AliasEntry[];
}

const ROOT: Record<LangCode, string> = {
  en: "en",
  hi: "hi",
  hinglish: "hinglish",
  ta: "ta",
  thanglish: "thanglish",
};

function union(into: Record<string, string[]>, from: Record<string, string[]> | undefined) {
  for (const [key, list] of Object.entries(from ?? {})) {
    const set = new Set(into[key] ?? []);
    for (const p of list) {
      const n = normalisePhrase(p);
      if (n) set.add(n);
    }
    into[key] = [...set];
  }
}

const cache = sharedMap<string, LangData>("nlu_langdata");

export function loadLangData(lang: LangCode, dir: string = PACKS_DIR): LangData {
  const key = `${dir}|${lang}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const packs = resolvePacks(ROOT[lang], dir);
  const words: Record<string, string[]> = {};
  const intents: Record<string, string[]> = {};
  const aliasMap: Record<string, string> = {};
  for (const p of packs) {
    union(words, p.words);
    union(intents, p.intents);
    Object.assign(aliasMap, p.aliases ?? {});
  }
  const data: LangData = { lang, numbers: buildLexicon(packs), words, intents, aliases: buildAliases(aliasMap) };
  cache.set(key, data);
  return data;
}

/** Aliases applied to already-normalised text (the first step of understanding an utterance). */
export const withAliases = (text: string, data: LangData): string => applyAliases(text, data.aliases);
