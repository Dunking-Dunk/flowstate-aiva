import { sharedMap } from "@/core/shared";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR } from "@/core/paths";
import type { LangCode } from "@/core/types";
import { normaliseText } from "./text";

/**
 * Number lexicon, built from the language packs in `packs/lang/<code>.json`
 * (PLAN 4.6: a language pack holds the number lexicon). Adding a language means
 * adding a pack, not changing code. Server-side only (reads from disk).
 *
 * Word kinds:
 *  - ones      1..9 that can follow an English tens word ("twenty" + "five")
 *  - tens      20..90 in English
 *  - small     a whole number 1..99 in one word (Hindi pachpan = 55, English "fifteen")
 *  - fraction  dedh 1.5, dhai 2.5, sawa 1.25 (normally followed by a multiplier)
 *  - mult      hundred / sau 100, thousand / hazaar 1000, lakh, crore
 * `ambiguous` words are also ordinary words ("do" is Hindi 2 and English "do"), so the
 * parser reports them with `ambiguous: true` and the slot filler decides from context.
 */
export type AtomKind = "ones" | "tens" | "small" | "fraction" | "mult";

export interface NumberAtom {
  value: number;
  kind: AtomKind;
  ambiguous: boolean;
}

export interface NumberLexicon {
  atoms: Map<string, NumberAtom>;
  /** Suffixes that multiply digits by 1000, e.g. "50k". */
  kSuffix: Set<string>;
}

const NumMap = z.record(z.string(), z.number());

const NumbersSchema = z.object({
  kSuffix: z.array(z.string()).optional(),
  ones: NumMap.optional(),
  small: NumMap.optional(),
  tens: NumMap.optional(),
  fractions: NumMap.optional(),
  multipliers: NumMap.optional(),
  ambiguous: z.array(z.string()).optional(),
});

/**
 * Sections of a language pack the parser reads. Other sections (reply templates, voice hints)
 * are added by their own tasks and pass through untouched.
 *  - numbers  number words (this file)
 *  - words    named word lists the slot filler uses: inch, money_cue, count_noun, negation, correction_cue
 *  - intents  phrases per intent: affirm, deny, staff, compare, restart, repeat, ask_price, choose
 *  - aliases  mispronunciations and spelling variants -> one canonical word ("sam-sang" -> "samsung")
 */
export const LangPackSchema = z
  .object({
    code: z.string().min(1),
    extends: z.array(z.string()).optional(),
    numbers: NumbersSchema.optional(),
    words: z.record(z.string(), z.array(z.string())).optional(),
    intents: z.record(z.string(), z.array(z.string())).optional(),
    aliases: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

export type LangPack = z.infer<typeof LangPackSchema>;

/** Which pack each language starts from. Tamil and Thanglish are drafts until a Tamil speaker signs off (PLAN T1.11). */
const ROOT_PACK: Record<LangCode, string> = {
  en: "en",
  hi: "hi",
  hinglish: "hinglish",
  ta: "ta",
  thanglish: "thanglish",
};

export function readPack(code: string, dir: string = PACKS_DIR): LangPack {
  const file = path.join(dir, "lang", `${code}.json`);
  return LangPackSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** A pack and everything it extends, parents first, each pack once. */
export function resolvePacks(code: string, dir: string = PACKS_DIR, seen = new Set<string>()): LangPack[] {
  if (seen.has(code)) return [];
  seen.add(code);
  const pack = readPack(code, dir);
  const parents = (pack.extends ?? []).flatMap((p) => resolvePacks(p, dir, seen));
  return [...parents, pack];
}

export function buildLexicon(packs: LangPack[]): NumberLexicon {
  const atoms = new Map<string, NumberAtom>();
  const kSuffix = new Set<string>();
  const ambiguous = new Set<string>();

  const add = (words: Record<string, number> | undefined, kind: AtomKind) => {
    for (const [word, value] of Object.entries(words ?? {})) {
      const key = normaliseText(word);
      if (!atoms.has(key)) atoms.set(key, { value, kind, ambiguous: false }); // first pack wins
    }
  };

  for (const pack of packs) {
    const n = pack.numbers;
    if (!n) continue;
    add(n.ones, "ones");
    add(n.small, "small");
    add(n.tens, "tens");
    add(n.fractions, "fraction");
    add(n.multipliers, "mult");
    for (const k of n.kSuffix ?? []) kSuffix.add(normaliseText(k));
    for (const a of n.ambiguous ?? []) ambiguous.add(normaliseText(a));
  }
  for (const a of ambiguous) {
    const atom = atoms.get(a);
    if (atom) atom.ambiguous = true;
  }
  return { atoms, kSuffix };
}

const cache = sharedMap<string, NumberLexicon>("nlu_lexicon");

export function loadLexicon(lang: LangCode, dir: string = PACKS_DIR): NumberLexicon {
  const key = `${dir}|${lang}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const lex = buildLexicon(resolvePacks(ROOT_PACK[lang], dir));
  cache.set(key, lex);
  return lex;
}
