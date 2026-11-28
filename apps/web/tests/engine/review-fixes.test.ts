import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { loadSlots, understand } from "@/nlu";
import type { LangCode } from "@/core/types";

/** Problems found in review of the engine PRs (reproduced through POST /api/turn). Each one pays or misleads if it returns. */
function setup(pack: "ticketing" | "tv-retail", lang: LangCode = "en") {
  const ports = createMockPorts();
  const engine = createEngine({ ports, defaultPack: pack, newOrderId: () => "AIVA-1" });
  return { ports, h: createHarness(engine.handleTurn, { lang }) };
}
type H = ReturnType<typeof setup>["h"];

async function toConfirm(h: H) {
  await h.say("two tickets to Central");
  await h.tap("option", "single");
  await h.tap("button", "addon_no");
}

describe("only a clear yes opens payment", () => {
  const refusals: [string, LangCode][] = [
    ["that is not right", "en"],
    ["do not confirm", "en"],
    ["i am not sure", "en"],
    ["ok wait", "en"],
    ["yes but wait", "en"],
    ["hmm ok", "en"],
    ["confirm mat karna", "hinglish"],
    ["haan lekin ruko", "hinglish"],
    ["ठीक है लेकिन रुको", "hi"],
    ["சரி இல்லை", "ta"],
    ["sari illa", "thanglish"],
  ];
  for (const [said, lang] of refusals) {
    it(`"${said}" does not pay`, async () => {
      const { h, ports } = setup("ticketing", lang);
      await toConfirm(h);
      const r = await h.say(said);
      expect(r.view.state).not.toBe("PAY");
      expect(ports.payment.created).toHaveLength(0);
      expect(r.events.map((e) => e.type)).not.toContain("order.created");
    });
  }

  it('"that is not right" is a no: the order is dropped and the fares come back', async () => {
    const { h } = setup("ticketing");
    await toConfirm(h);
    const r = await h.say("that is not right");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cart).toEqual([]);
  });

  it('"ok wait" keeps the question open', async () => {
    const { h } = setup("ticketing");
    await toConfirm(h);
    const r = await h.say("ok wait");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.reply.text).toMatch(/clear yes/);
  });

  it("a plain yes still pays", async () => {
    const { h, ports } = setup("ticketing");
    await toConfirm(h);
    await h.say("yes please");
    expect(ports.payment.created).toHaveLength(1);
  });

  it("a refusal at the add-on offer does not add it", async () => {
    const { h } = setup("ticketing");
    await h.say("two tickets to Central");
    await h.tap("option", "single");
    const r = await h.say("that is not right");
    expect(r.view.cart.some((l) => l.id === "addon_return")).toBe(false);
  });

  it("a refusal while a yes/no question is open is not read as the answer yes", async () => {
    const { h } = setup("ticketing");
    await h.speak("Airport", 0.5); // "Did you mean Airport?"
    const r = await h.say("that is not right");
    expect(r.view.chips.map((c) => c.slot)).not.toContain("destination");
  });
});

describe('"not X" keeps the earlier value', () => {
  const u = (text: string, lang: LangCode = "en") => understand(text, { lang, slots: loadSlots("ticketing") });
  const dest = (r: ReturnType<typeof u>) => r.updates.find((x) => x.slot === "destination")?.value;

  it('"I want airport not central" is Airport', () => expect(dest(u("I want airport not central"))).toBe("airport"));
  it('"central not airport" is Central', () => expect(dest(u("central not airport"))).toBe("central"));
  it('"no, airport" still replaces an earlier value', () => expect(dest(u("central, no, airport"))).toBe("airport"));
  it('"Central nahi, Airport" (Hinglish order) still replaces it', () => expect(dest(u("Central nahi, Airport", "hinglish"))).toBe("airport"));
  it('"55 nahi, 50 inch" still works', () => {
    const r = understand("55 nahi, 50 inch", { lang: "hinglish", slots: loadSlots("tv-retail") });
    expect(r.updates.find((x) => x.slot === "size")?.value).toBe(50);
  });
  it('"I do not know" after "how many tickets" is not two passengers', () => {
    const r = understand("I do not know", { lang: "en", slots: loadSlots("ticketing"), expecting: "passengers" });
    expect(r.updates.find((x) => x.slot === "passengers")).toBeUndefined();
  });
});

describe("chips, taps and choices", () => {
  it("tapping the When chip answers with the question and its choices", async () => {
    const { h } = setup("ticketing");
    await h.say("airport 2 tickets");
    const r = await h.tap("chip", "date_time");
    expect(r.reply.text).toBe("When are you travelling?");
    expect(r.view.options?.map((o) => o.id)).toEqual(["today", "tomorrow"]);
    const done = await h.tap("option", "tomorrow");
    expect(done.view.chips.find((c) => c.slot === "date_time")?.value).toBe("Tomorrow");
  });

  it("every chip can be tapped, in every language and pack, without an error", async () => {
    for (const [pack, said] of [["ticketing", "airport 2 tickets"], ["tv-retail", "55 inch 50000 cricket"]] as const) {
      for (const lang of ["en", "hi", "hinglish", "ta", "thanglish"] as const) {
        const first = await setup(pack, lang).h.say(said);
        for (const chip of first.view.chips) {
          const fresh = setup(pack, lang).h;
          await fresh.say(said);
          const r = await fresh.tap("chip", chip.slot);
          expect(r.reply.text.length, `${pack} ${lang} ${chip.slot}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("a recovery value tapped while browsing is applied, not taken for a card", async () => {
    const { h } = setup("tv-retail");
    await h.say("55 inch, 50000, cricket");
    let r = await h.say("57 inch");
    expect(r.view.options?.map((o) => o.id)).toContain("55");
    r = await h.tap("option", "55");
    expect(r.reply.text).not.toMatch(/didn't catch/);
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips.find((c) => c.slot === "size")).toMatchObject({ value: "55 inch", confirmed: true });
  });

  it('"compare the first two" twice stays in the comparison and puts nothing in the cart', async () => {
    const { h } = setup("tv-retail");
    await h.say("55 inch, 50000, cricket");
    const first = await h.say("compare the first two");
    const again = await h.say("compare the first two");
    expect(first.view.state).toBe("COMPARE");
    expect(again.view.state).toBe("COMPARE");
    expect(again.view.cart).toEqual([]);
    expect(again.reply.text).toBe(first.reply.text);
  });

  it("a card can be chosen by a word only its title has", async () => {
    const { h } = setup("ticketing");
    await h.say("two tickets to Central");
    const r = await h.say("single");
    expect(r.view.state).toBe("UPSELL");
    expect(r.view.cart[0].id).toBe("single");
  });

  it("a word that two cards share chooses nothing", async () => {
    const { h } = setup("ticketing");
    await h.say("two tickets to Central");
    const r = await h.say("ticket");
    expect(r.view.state).toBe("BROWSE");
  });
});

describe("repeat and staff", () => {
  it("cancelling a staff call goes back to what was last asked", async () => {
    const { h } = setup("ticketing");
    const first = await h.say("two tickets to Central");
    await h.tap("button", "staff");
    const r = await h.tap("button", "staff_cancel");
    expect(r.reply.text).toBe(first.reply.text);
    expect(r.view.banner).toBeUndefined();
  });

  it("while staff are called, every sentence gets the staff line", async () => {
    const { h } = setup("ticketing");
    await h.say("two tickets to Central");
    await h.tap("button", "staff");
    const r = await h.say("hello");
    expect(r.reply.text).toMatch(/staff member is on the way/);
  });

  it('"repeat" after the reprompt says the last real answer, not "are you still there"', async () => {
    const { h } = setup("ticketing");
    const first = await h.say("two tickets to Central");
    await h.idle("idle_8s");
    const r = await h.say("repeat");
    expect(r.reply.text).toBe(first.reply.text);
  });
});

describe("wording", () => {
  it('says "1 ticket", not "1 tickets", and still "2 tickets"', async () => {
    const one = await setup("ticketing").h.say("one ticket to Central");
    expect(one.reply.text).toBe("1 ticket to Central. Which ticket would you like?");
    const two = await setup("ticketing").h.say("two tickets to Central");
    expect(two.reply.text).toMatch(/^2 tickets to Central/);
  });
});
