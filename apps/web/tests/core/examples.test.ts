import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/core/config";
import { ExamplesSchema, judge, screenWords, type Example } from "@/core/examples";
import { startersFor, starterExamples } from "@/core/exampleRun";
import { runTurn } from "@/core/platform";
import type { Identity } from "@/core/shops";
import type { TurnResult } from "@/core/types";
import type { ShopRow } from "@/modules/postgres/data.mjs";

vi.stubEnv("LLM_API_KEY", ""); // the starters must hold with the rules alone, so that a new shop's are right whatever the model

const PACKS = ["billing", "cafe", "chennai-metro", "cinema-snacks", "cinema-tickets", "home-appliances", "ticketing", "tv-retail"];
const turn = (text: string, view: Partial<TurnResult["view"]> = {}): TurnResult => ({ sessionId: "s", reply: { text, lang: "en" }, view: { state: "BROWSE", cards: [], chips: [], cart: [], total: 0, ...view }, events: [] });

describe("judging an answer", () => {
  it("looks at what is on screen, in the order and in the words", () => {
    const results = [turn("Here is the Latte, ₹170.", { cards: [{ id: "a", title: "Latte", price: 170 }], cart: [{ id: "a", label: "Latte", qty: 2, unitPrice: 170 }], total: 340 })];
    const checks = judge([{ kind: "shows", count: 2 }, { kind: "shows_item", text: "latte" }, { kind: "cart", text: "Latte" }, { kind: "says", text: "here is" }, { kind: "never_says", text: "latte" }, { kind: "true_prices" }, { kind: "staff" }], results, ["a latte"], [170]);
    expect(checks.map((c) => c.ok)).toEqual([false, true, true, true, false, true, false]);
    expect(checks[0].got).toBe("1 on screen");
    expect(screenWords(results[0])).toBe("Shows: Latte · Order: 2 x Latte");
  });
  it("fails a price that is nowhere on the menu, but not one the customer said", () => {
    expect(judge([{ kind: "true_prices" }], [turn("That one is ₹99.")], ["how much"], [170])[0].got).toContain("₹99");
    expect(judge([{ kind: "true_prices" }], [turn("Under ₹50,000 there are three.")], ["under 50,000"], [49500])[0].ok).toBe(true);
    const two = [{ id: "a", title: "A", price: 15000 }, { id: "b", title: "B", price: 13000 }];
    expect(judge([{ kind: "true_prices" }], [turn("B saves you ₹2,000.", { cards: two })], ["compare"], [15000, 13000])[0].ok).toBe(true);
  });
  it("refuses an example with nothing to check, or a check with nothing to look for", () => {
    const base = { id: "a", says: ["hello"], lang: "en", pack: "cafe" };
    expect(ExamplesSchema.safeParse([{ ...base, expect: [] }]).success).toBe(false);
    expect(ExamplesSchema.safeParse([{ ...base, expect: [{ kind: "says", text: "" }] }]).success).toBe(false);
    expect(ExamplesSchema.safeParse([{ ...base, expect: [{ kind: "staff" }] }, { ...base, expect: [{ kind: "staff" }] }]).success).toBe(false);
  });
});

describe("a shop with several types of counter", () => {
  it("gets starters from each, no two with the same id", () => {
    const list = startersFor(["cafe", "tv-retail", "home-appliances"]);
    expect(ExamplesSchema.safeParse(list).success).toBe(true);
    expect(list).toHaveLength(10);
    expect(new Set(list.map((e) => e.pack))).toEqual(new Set(["cafe", "tv-retail", "home-appliances"]));
  });
  it("counts a compared product once", () => {
    const cards = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
    expect(judge([{ kind: "shows", count: 3 }], [turn("Here.", { cards, compare: { columns: ["A", "B"], rows: [] } })], ["compare"], [])[0].ok).toBe(false);
  });
});

describe("the starter examples of every counter type", () => {
  const shop = (vertical: string): ShopRow => ({ id: "starter-shop", name: "Starter", vertical, status: "active", languages: ["en"], timezone: "Asia/Kolkata", currency: "INR", settings: {}, draft: null, presets: {} }) as unknown as ShopRow;

  async function answers(e: Example) {
    const identity: Identity = { preview: true, shopId: "starter-shop", shop: shop(e.pack) };
    const results: TurnResult[] = [];
    for (const text of e.says) results.push(await runTurn({ sessionId: `starter-${e.pack}-${e.id}`, lang: e.lang, source: "typed", text, pack: e.pack }, identity));
    return results;
  }

  it.each(PACKS)("%s: they hold on the shipped catalogue", async (pack) => {
    expect(loadConfig().activePack).toBeTruthy();
    const examples = starterExamples(pack);
    expect(examples.length).toBeGreaterThan(1);
    const { shippedCatalog } = await import("@/core/shops");
    const menu = shippedCatalog(pack).items.map((i) => i.price);
    for (const e of examples) {
      const failed = judge(e.expect, await answers(e), e.says, menu).filter((c) => !c.ok);
      expect({ example: e.id, failed }).toEqual({ example: e.id, failed: [] });
    }
  }, 30000);
});
