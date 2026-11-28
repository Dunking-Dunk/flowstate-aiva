import { describe, expect, it } from "vitest";
import { loadPack } from "@/engine";
import { limitSentences } from "@/engine/replies";
import { MockCatalog } from "@/engine/testing/mocks";

const PACKS = ["ticketing", "tv-retail"] as const;
const LANGS = ["en", "hi", "hinglish"] as const;
const ALWAYS = [
  "greet", "sorry", "options", "did_you_mean", "reprompt", "staff", "upsell", "confirm",
  "need_yes", "pay", "bill", "bill_sent", "end", "results", "no_results", "price", "card_sub",
  "confirm_critical", "yes_value", "no_label",
];

describe.each(PACKS)("pack data: %s", (id) => {
  const pack = loadPack(id);

  it("has every reply the engine can ask for, in every language", () => {
    const needed = [
      ...ALWAYS,
      ...Object.entries(pack.flow.slots).filter(([, s]) => s.required && s.default === undefined).map(([n]) => `ask_${n}`),
      ...(pack.flow.catalog.compare ? [pack.flow.catalog.compare.reply, pack.flow.catalog.compare.sameReply] : []),
      ...pack.flow.catalog.badges.map((b) => b.reply),
    ];
    for (const key of needed) {
      expect(pack.replies[key], `reply "${key}"`).toBeDefined();
      for (const lang of LANGS) expect(pack.replies[key][lang], `reply "${key}" in ${lang}`).toBeTruthy();
    }
  });

  it("keeps every reply to two sentences or fewer (PLAN 3.3)", () => {
    for (const [key, byLang] of Object.entries(pack.replies)) {
      for (const [lang, text] of Object.entries(byLang)) {
        expect(limitSentences(text, 2), `${key} (${lang})`).toBe(text.trim());
      }
    }
  });

  it("every flow slot is read by slots.json, and every reply variable is a known name", () => {
    for (const name of Object.keys(pack.flow.slots)) expect(pack.slots.slots[name], `slot ${name}`).toBeDefined();
    const known = new Set([
      "n", "count", "item", "price", "offer", "total", "last2", "label", "smoother", "hzmax", "cheaper", "save",
      "unit", "size", "panel", "hz", "value", ...Object.keys(pack.slots.slots),
    ]);
    for (const [key, byLang] of Object.entries(pack.replies)) {
      for (const text of Object.values(byLang)) {
        for (const [, v] of text.matchAll(/\{(\w+)\}/g)) expect(known.has(v), `${key}: {${v}}`).toBe(true);
      }
    }
  });

  it("upsell items exist in the catalog (the offer's name and price come from there)", async () => {
    const catalog = new MockCatalog();
    for (const o of pack.upsell.offers) expect(await catalog.get(o.item), o.item).not.toBeNull();
  });
});
