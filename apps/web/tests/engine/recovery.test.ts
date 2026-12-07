import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import type { LangCode } from "@/core/types";

function setup(pack: "ticketing" | "tv-retail" = "ticketing", lang: LangCode = "en", extra: { confidenceThreshold?: number; criticalConfidence?: number } = {}) {
  const ports = createMockPorts();
  const engine = createEngine({ ports, defaultPack: pack, newOrderId: () => "AIVA-1000", ...extra });
  const h = createHarness(engine.handleTurn, { lang });
  return { ports, h };
}
const yesNo = (r: { view: { options?: { id: string }[] } }) => r.view.options?.map((o) => o.id);

describe("a low-confidence value asks yes or no first (PLAN 5.4)", () => {
  it("says what it heard and waits for a clear yes", async () => {
    const { h } = setup();
    let r = await h.speak("Airport", 0.5);
    expect(r.reply.text).toBe("Did you mean Airport? Tap one below.");
    expect(yesNo(r)).toEqual(["yes", "no"]);
    expect(r.view.options?.[0].label).toBe("Yes, Airport");
    expect(r.view.chips.map((c) => c.slot)).not.toContain("destination"); // not accepted yet

    r = await h.say("yes");
    expect(r.view.chips[0]).toMatchObject({ slot: "destination", value: "Airport", confirmed: true });
    expect(r.reply.text).toBe("How many tickets?");
    expect(r.view.options).toBeUndefined();
  });

  it("a tap on Yes does the same", async () => {
    const { h } = setup();
    await h.speak("Airport", 0.5);
    const r = await h.tap("option", "yes");
    expect(r.view.chips[0].value).toBe("Airport");
  });

  it("a no drops the value and asks the question again", async () => {
    const { h } = setup();
    await h.speak("Airport", 0.5);
    const r = await h.say("no");
    expect(r.view.chips).toEqual([]);
    expect(r.reply.text).toBe("Which station are you going to?");
    expect(r.view.options).toBeUndefined();
  });

  it("an answer that is not yes or no is asked again, then becomes tappable choices", async () => {
    const { h } = setup();
    await h.speak("Airport", 0.5);
    let r = await h.say("hmm");
    expect(r.reply.text).toBe("Did you mean Airport? Tap one below."); // once more
    expect(yesNo(r)).toEqual(["yes", "no"]);
    r = await h.say("hmm hmm");
    expect(r.view.options?.map((o) => o.id)).toEqual(["central", "central-park", "sector-12"]); // the slot's choices
  });

  it("giving a new value instead of answering is handled normally", async () => {
    const { h } = setup();
    await h.speak("Airport", 0.5);
    const r = await h.say("Central tak");
    expect(r.view.chips[0]).toMatchObject({ slot: "destination", value: "Central" });
  });

  it("the threshold is configurable", async () => {
    const strict = setup("ticketing", "en", { confidenceThreshold: 0.9 });
    expect((await strict.h.speak("two tickets to Airport", 0.8)).view.options).toBeDefined();
    const lax = setup("ticketing", "en", { confidenceThreshold: 0.5, criticalConfidence: 0.5 });
    expect((await lax.h.speak("two tickets to Airport", 0.8)).view.state).toBe("BROWSE");
  });

  it("several unsure values in one sentence are asked about one at a time", async () => {
    const { h } = setup();
    let r = await h.speak("two tickets to Airport", 0.4);
    expect(r.reply.text).toBe("Did you mean Airport? Tap one below.");
    r = await h.say("yes");
    expect(r.reply.text).toBe("Did you mean 2 adults? Tap one below."); // the next unsure value from the same sentence
    r = await h.say("yes");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards[0].price ?? 0).toBeGreaterThan(0);
  });
});

describe("speech-recognition scores the browser reports badly", () => {
  it("a score of 0 or nothing means 'not reported', so the parser's own checks decide", async () => {
    for (const score of [0, undefined, -1, 7, Number.NaN]) {
      const { h } = setup();
      const r = await h.speak("two tickets to Airport", score);
      expect(r.view.state, `score ${score}`).toBe("BROWSE");
    }
  });
});

describe("price and quantity are confirmed (PLAN 3.3)", () => {
  it("a middling score on a quantity asks 'is that right?' before going on", async () => {
    const { h } = setup();
    await h.say("Airport");
    const r = await h.speak("two tickets", 0.8); // passes 0.7 but is below the 0.9 critical bar
    expect(r.reply.text).toBe("Passengers: 2 adults. Is that right?");
    expect(r.view.chips.map((c) => c.slot)).not.toContain("passengers");
    expect(r.view.options?.[0].label).toBe("Yes, 2 adults");
    const done = await h.tap("option", "yes");
    expect(done.view.state).toBe("BROWSE");
    expect(done.view.chips.find((c) => c.slot === "passengers")).toMatchObject({ value: "2 adults", confirmed: true });
  });

  it("typed numbers are exact, so no early question", async () => {
    const { h } = setup();
    const r = await h.say("two tickets to Airport");
    expect(r.view.state).toBe("BROWSE");
  });

  it("a clear score is not interrupted", async () => {
    const { h } = setup();
    const r = await h.speak("two tickets to Airport", 0.97);
    expect(r.view.state).toBe("BROWSE");
  });

  it("the read-back before paying always shows quantity and total, and needs a clear yes", async () => {
    const { h, ports } = setup();
    await h.speak("two tickets to Airport", 0.99);
    await h.tap("option", "single");
    const r = await h.tap("button", "addon_no");
    expect(r.reply.text).toBe("Single journey for 2, total ₹80. Shall I go ahead?");
    expect(r.view.cart[0].qty).toBe(2);
    expect(r.view.total).toBe(80);
    await h.say("maybe");
    expect(ports.payment.created).toHaveLength(0);
    const paid = await h.say("yes");
    expect(paid.view.state).toBe("PAY");
    expect(paid.view.chips.find((c) => c.slot === "passengers")?.confirmed).toBe(true);
  });
});

describe("unusual values offer the nearest sensible ones", () => {
  it("a 57 inch TV offers 55, 50 and 65 (the nearest sizes that exist)", async () => {
    const { h } = setup("tv-retail", "en");
    const r = await h.say("57 inch");
    expect(r.view.options?.map((o) => o.id)).toEqual(["50", "55", "65"]);
    const done = await h.tap("option", "55");
    expect(done.view.chips[0]).toMatchObject({ slot: "size", value: "55 inch", confirmed: true });
  });

  it("twelve tickets offers 1 to 4", async () => {
    const { h } = setup("ticketing", "en");
    const r = await h.say("twelve tickets");
    expect(r.view.options?.map((o) => o.id)).toEqual(["1", "2", "3", "4"]);
  });
});

describe("after two misses: tappable choices from the pack's data", () => {
  it("budget, which has no list of names, still gets choices (slots.json `options`)", async () => {
    const { h } = setup("tv-retail", "en");
    await h.say("55 inch TV for cricket");
    let r = await h.say("blah blah");
    expect(r.view.options).toBeUndefined();
    r = await h.say("hmm hmm");
    expect(r.view.options?.map((o) => o.label)).toEqual(["up to ₹30,000", "up to ₹50,000", "up to ₹75,000"]);
    r = await h.tap("option", "50000");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips.find((c) => c.slot === "budget")?.value).toBe("up to ₹50,000");
  });

  it("a success resets the miss count", async () => {
    const { h } = setup();
    await h.say("blah blah");
    await h.say("Airport");
    const r = await h.say("hmm");
    expect(r.view.options).toBeUndefined(); // only one miss since the last success
  });
});

describe("recovery in Hindi", () => {
  it("asks in Devanagari with Devanagari yes/no labels", async () => {
    const { h } = setup("ticketing", "hi");
    const r = await h.speak("एयरपोर्ट", 0.5);
    expect(r.reply.text).toBe("क्या आपका मतलब एयरपोर्ट था? नीचे से छूएँ।");
    expect(r.view.options?.map((o) => o.label)).toEqual(["हाँ, एयरपोर्ट", "नहीं"]);
    const done = await h.say("हाँ");
    expect(done.view.chips[0].value).toBe("एयरपोर्ट");
  });
});

describe("a turn that meant nothing says so, so the voice side can stay quiet about other people's talk", () => {
  it("reports speech.not_understood for words about nothing in the store, and not for a real answer", async () => {
    const { h } = setup();
    const lost = await h.say("I told him the meeting is at five but he never listens, the blue bag, not the other one");
    expect(lost.events.map((e) => e.type)).toContain("speech.not_understood");
    const found = await h.say("Airport");
    expect(found.events.map((e) => e.type)).not.toContain("speech.not_understood");
  });
});
