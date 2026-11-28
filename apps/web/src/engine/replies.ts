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

/** Tamil and Thanglish use English text until their packs are reviewed. */
export function replyLang(lang: LangCode): "en" | "hi" | "hinglish" {
  return lang === "hi" || lang === "hinglish" ? lang : "en";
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
