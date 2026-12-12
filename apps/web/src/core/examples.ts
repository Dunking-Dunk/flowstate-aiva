import { z } from "zod";
import type { LangCode, TurnResult } from "./types";

// The pages use this file, so it takes nothing from core/config, which reads files. The type keeps the list in step with LangCode.
const LANGS = ["en", "hi", "hinglish", "ta", "thanglish"] as const satisfies readonly LangCode[];

/**
 * Examples ("golden conversations", docs/AGENT-CONFIG-PLAN.md 5.5): what a customer says, and what must be true of the answer. A shop keeps a few and runs
 * them on its draft before publishing. What is checked is structure (what is on screen, in the order, which words are there or not), never a whole sentence,
 * so that a model wording an answer differently does not fail it. Pure: the pages use this file too.
 */
export const EXPECT_KINDS = ["shows", "shows_item", "cart", "says", "never_says", "true_prices", "staff"] as const;
export type ExpectKind = (typeof EXPECT_KINDS)[number];

export const EXPECT: Record<ExpectKind, { label: string; needs?: "count" | "text" }> = {
  shows: { label: "Shows at least this many products", needs: "count" },
  shows_item: { label: "Shows a product named", needs: "text" },
  cart: { label: "The order holds", needs: "text" },
  says: { label: "The answer has the words", needs: "text" },
  never_says: { label: "The answer never has the words", needs: "text" },
  true_prices: { label: "Says only prices from the menu" },
  staff: { label: "Calls a member of staff" },
};

export const ExpectationSchema = z
  .strictObject({ kind: z.enum(EXPECT_KINDS), count: z.number().int().min(1).max(20).optional(), text: z.string().trim().max(80).optional() })
  .superRefine((e, ctx) => {
    const needs = EXPECT[e.kind].needs;
    if (needs === "count" && e.count === undefined) ctx.addIssue({ code: "custom", message: `"${EXPECT[e.kind].label}" needs a number.` });
    if (needs === "text" && !e.text) ctx.addIssue({ code: "custom", message: `"${EXPECT[e.kind].label}" needs the words to look for.` });
  });
export type Expectation = z.infer<typeof ExpectationSchema>;

export const MAX_EXAMPLES = 10;
export const MAX_TURNS = 6;

export const ExampleSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** What the customer types, one entry per turn. The expectations are about the answer to the last one. */
  says: z.array(z.string().trim().min(1, "Write what the customer says.").max(200)).min(1, "Write what the customer says.").max(MAX_TURNS),
  lang: z.enum(LANGS),
  /** The type of counter it is for. */
  pack: z.string().max(60),
  expect: z.array(ExpectationSchema).min(1, "Add at least one thing that must be true.").max(5),
});
export type Example = z.infer<typeof ExampleSchema>;
export const ExamplesSchema = z
  .array(ExampleSchema)
  .max(MAX_EXAMPLES, `At most ${MAX_EXAMPLES} examples.`)
  .refine((list) => new Set(list.map((e) => e.id)).size === list.length, "Two examples have the same id.");

export interface Check {
  label: string;
  ok: boolean;
  /** What was there instead, when it failed. */
  got?: string;
}
export interface TurnSeen {
  said: string;
  answer: string;
  screen: string;
}
export interface ExampleResult {
  ok: boolean;
  at: number;
  /** The language model that read the lines, or "rules" when none did. */
  model: string;
  /** Passed only on the second try. */
  retried?: boolean;
  checks: Check[];
  turns: TurnSeen[];
  /** A short print of the settings and the example it was run with: a different one means it is out of date. */
  stamp: string;
}

const has = (hay: string, needle: string) => hay.toLocaleLowerCase("en-IN").includes(needle.toLocaleLowerCase("en-IN"));
const AMOUNT = /(?:₹|\brs\.?\s?|\binr\s?)\s?(\d[\d,]*)/gi;
const amounts = (text: string) => [...text.matchAll(AMOUNT)].map((m) => Number(m[1].replaceAll(",", "")));

export function screenWords(result: TurnResult): string {
  const v = result.view;
  const parts = [
    v.cards.length ? `Shows: ${v.cards.map((c) => c.title).join(", ")}` : "",
    v.compare ? `Compares: ${v.compare.columns.join(", ")}` : "",
    v.cart.length ? `Order: ${v.cart.map((l) => `${l.qty} x ${l.label}`).join(", ")}` : "",
    v.banner === "staff_requested" ? "Staff called" : "",
  ].filter(Boolean);
  return parts.join(" · ") || "Nothing new on screen";
}

/** `menu` is every price the shop's catalogue holds; what the screen shows (lines, totals, budget steps) counts as true too, as does the difference between two
 * prices on screen ("saves you ₹2,000") and a figure the customer said. */
export function judge(expect: Expectation[], results: TurnResult[], said: string[], menu: number[]): Check[] {
  const last = results.at(-1)!;
  const v = last.view;
  const shown = [...new Set([...v.cards.map((c) => c.title), ...(v.compare?.columns ?? [])])];
  return expect.map((e): Check => {
    const label = `${EXPECT[e.kind].label}${e.count !== undefined && EXPECT[e.kind].needs === "count" ? `: ${e.count}` : e.text && EXPECT[e.kind].needs === "text" ? `: ${e.text}` : ""}`;
    const done = (ok: boolean, got: string): Check => (ok ? { label, ok } : { label, ok, got });
    switch (e.kind) {
      case "shows":
        return done(shown.length >= e.count!, `${shown.length} on screen`);
      case "shows_item":
        return done(shown.some((t) => has(t, e.text!)), shown.join(", ") || "no products on screen");
      case "cart":
        return done(v.cart.some((l) => has(l.label, e.text!)), v.cart.map((l) => l.label).join(", ") || "the order is empty");
      case "says":
        return done(has(last.reply.text, e.text!), last.reply.text);
      case "never_says":
        return done(!has(last.reply.text, e.text!), last.reply.text);
      case "staff":
        return done(results.some((r) => r.view.banner === "staff_requested"), "no one was called");
      case "true_prices": {
        const onScreen = results.flatMap((r) => r.view.cards.map((c) => c.price ?? 0));
        const known = new Set([
          ...onScreen.flatMap((a) => onScreen.map((b) => Math.abs(a - b))),
          ...menu,
          ...said.flatMap((s) => [...s.matchAll(/\d[\d,]*/g)].map((m) => Number(m[0].replaceAll(",", "")))),
          ...results.flatMap((r) => [r.view.total, ...r.view.cards.map((c) => c.price ?? 0), ...r.view.cart.flatMap((l) => [l.unitPrice, l.unitPrice * l.qty]), ...amounts([...(r.view.ask ?? []), ...(r.view.options ?? []), ...r.view.chips].map((o) => o.label).join(" "))]),
        ]);
        const wrong = results.flatMap((r) => amounts(r.reply.text)).filter((n) => !known.has(n));
        return done(wrong.length === 0, `said ₹${wrong[0]?.toLocaleString("en-IN")}, which is not on the menu`);
      }
    }
  });
}
