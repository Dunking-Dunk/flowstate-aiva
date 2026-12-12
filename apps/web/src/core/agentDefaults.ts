import { loadPack } from "@/engine";
import { PHRASES, PHRASE_LANGS, phraseProblem } from "./agentPrompt";

/**
 * The standard wording of the lines a shop may reword, for the packs the shop runs: key -> language -> the line now. A key a shop's packs do not have is
 * left out (a counter that never asks a budget has no "ask_budget"). Server-side only (it reads the packs).
 */
export type PhraseDefaults = Record<string, Record<string, string>>;

export function phraseDefaults(packs: string[]): PhraseDefaults {
  const out: PhraseDefaults = {};
  for (const pack of packs) {
    let replies;
    try {
      replies = loadPack(pack).replies;
    } catch {
      continue;
    }
    for (const p of PHRASES) {
      const entry = replies[p.key];
      if (!entry || out[p.key]) continue;
      out[p.key] = Object.fromEntries(PHRASE_LANGS.map((l) => [l, entry[l] ?? entry.en ?? ""]));
    }
  }
  return out;
}

/** The first reason a set of phrases cannot be used with these packs, or null. Checked against the line each one replaces, so a {placeholder} the engine does not fill is caught. */
export function phrasesProblem(phrases: Record<string, Record<string, string>> | undefined, defaults: PhraseDefaults): string | null {
  for (const [lang, lines] of Object.entries(phrases ?? {})) {
    for (const [key, text] of Object.entries(lines)) {
      if (!text.trim()) continue;
      if (!defaults[key]) return `"${key}" is not a line this shop's counters have`;
      const why = phraseProblem(key, lang, text, defaults[key].en ?? defaults[key][lang]);
      if (why) return `${key} (${lang}): ${why}`;
    }
  }
  return null;
}
