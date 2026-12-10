import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { loadCatalog } from "@/modules/catalog/catalog";
import { lineTap } from "@/core/taps";
import type { LangCode, TurnResult, UiAction } from "@/core/types";

/** An order of several products (the snack counter), and the same counter with the switch off. */
function setup(opts: { severalProducts?: boolean; lang?: LangCode } = {}) {
  const ports = { ...createMockPorts(), catalog: loadCatalog("cinema-snacks") };
  const engine = createEngine({ ports, defaultPack: "cinema-snacks", newOrderId: () => "AIVA-1000", severalProducts: opts.severalProducts });
  const h = createHarness(engine.handleTurn, { lang: opts.lang ?? "en" });
  const ui = (action: UiAction) => h.handle({ source: "typed", ui: action });
  return { h, ui };
}
const lines = (r: TurnResult) => r.view.cart.map((l) => `${l.qty} ${l.id}`);

/** Popcorn chosen, the cola declined: the order is on screen. */
async function withPopcorn(opts: Parameters<typeof setup>[0] = {}) {
  const s = setup(opts);
  await s.h.say("popcorn");
  await s.h.tap("option", "popcorn-salted");
  await s.h.say("no");
  return s;
}

describe("several products in one order", () => {
  it("asks what else, keeps the order through another search, and adds a line", async () => {
    const { h } = await withPopcorn();
    expect(h.last.view.state).toBe("CONFIRM");
    expect(h.last.view.several).toBe(true);
    expect(h.last.reply.text).toBe("Salted popcorn, total ₹180. Shall I go ahead, or add something else?".replace("Salted popcorn", h.last.view.cart[0].label));

    let r = await h.tap("button", "no");
    expect(r.view.state).toBe("BROWSE");
    expect(lines(r)).toEqual(["1 popcorn-salted"]);
    r = await h.say("a drink");
    expect(r.view.cards.map((c) => c.id)).toContain("coke");
    expect(lines(r)).toEqual(["1 popcorn-salted"]);
    r = await h.tap("option", "coke");
    expect(lines(r)).toEqual(["1 popcorn-salted", "1 coke"]);
    expect(r.view.state).toBe("CONFIRM"); // the cola was offered once already
    expect(r.view.total).toBe(300);

    r = await h.say("yes");
    expect(r.view.state).toBe("PAY");
    expect(r.events).toContainEqual({ type: "order.created", orderId: "AIVA-1000", total: 300 });
  });

  it("how many is said per product, and the next one starts at one again", async () => {
    const { h } = setup();
    await h.say("two samosas");
    let r = await h.tap("option", "samosa");
    expect(lines(r)).toEqual(["2 samosa"]);
    await h.tap("button", "no");
    await h.say("a drink");
    r = await h.tap("option", "coke");
    expect(lines(r)).toEqual(["2 samosa", "1 coke"]);
  });

  it("'make it two' means the product added last", async () => {
    const { h } = await withPopcorn();
    await h.tap("button", "no");
    await h.say("a drink");
    await h.tap("option", "coke");
    const r = await h.say("make it three");
    expect(lines(r)).toEqual(["1 popcorn-salted", "3 coke"]);
    expect(r.view.total).toBe(180 + 3 * 120);
  });

  it("each line keeps its own size", async () => {
    const { h } = setup();
    await h.say("large popcorn");
    await h.tap("option", "popcorn-salted");
    await h.say("no");
    const first = h.last.view.cart[0];
    expect(first.label).toContain("Large");
    await h.tap("button", "no");
    await h.say("a drink");
    const r = await h.tap("option", "coke");
    expect(r.view.cart[0]).toEqual(first);
    expect(r.view.cart[1].label).not.toContain("Large");
  });

  it("the same product chosen again is one more of it", async () => {
    const { h } = await withPopcorn();
    await h.tap("button", "no");
    const r = await h.tap("option", "popcorn-salted");
    expect(lines(r)).toEqual(["2 popcorn-salted"]);
  });

  it("a line is changed or removed by tap; an emptied order goes back to browsing", async () => {
    const { h } = await withPopcorn();
    const key = h.last.view.cart[0].key!;
    let r = await h.tap("button", lineTap("more", key));
    expect(lines(r)).toEqual(["2 popcorn-salted"]);
    r = await h.tap("button", lineTap("less", key));
    expect(lines(r)).toEqual(["1 popcorn-salted"]);
    r = await h.tap("button", lineTap("remove", key));
    expect(r.view.cart).toEqual([]);
    expect(r.view.state).toBe("BROWSE");
  });

  it("'remove the coke' and 'that's all' work as words", async () => {
    const { h } = await withPopcorn();
    await h.tap("button", "no");
    await h.say("a drink");
    await h.tap("option", "coke");
    await h.tap("button", "no");
    let r = await h.say("remove the coke");
    expect(lines(r)).toEqual(["1 popcorn-salted"]);
    expect(r.view.state).toBe("BROWSE");
    r = await h.say("that's all");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.total).toBe(180);
  });

  it.each([
    ["hinglish", "bas itna hi"],
    ["ta", "அவ்வளவுதான்"],
  ] as const)("finishes the order in %s", async (lang, said) => {
    const { h } = await withPopcorn({ lang });
    await h.tap("button", "no");
    const r = await h.say(said);
    expect(r.view.state).toBe("CONFIRM");
  });

  it("the assistant adds, changes, removes and finishes", async () => {
    const { h, ui } = setup();
    await h.say("popcorn");
    let r = await ui({ action: "add", id: "popcorn-salted", qty: 2 });
    expect(lines(r)).toEqual(["2 popcorn-salted"]);
    r = await ui({ action: "add", id: "coke" }); // while the cola is on offer: the order is kept
    expect(lines(r)).toEqual(["2 popcorn-salted", "1 coke"]);
    r = await ui({ action: "quantity", id: "coke", qty: 4 });
    expect(lines(r)).toEqual(["2 popcorn-salted", "4 coke"]);
    r = await ui({ action: "remove", id: "popcorn-salted" });
    expect(lines(r)).toEqual(["4 coke"]);
    r = await ui({ action: "list" });
    r = await ui({ action: "checkout" });
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.total).toBe(480);
  });
});

describe("with several products switched off", () => {
  it("choosing replaces what was chosen, and the order actions do nothing", async () => {
    const { h, ui } = await withPopcorn({ severalProducts: false });
    expect(h.last.view.several).toBeUndefined();
    expect(h.last.reply.text).toMatch(/Shall I go ahead\?$/);
    let r = await h.tap("button", "no");
    expect(r.view.cart).toEqual([]);
    await h.say("a drink");
    r = await h.tap("option", "coke");
    expect(lines(r)).toEqual(["1 coke"]);
    r = await ui({ action: "checkout" });
    expect(r.view.state).not.toBe("PAY");
    r = await ui({ action: "remove", id: "coke" });
    expect(lines(r)).toEqual(["1 coke"]);
  });
});
