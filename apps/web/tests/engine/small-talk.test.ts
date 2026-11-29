import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import type { LangCode } from "@/core/types";

/** What a person says to a voice kiosk before and between requests. Heard in a live room: every "hello" got "Sorry, I didn't catch that". */
function setup(pack: "ticketing" | "tv-retail" = "ticketing", lang: LangCode = "en") {
  const ports = createMockPorts();
  const engine = createEngine({ ports, defaultPack: pack, newOrderId: () => "AIVA-1" });
  return { ports, h: createHarness(engine.handleTurn, { lang }) };
}
const types = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

describe("hello, can you hear me, what are the options", () => {
  it("a greeting is answered, and the question is asked again", async () => {
    const { h } = setup();
    const r = await h.say("Hello");
    expect(r.reply.text).toBe("Hello! Which station are you going to?");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.view.options).toBeUndefined();
  });

  it('"Hello. Can you hear me?" is answered as the hearing question', async () => {
    const { h } = setup();
    const r = await h.say("Hello. Can you hear me?");
    expect(r.reply.text).toBe("Yes, I can hear you. Which station are you going to?");
  });

  it("none of it counts as a miss: ten of them in a row never reach 'Sorry' or the tap screen", async () => {
    const { h } = setup();
    for (const said of ["Hello", "Hello?", "Can you hear me?", "Hello? Hello? Hello?", "Are you there", "hi", "hey there", "thanks", "hello", "can you hear me"]) {
      const r = await h.say(said);
      expect(r.reply.text, said).not.toMatch(/Sorry|didn't catch/);
      expect(r.view.options, said).toBeUndefined();
    }
  });

  it('"what are the options" shows the choices to tap, as the customer asked', async () => {
    const { h } = setup();
    const r = await h.say("So what is the options?");
    expect(r.reply.text).toBe("You can just tell me, or tap one below.");
    expect(r.view.options?.length).toBeGreaterThan(0);
    expect(types(r)).toContain("recovery.options_shown");
  });

  it("a tapped choice after 'help' is applied", async () => {
    const { h } = setup();
    await h.say("help");
    const r = await h.tap("option", "airport");
    expect(r.view.chips.map((c) => c.value)).toContain("Airport");
  });

  it("thanks is answered politely", async () => {
    const { h } = setup();
    const r = await h.say("thank you");
    expect(r.reply.text).toBe("You are welcome! Which station are you going to?");
  });

  it("mid-conversation it asks the same question again and changes nothing", async () => {
    const { h } = setup();
    const first = await h.say("two tickets to Central");
    const r = await h.say("hello?");
    expect(r.reply.text).toBe("Hello! Which ticket would you like?");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips).toEqual(first.view.chips);
    expect(r.view.cards).toEqual(first.view.cards);
  });

  it("at the confirm step a greeting does not pay and does not cancel", async () => {
    const { h, ports } = setup();
    await h.say("two tickets to Central");
    await h.tap("option", "single");
    await h.tap("button", "addon_no");
    const r = await h.say("can you hear me");
    expect(r.view.state).toBe("CONFIRM");
    expect(ports.payment.created).toHaveLength(0);
    expect(r.view.cart.length).toBeGreaterThan(0);
  });

  it("a request wins over a greeting: 'hello, two tickets to Central' is a request", async () => {
    const { h } = setup();
    const r = await h.say("hello, two tickets to Central");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.chips.map((c) => c.value)).toContain("Central");
  });

  it("staff and restart still win over small talk", async () => {
    const a = setup().h;
    expect((await a.say("hello I want to talk to the staff")).view.banner).toBe("staff_requested");
    const b = setup().h;
    await b.say("two tickets to Central");
    expect(types(await b.say("hello start over"))).toContain("session.closed");
  });

  it("works in the TV pack too, from the greeting screen", async () => {
    const { h } = setup("tv-retail");
    const r = await h.say("Hello can you hear me");
    expect(r.reply.text).toBe("Yes, I can hear you. What screen size, in inches?");
  });
});

describe("in every language", () => {
  const cases: [LangCode, string, RegExp, string, RegExp][] = [
    ["hi", "नमस्ते", /^नमस्ते!/, "क्या आप मुझे सुन सकते हैं", /सुनाई दे रहा है/],
    ["hinglish", "Namaste", /^Namaste!/, "kya aap mujhe sun sakte hain", /sunai de raha hai/],
    ["ta", "வணக்கம்", /^வணக்கம்!/, "கேட்கிறதா", /கேட்கிறது/],
    ["thanglish", "Vanakkam", /^Vanakkam!/, "ketkutha", /ketkudhu/],
  ];
  for (const [lang, hello, helloRe, hear, hearRe] of cases) {
    it(`${lang}: a greeting and a hearing check are answered, never "Sorry"`, async () => {
      const a = await setup("ticketing", lang).h.say(hello);
      expect(a.reply.text).toMatch(helloRe);
      expect(a.reply.text).not.toMatch(/Sorry|samajh nahi|puriyala|புரியவில்லை|समझ नहीं/);
      const b = await setup("ticketing", lang).h.say(hear);
      expect(b.reply.text).toMatch(hearRe);
    });
  }

  it("Tamil: 'help' (உதவி) shows choices instead of calling staff", async () => {
    const r = await setup("ticketing", "ta").h.say("உதவி");
    expect(r.view.banner).toBeUndefined();
    expect(r.view.options?.length).toBeGreaterThan(0);
  });

  it("Thanglish: 'help' shows choices instead of calling staff", async () => {
    const r = await setup("ticketing", "thanglish").h.say("help");
    expect(r.view.banner).toBeUndefined();
    expect(r.view.options?.length).toBeGreaterThan(0);
  });
});
