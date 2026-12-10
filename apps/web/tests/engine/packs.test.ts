import { describe, expect, it } from "vitest";
import { loadPack } from "@/engine";
import { limitSentences } from "@/engine/replies";
import { loadCatalog } from "@/modules/catalog/catalog";

const PACKS = ["ticketing", "tv-retail", "cafe", "cinema-snacks", "home-appliances", "cinema-tickets", "billing"] as const;
const LANGS = ["en", "hi", "hinglish", "ta", "thanglish"] as const;
const TAMIL = /[஀-௿]/;
const ALWAYS = [
  "greet", "sorry", "options", "did_you_mean", "reprompt", "staff", "upsell", "confirm",
  "need_yes", "pay", "bill", "bill_confirm", "bill_digits", "bill_sent", "end", "results", "no_results", "price", "card_sub",
  "confirm_critical", "yes_value", "no_label",
  "smalltalk_hello", "smalltalk_hear", "smalltalk_help", "smalltalk_help_choose", "smalltalk_thanks",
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

  it("Tamil replies are in Tamil script and Thanglish replies in Latin letters, with the same variables as English", () => {
    for (const [key, byLang] of Object.entries(pack.replies)) {
      const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(TAMIL.test(byLang.ta), `${key} (ta) should contain Tamil letters`).toBe(true);
      expect(TAMIL.test(byLang.thanglish), `${key} (thanglish) should be Latin letters only`).toBe(false);
      expect(vars(byLang.ta), `${key} (ta) variables`).toEqual(vars(byLang.en));
      expect(vars(byLang.thanglish), `${key} (thanglish) variables`).toEqual(vars(byLang.en));
    }
  });

  it("every slot has a Tamil and a Thanglish label and format for its chip", () => {
    for (const [name, spec] of Object.entries(pack.slots.slots)) {
      for (const lang of ["ta", "thanglish"] as const) {
        expect(spec.chip?.label?.[lang], `${name} label (${lang})`).toBeTruthy();
        if (spec.chip?.format) expect(spec.chip.format[lang], `${name} format (${lang})`).toBeTruthy();
      }
      if (spec.type === "entity") for (const v of spec.values) expect(v.names?.ta, `${name}/${v.id} Tamil name`).toBeTruthy();
    }
  });

  it("every flow slot is read by slots.json, and every reply variable is a known name", () => {
    for (const name of Object.keys(pack.flow.slots)) expect(pack.slots.slots[name], `slot ${name}`).toBeDefined();
    const known = new Set([
      "n", "count", "item", "price", "offer", "total", "last2", "phone", "phoneSpoken", "label", "smoother", "hzmax", "cheaper", "save",
      "unit", "size", "panel", "hz", "value", "items", "summary", "warranty_years", "order", "seats", "time", "times", "hall", ...Object.keys(pack.slots.slots),
    ]);
    for (const [key, byLang] of Object.entries(pack.replies)) {
      for (const text of Object.values(byLang)) {
        for (const [, v] of text.matchAll(/\{(\w+)\}/g)) expect(known.has(v), `${key}: {${v}}`).toBe(true);
      }
    }
  });

  it("upsell items exist in the catalog (the offer's name and price come from there)", async () => {
    const catalog = loadCatalog(id);
    for (const o of pack.upsell.offers) expect(await catalog.get(o.item), o.item).not.toBeNull();
  });
});
