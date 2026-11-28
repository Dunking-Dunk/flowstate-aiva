import type { LangCode } from "@/core/types";

/**
 * Reply templates (PLAN 3.3): every spoken line comes from a pack's `replies.json`, in the
 * customer's language, never longer than two sentences. Prices and names are filled in from
 * catalog and slot data by the engine, so a template never contains one.
 */
export type Replies = Record<string, Record<string, string>>;

export const SENTENCE_LIMIT = 2;

/** Keeps the first `max` sentences. Sentences end with . ! ? or the Devanagari danda. */
export function limitSentences(text: string, max: number = SENTENCE_LIMIT): string {
  return text.trim().split(/(?<=[.!?।])\s+/).slice(0, max).join(" ");
}

/**
 * The key a language uses in `replies.json`, `slots.json` names, labels and formats. Every language has its own
 * key; a template or label missing in it falls back to English (see `renderReply`, `chipsFor`, `displayValue`).
 */
export function replyLang(lang: LangCode): LangCode {
  return lang;
}

export const hasReply = (replies: Replies, key: string): boolean => key in replies;

export function renderReply(
  replies: Replies,
  key: string,
  lang: LangCode,
  vars: Record<string, string | number> = {},
): string {
  const entry = replies[key];
  if (!entry) throw new Error(`missing reply template "${key}"`);
  const template = entry[replyLang(lang)] ?? entry.en ?? "";
  return limitSentences(template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? "")));
}

/** Rupees with Indian digit grouping: 150000 -> "1,50,000". */
export const inr = (n: number): string => n.toLocaleString("en-IN");
