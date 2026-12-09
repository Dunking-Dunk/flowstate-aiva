import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts, MOCK_ITEMS } from "@/engine/testing/mocks";
import { turnRecord } from "@/modules/analytics/conversations";

function setup() {
  const ports = createMockPorts(MOCK_ITEMS);
  const engine = createEngine({ ports, defaultPack: "ticketing", newOrderId: () => "AIVA-1000" });
  return { ports, h: createHarness(engine.handleTurn, { lang: "en" }) };
}

describe("greet: the camera saw someone stop at the kiosk", () => {
  it("says hello and starts nothing", async () => {
    const { h, ports } = setup();
    const r = await h.idle("greet");
    expect(r.reply.text.length).toBeGreaterThan(0);
    expect(r.view.state).toBe("IDLE");
    expect(r.view.cards).toEqual([]);
    expect(r.events.map((e) => e.type)).not.toContain("session.closed");
    expect(ports.sessions.size).toBe(1);
  });

  it("does not disturb an order that is under way, and does not count as the customer being active", async () => {
    const { h, ports } = setup();
    const sid = h.sessionId;
    await h.say("Airport ke liye do ticket");
    const before = (await ports.sessions.get(sid))!;
    const r = await h.idle("greet");
    const after = (await ports.sessions.get(sid))!;
    expect(r.view.state).toBe(before.state);
    expect(after.slots).toEqual(before.slots);
    expect(after.lastActivity).toBe(before.lastActivity);
  });

  it("is written in the conversation log as the kiosk's own, not as something the customer said", () => {
    const rec = turnRecord(
      { sessionId: "s1", lang: "en", source: "tap", system: "greet" },
      { sessionId: "s1", reply: { text: "Hello" }, view: { state: "IDLE", chips: [], cards: [], cart: [], total: 0 }, events: [] } as never,
      "ticketing",
    );
    expect(rec).toMatchObject({ kind: "system", tap: "greet" });
  });
});
