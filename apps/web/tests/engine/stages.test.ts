import { describe, expect, it } from "vitest";
import { listPresets, notesFor, paymentFor, stagesFor } from "@/core/presets";
import { TAP } from "@/core/taps";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { loadCatalog } from "@/modules/catalog/catalog";
import { DemoPayment } from "@/modules/payment/demo";
import { Payments } from "@/modules/payment/payments";

/** The stages of a sale a counter may change: what is asked, how much is shown, how often something is offered, and whether anything is paid. */
type Options = Parameters<typeof createEngine>[0];

function counter(opts: Omit<Options, "ports" | "defaultPack">, ports: Partial<Options["ports"]> = {}) {
  const all = { ...createMockPorts(), catalog: loadCatalog("home-appliances"), ...ports };
  const h = createHarness(createEngine({ ports: all, defaultPack: "home-appliances", ...opts }).handleTurn, { lang: "en" });
  const add = (id: string) => h.handle({ source: "typed", ui: { action: "add", id } });
  const tap = (value: string) => h.handle({ source: "tap", tap: { kind: "button", value } });
  return { h, add, tap };
}

describe("finding out the need", () => {
  it("asks first by default, and shows things straight away where the counter says so", async () => {
    const asking = await counter({}).h.say("I need a mixer grinder");
    expect(asking.view.state).toBe("DISCOVER");
    expect(asking.view.cards).toHaveLength(0);

    const showing = await counter({ needs: "skip" }).h.say("I need a mixer grinder");
    expect(showing.view.state).toBe("BROWSE");
    expect(showing.view.cards.length).toBeGreaterThan(0);
  });

  it("shows as many products at once as the counter chose", async () => {
    const one = await counter({ needs: "skip", cards: 1 }).h.say("I need a mixer grinder");
    expect(one.view.cards).toHaveLength(1);
  });

  it("never skips where a ticket needs its destination", async () => {
    const ports = { ...createMockPorts(), catalog: loadCatalog("chennai-metro") };
    const h = createHarness(createEngine({ ports, defaultPack: "chennai-metro", needs: "skip" }).handleTurn, { lang: "en" });
    const first = await h.say("one ticket");
    expect(first.view.state).toBe("DISCOVER");
  });
});

describe("confirmation", () => {
  it("is asked for even where nothing is asked, offered or paid", async () => {
    const c = counter({ needs: "skip", upsell: false }, { payment: new Payments("none", new DemoPayment()) });
    await c.h.say("I need a mixer grinder");
    const chosen = await c.add("mixer-zest-750");
    expect(chosen.view.state).toBe("CONFIRM");
    expect(chosen.view.paymentQr).toBeUndefined();

    const done = await c.tap(TAP.yes);
    expect(done.view.state).toBe("BILL");
    expect(done.view.receipt?.free).toBe(true);
    expect(done.reply.text).toContain("AIVA-");
    expect(done.events.map((e) => e.type)).toContain("order.created");
    expect(done.events.map((e) => e.type)).not.toContain("payment.success");
  });
});

describe("what the shipped presets set", () => {
  it("gives each its stages, and a counter's own choice wins", () => {
    expect(listPresets().map((p) => p.id)).toContain("office-pantry");
    expect(stagesFor({ preset: "market-seller" }, "tv-retail").needs).toBe("skip");
    expect(stagesFor({ preset: "market-seller", stages: { needs: "ask" } }, "tv-retail").needs).toBe("ask");
    expect(stagesFor({ preset: "showroom-adviser", stages: { receipt: { email: false } } }, "tv-retail").receipt).toEqual({ email: false });
    expect(notesFor({ preset: "showroom-adviser", notes: { offering: "Mention the warranty." } }, "tv-retail").offering).toBe("Mention the warranty.");
    expect(paymentFor({ preset: "office-pantry" }, "cafe")).toBe("none");
    expect(paymentFor({ preset: "office-pantry", payment: "counter" }, "cafe")).toBe("counter");
    expect(paymentFor({}, "cafe")).toBe("online");
  });
});
