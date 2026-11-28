import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts, MOCK_ITEMS } from "@/engine/testing/mocks";
import type { LangCode } from "@/core/types";

function setup(pack: "ticketing" | "tv-retail" = "ticketing", lang: LangCode = "hinglish", items = MOCK_ITEMS) {
  const ports = createMockPorts(items);
  const engine = createEngine({ ports, defaultPack: pack, newOrderId: () => "AIVA-1000" });
  const h = createHarness(engine.handleTurn, { lang });
  return { ports, engine, h };
}
const types = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

describe("ticketing: a whole purchase by typing (the acceptance flow)", () => {
  it("IDLE to END, with every rule on the way", async () => {
    const { ports, h } = setup();

    // Speak once: station and count are filled, the date defaults, three fares appear.
    let r = await h.say("Do ticket chahiye, Central tak");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips.map((c) => `${c.label}: ${c.value}`)).toEqual(["Kahan: Central", "Passengers: 2 adults", "Kab: Aaj"]);
    expect(r.view.cards).toHaveLength(3);
    expect(r.view.cards[0].price).toBe(80); // 2 x 40, from the catalog
    expect(types(r)).toEqual(expect.arrayContaining(["slot.filled"]));

    // Choose a fare: one add-on is offered.
    r = await h.tap("option", "single");
    expect(r.view.state).toBe("UPSELL");
    expect(r.view.cards).toHaveLength(1);
    expect(r.view.cards[0]).toMatchObject({ id: "addon_return", price: 70 });
    expect(r.view.total).toBe(80);

    // "nahi" declines it; the cart is read back.
    r = await h.say("nahi");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.cart).toEqual([{ id: "single", label: "Single journey", unitPrice: 40, qty: 2 }]);
    expect(r.reply.text).toContain("₹80");

    // Pay: a DEMO QR that cannot take money, and an order.
    r = await h.tap("button", "yes");
    expect(r.view.state).toBe("PAY");
    expect(r.view.paymentQr).toMatch(/^DEMO-UPI-NOT-PAYABLE:AIVA-1000:80$/);
    expect(r.events).toContainEqual({ type: "order.created", orderId: "AIVA-1000", total: 80 });

    r = await h.tap("button", "pay_success");
    expect(r.view.state).toBe("BILL");
    expect(r.events).toContainEqual({ type: "payment.success", orderId: "AIVA-1000" });
    expect(ports.payment.paid).toEqual(["AIVA-1000"]);

    // The receipt: simulated send, then the session is wiped.
    r = await h.tap("button", "phone:9876543212");
    expect(r.view.state).toBe("END");
    expect(r.reply.text).toContain("12");
    expect(ports.notify.sent).toHaveLength(1);
    expect(r.events).toContainEqual({ type: "bill.sent", channel: "whatsapp", simulated: true });
    expect(r.events).toContainEqual({ type: "session.closed", reason: "completed" });
    expect(ports.sessions.size).toBe(0);
  });

  it("asks only for what is missing, then skips what is filled", async () => {
    const { h } = setup();
    let r = await h.say("Central jaana hai");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.reply.text).toBe("Kitne ticket chahiye?"); // not the station again
    r = await h.say("teen log");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards[0].price).toBe(120); // 3 x 40
  });

  it("only a clear yes pays", async () => {
    const { h, ports } = setup();
    await h.say("do ticket Airport");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    let r = await h.say("haan nahi");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.reply.text).toMatch(/haan/i);
    r = await h.say("maybe");
    expect(r.view.state).toBe("CONFIRM");
    expect(ports.payment.created).toHaveLength(0);
    r = await h.say("haan ji");
    expect(r.view.state).toBe("PAY");
  });

  it("changing the passenger count at the read-back updates the cart", async () => {
    const { h } = setup();
    await h.say("do ticket Airport");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    const r = await h.say("nahi, 3 ticket");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.cart[0].qty).toBe(3);
    expect(r.view.total).toBe(120);
    expect(types(r)).toContain("slot.corrected");
  });

  it("a declined confirmation goes back to the fares", async () => {
    const { h } = setup();
    await h.say("do ticket Airport");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    const r = await h.tap("button", "no");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cart).toEqual([]);
    expect(r.view.cards).toHaveLength(3);
  });

  it("accepting the add-on puts it in the cart, per passenger", async () => {
    const { h } = setup();
    await h.say("do ticket Airport");
    await h.tap("option", "single");
    const r = await h.tap("button", "addon_yes");
    expect(r.view.cart.map((l) => [l.id, l.qty])).toEqual([["single", 2], ["addon_return", 2]]);
    expect(r.view.total).toBe(150);
  });

  it("the add-on is offered once", async () => {
    const { h } = setup();
    await h.say("do ticket Airport");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    await h.tap("button", "no"); // back to the fares
    const r = await h.tap("option", "single");
    expect(r.view.state).toBe("CONFIRM"); // not offered again
  });

  it("prices come only from the catalog", async () => {
    const dear = MOCK_ITEMS.map((i) => (i.id === "single" ? { ...i, price: 1000 } : i));
    const { h } = setup("ticketing", "en", dear);
    const r = await h.say("two tickets to Airport");
    expect(r.view.cards.find((c) => c.id === "single")?.price).toBe(2000); // 2 x the catalog's 1000
    expect(r.view.cards[0].id).toBe("return"); // cheapest first, by the catalog's prices
    await h.tap("option", "single");
    const c = await h.tap("button", "addon_no");
    expect(c.reply.text).toContain("₹2,000");
  });
});

describe("recovery, correction, staff and timers", () => {
  it("shows tappable options after two misses, and a tap fills the slot", async () => {
    const { h } = setup();
    let r = await h.say("blah blah");
    expect(r.view.options).toBeUndefined();
    r = await h.say("hmm hmm");
    expect(r.view.options?.length).toBeGreaterThan(0);
    expect(r.events).toContainEqual({ type: "recovery.options_shown", slot: "destination" });
    r = await h.tap("option", "airport");
    expect(r.view.chips[0]).toMatchObject({ slot: "destination", value: "Airport", confirmed: true });
    expect(r.view.options).toBeUndefined();
  });

  it("two stations at once: offers both", async () => {
    const { h } = setup("ticketing", "en");
    let r = await h.say("Airport or Central");
    expect(r.view.options?.map((o) => o.id)).toEqual(["airport", "central"]);
    r = await h.tap("option", "central");
    expect(r.view.chips[0].value).toBe("Central");
  });

  it("a low speech-recognition score asks 'did you mean' instead of guessing", async () => {
    const { h } = setup("ticketing", "en");
    const r = await h.speak("two tickets to Airport", 0.4);
    expect(r.view.options?.length).toBeGreaterThan(0);
    expect(r.reply.text).toMatch(/did you mean/i);
  });

  it("takes back a station in the same sentence", async () => {
    const { h } = setup();
    await h.say("Airport ke liye do ticket");
    const r = await h.say("Airport nahi, Central");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips[0].value).toBe("Central");
    expect(r.events).toContainEqual({ type: "slot.corrected", slot: "destination", from: "airport", to: "central" });
  });

  it("a chip tap reopens that detail", async () => {
    const { h } = setup();
    await h.say("Airport ke liye do ticket");
    const r = await h.tap("chip", "destination");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.view.chips.map((c) => c.slot)).not.toContain("destination");
    expect(r.reply.text).toBe("Kaunse station jaana hai?");
  });

  it("staff handoff from any step, and back", async () => {
    const { h } = setup();
    await h.say("Airport ke liye do ticket");
    let r = await h.say("staff se baat karni hai");
    expect(r.view.banner).toBe("staff_requested");
    expect(r.view.state).toBe("BROWSE");
    expect(types(r)).toContain("handoff.requested");
    const before = r.reply.text;
    r = await h.tap("button", "staff_cancel");
    expect(r.view.banner).toBeUndefined();
    expect(r.view.state).toBe("BROWSE");
    expect(r.reply.text).toBe(before);
  });

  it("start over wipes the session", async () => {
    const { h, ports } = setup();
    await h.say("Airport ke liye do ticket");
    const r = await h.tap("button", "restart");
    expect(r.view.state).toBe("IDLE");
    expect(r.view.chips).toEqual([]);
    expect(r.events).toContainEqual({ type: "session.closed", reason: "restart" });
    expect(ports.sessions.size).toBe(0);
  });

  it("8 s reprompts without losing the screen; 30 s wipes everything", async () => {
    const { h, ports } = setup();
    await h.say("Airport ke liye do ticket");
    let r = await h.idle("idle_8s");
    expect(r.view.banner).toBe("reprompt");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards).toHaveLength(3);
    r = await h.idle("idle_30s");
    expect(r.view.state).toBe("IDLE");
    expect(r.events).toContainEqual({ type: "session.closed", reason: "timeout" });
    expect(ports.sessions.size).toBe(0);
  });

  it("a live partial previews the cards and changes nothing", async () => {
    const { h, ports } = setup();
    const r = await h.partial("do ticket Airport");
    expect(r.view.cards).toHaveLength(3);
    expect(types(r)).toEqual(["speech.partial"]);
    expect(ports.sessions.size).toBe(0);
  });

  it("repeat says the last thing again", async () => {
    const { h } = setup();
    const first = await h.say("Central jaana hai");
    const r = await h.say("dobara bolo");
    expect(r.reply.text).toBe(first.reply.text);
  });
});

describe("tv-retail: discover, compare, buy", () => {
  it("asks only for use, then ranks for cricket and compares", async () => {
    const { h, ports } = setup("tv-retail");
    let r = await h.say("55 inch ka TV chahiye, budget pachas hazaar");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.view.chips.map((c) => c.value)).toEqual(["55 inch", "₹50,000 tak"]);
    expect(r.reply.text).toBe("Aap zyada tar kya dekhenge?");

    r = await h.say("cricket");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards.map((c) => c.id)).toEqual(["nova55", "aura55"]); // 120 Hz first for cricket, all under the budget
    expect(r.view.cards[0].badges).toContain("Sports ke liye accha");
    expect((await ports.sessions.get(h.sessionId))?.questionsAsked).toBe(1);

    r = await h.say("pehle do compare karo");
    expect(r.view.state).toBe("COMPARE");
    expect(r.view.compare?.columns).toEqual(["Nova 55", "Aura 55"]);
    expect(r.view.compare?.reason).toContain("3,500"); // 49,500 - 46,000, worked out from the catalog
    expect(r.view.compare?.rows[0]).toEqual({ label: "Price", values: ["₹49,500", "₹46,000"] });

    r = await h.tap("option", "nova55");
    expect(r.view.state).toBe("UPSELL");
    expect(r.view.cards[0]).toMatchObject({ id: "addon_mount", price: 1499 });

    r = await h.tap("button", "addon_yes");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.total).toBe(50999);

    r = await h.say("haan");
    expect(r.view.state).toBe("PAY");
    await h.tap("button", "pay_success");
    r = await h.tap("button", "skip_bill");
    expect(r.view.state).toBe("END");
    expect(ports.sessions.size).toBe(0);
  });

  it("corrects the size in a sentence and searches again", async () => {
    const { h } = setup("tv-retail");
    await h.say("55 inch, 50k budget, cricket ke liye");
    const r = await h.say("55 nahi, 50 inch");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips[0].value).toBe("50 inch");
    expect(r.view.cards.map((c) => c.id)).toEqual(["nova50", "vista50"]);
    expect(r.events).toContainEqual({ type: "slot.corrected", slot: "size", from: 55, to: 50 });
  });

  it("an empty result says so instead of showing nothing", async () => {
    const { h } = setup("tv-retail");
    const r = await h.say("65 inch TV, budget 20000, movies");
    expect(r.view.cards).toEqual([]);
    expect(r.reply.text).toMatch(/no TV|koi TV nahi/i);
  });

  it("answers a price question from the catalog", async () => {
    const { h } = setup("tv-retail", "en");
    await h.say("55 inch TV under fifty thousand for cricket");
    const r = await h.say("how much is it");
    expect(r.reply.text).toContain("₹49,500");
  });
});

describe("languages", () => {
  it("answers in Devanagari when the customer chose Hindi", async () => {
    const { h } = setup("ticketing", "hi");
    const r = await h.say("दो टिकट एयरपोर्ट");
    expect(r.view.state).toBe("BROWSE");
    expect(r.reply.text).toMatch(/[ऀ-ॿ]/);
    expect(r.view.chips[0].value).toBe("एयरपोर्ट");
  });

  it("Tamil and Thanglish use English text until reviewed", async () => {
    const { h } = setup("ticketing", "thanglish");
    const r = await h.say("two tickets to Airport");
    expect(r.view.state).toBe("BROWSE");
    expect(r.reply.text).toMatch(/tickets to Airport/);
  });
});
