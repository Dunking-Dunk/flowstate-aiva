import { normalisePhrase, phraseRegex } from "./match";

/**
 * Alias map (PLAN 3.4, 5.4): accents, mispronunciations and spelling variants become one
 * canonical word before anything else reads the text. "sam-sang" -> "samsung", "four-k" -> "4k".
 * Aliases come from the language pack (`aliases`) and are applied to normalised text.
 */
export interface AliasEntry {
  from: string; // normalised phrase
  to: string;
  words: number;
}

export function buildAliases(map: Record<string, string>): AliasEntry[] {
  return Object.entries(map)
    .map(([from, to]) => ({ from: normalisePhrase(from), to, words: normalisePhrase(from).split(" ").length }))
    .filter((a) => a.from.length > 0)
    .sort((a, b) => b.words - a.words || b.from.length - a.from.length); // longest first
}

export function applyAliases(text: string, aliases: AliasEntry[]): string {
  let out = text;
  for (const a of aliases) out = out.replace(phraseRegex(a.from), a.to);
  return out;
}
