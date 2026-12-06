import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { LlmNlu } from "@/modules/llm";
import type { LangCode } from "@/core/types";
import { fakeClient, reply } from "../llm/helpers";

function setup(
  respond: Parameters<typeof fakeClient>[0],
  pack: "ticketing" | "tv-retail" = "ticketing",
  lang: LangCode = "hinglish",
  nluOpts: { timeoutMs?: number } = {},
) {
  const client = fakeClient(respond);
  const llm = new LlmNlu({ client, ...nluOpts });
  const ports = createMockPorts();
  const engine = createEngine({ ports, defaultPack: pack, llm, newOrderId: () => "AIVA-1000" });
  return { client, llm, ports, h: createHarness(engine.handleTurn, { lang }) };
}
const types = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

describe("the model is a fallback for when the rules understood nothing", () => {
  it("fills a slot the rules could not read, then carries on with the rules' own questions", async () => {
    const { client, h } = setup(() => reply({ destination: "airport" }));
    const r = await h.say("vo bade wale station pe jaana hai jahan plane aate hain");
    expect(client.calls).toHaveLength(1);
    expect(r.view.chips[0]).toMatchObject({ slot: "destination", value: "Airport" });
    expect(r.reply.text).toBe("Kitne ticket chahiye?"); // the next question comes from the pack's template
    expect(r.view.state).toBe("DISCOVER");
  });

  it("is not asked when the rules understood the sentence", async () => {
    const { client, h } = setup(() => reply({ destination: "airport" }));
    await h.say("Central tak do ticket");
    expect(client.calls).toHaveLength(0);
  });

  it("is not asked for taps, live partials, timers, or once paying has started", async () => {
    const { client, h } = setup(() => reply({}));
    await h.say("Central tak do ticket");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    await h.idle("idle_8s");
    await h.partial("kuch bhi");
    await h.tap("button", "yes");
    expect(client.calls).toHaveLength(0);
    await h.say("gibberish words here"); // PAY: no model
    await h.tap("button", "pay_success");
    await h.say("gibberish again"); // BILL: the phone step stays with the rules
    expect(client.calls).toHaveLength(0);
  });

  it("is not asked when the live agent says it has already asked its own model", async () => {
    const { client, h } = setup(() => reply({ destination: "airport" }));
    await h.handle({ source: "typed", text: "vo bade wale station pe jaana hai jahan plane aate hain", noLlm: true });
    expect(client.calls).toHaveLength(0);
  });

  it("is not asked while a yes/no question is open or during a staff handoff", async () => {
    const { client, h } = setup(() => reply({}));
    await h.speak("Airport", 0.5); // opens "Did you mean Airport?"
    await h.say("hmm"); // not an answer, but the question is open
    await h.tap("button", "staff");
    await h.say("kuch bhi");
    expect(client.calls).toHaveLength(0);
  });
});

describe("what the model says is checked before the engine sees it", () => {
  it("an invented passenger count is dropped, so the customer is simply asked again", async () => {
    const { h, llm } = setup(() => reply({ passengers: 5 }));
    const r = await h.say("kuch kuch");
    expect(r.view.chips).toEqual([]);
    expect(r.reply.text).toBe("Sorry, samajh nahi aaya. Phir se bolenge?");
    expect(llm.stats().dropped).toBe(1);
  });

  it("a station that is not in the pack is dropped", async () => {
    const { h } = setup(() => reply({ destination: "mars-base" }));
    const r = await h.say("kahin door");
    expect(r.view.chips).toEqual([]);
  });

  it("an invented budget never reaches the search", async () => {
    const { h } = setup(() => reply({ size: 55, budget: 50000 }), "tv-retail", "en");
    const r = await h.say("something big for the match");
    expect(r.view.chips.map((c) => c.slot)).not.toContain("budget");
  });

  it("a model that says yes does not pay: that answer is invalid, and the rules ask for a clear yes", async () => {
    const { h, ports } = setup((call) => (call.user.includes("CONFIRM") ? { slots: {}, intent: "affirm", confidence: 1 } : reply({})));
    await h.say("Central tak do ticket");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    const r = await h.say("sab theek lagta hai chalo");
    expect(r.view.state).toBe("CONFIRM");
    expect(ports.payment.created).toHaveLength(0);
    expect(types(r)).toContain("module.degraded");
  });

  it("replies stay the pack's own text: a model never speaks to the customer or states a price", async () => {
    const { h } = setup(() => ({ slots: { destination: "airport" }, intent: "none", confidence: 0.9, say: "Your fare is Rs 9999" }));
    const r = await h.say("jahan plane aate hain");
    expect(r.reply.text).not.toMatch(/9999|fare is/);
    expect(r.reply.text).toBe("Kitne ticket chahiye?");
  });
});

describe("the same confidence and confirmation rules apply to what the model finds", () => {
  it("a quantity the model read from a spoken sentence is confirmed, never taken as certain", async () => {
    const { h } = setup(() => reply({ passengers: 3 }, "none", 0.99));
    await h.say("Airport");
    const r = await h.speak("teen sawari", 0.95); // the rules do not know 'sawari'
    expect(r.reply.text).toBe("Passengers: 3 adults. Kya ye sahi hai?");
    expect(r.view.options?.map((o) => o.id)).toEqual(["yes", "no"]);
    const done = await h.tap("option", "yes");
    expect(done.view.state).toBe("BROWSE");
    expect(done.view.chips.find((c) => c.slot === "passengers")).toMatchObject({ value: "3 adults", confirmed: true });
  });

  it("a low model confidence asks 'did you mean' first", async () => {
    const { h } = setup(() => reply({ destination: "airport" }, "none", 0.5));
    const r = await h.say("jahan plane aate hain");
    expect(r.reply.text).toBe("Kya aapka matlab Airport tha? Neeche se tap kariye.");
    expect(r.view.chips).toEqual([]);
  });

  it("an unusual size from the model offers the nearest real sizes", async () => {
    const { h } = setup(() => reply({ size: 57 }), "tv-retail", "en");
    const r = await h.say("fifty seven please");
    expect(r.view.options?.map((o) => o.id)).toEqual(["50", "55", "65"]);
  });

  it("an intent the model finds is handled like the rules': staff", async () => {
    const { h } = setup(() => reply({}, "staff", 0.9));
    const r = await h.say("mujhe kisi samajhdaar aadmi se milna hai");
    expect(r.view.banner).toBe("staff_requested");
    expect(types(r)).toContain("handoff.requested");
  });
});

describe("a model can not throw the customer's order away", () => {
  it('a model that answers "restart" to vague words is invalid: nothing is cleared', async () => {
    const { h } = setup((c) => (c.user.includes("Central") ? reply({}) : reply({}, "restart" as never, 0.9)));
    await h.say("Central tak do ticket");
    const r = await h.say("kuch aur");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips.map((c) => c.value)).toContain("Central");
    expect(types(r)).not.toContain("session.closed");
  });
});

describe("when the model fails, the customer gets the rules' answer", () => {
  it("an error, a timeout and a bad reply each fall back and are reported", async () => {
    const cases: [() => unknown, string][] = [
      [() => { throw new Error("llm_http_500"); }, "error"],
      [() => new Promise(() => {}), "timeout"],
      [() => "garbage", "invalid"],
    ];
    for (const [respond, reason] of cases) {
      const { h } = setup(respond as () => unknown, "ticketing", "hinglish", { timeoutMs: 30 });
      const r = await h.say("arre bhai kuch to batao");
      expect(r.reply.text).toBe("Sorry, samajh nahi aaya. Phir se bolenge?");
      expect(r.events).toContainEqual({ type: "module.degraded", module: "nlu.llm", reason });
    }
  });

  it("with no model at all the engine behaves exactly as before", async () => {
    const ports = createMockPorts();
    const engine = createEngine({ ports, defaultPack: "ticketing", llm: null });
    const h = createHarness(engine.handleTurn, { lang: "hinglish" });
    const r = await h.say("arre bhai kuch to batao");
    expect(r.reply.text).toBe("Sorry, samajh nahi aaya. Phir se bolenge?");
    expect(types(r)).not.toContain("module.degraded");
  });

  it("two failures in a row still end in tappable choices (the miss rule is unchanged)", async () => {
    const { h } = setup(() => { throw new Error("down"); });
    await h.say("kuch kuch");
    const r = await h.say("phir kuch");
    expect(r.view.options?.length).toBeGreaterThan(0);
  });
});

describe("repeated phrases are cheap", () => {
  it("the same unclear sentence from another customer is answered from the cache", async () => {
    const client = fakeClient(() => reply({ destination: "airport" }));
    const engine = createEngine({ ports: createMockPorts(), defaultPack: "ticketing", llm: new LlmNlu({ client }) });
    const first = createHarness(engine.handleTurn, { lang: "hinglish" });
    const second = createHarness(engine.handleTurn, { lang: "hinglish" });
    await first.say("jahan plane aate hain");
    const r = await second.say("jahan plane aate hain");
    expect(r.view.chips[0].value).toBe("Airport");
    expect(client.calls).toHaveLength(1);
  });
});
