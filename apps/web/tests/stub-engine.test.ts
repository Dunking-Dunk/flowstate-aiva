import { describe, expect, it } from "vitest";
import { stubHandleTurn } from "../fixtures/turns/stubEngine";
import type { TurnInput } from "@/core/types";

let n = 0;
function session(pack: "ticketing" | "tv-retail" = "ticketing") {
  const sessionId = `test_${n++}`;
  return (input: Omit<TurnInput, "sessionId" | "lang">) =>
    stubHandleTurn({ sessionId, lang: "hinglish", ...input }, pack);
}
const button = (value: string) => ({ source: "tap" as const, tap: { kind: "button" as const, value } });

describe("stub engine: typed ticket purchase", () => {
  it("walks IDLE to END with no mic", () => {
    const turn = session();
    let r = turn({ source: "typed", text: "Do ticket chahiye, Central tak" });
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards).toHaveLength(3);
    expect(r.view.cards[0].price).toBe(80);

    r = turn({ source: "tap", tap: { kind: "option", value: "single" } });
    expect(r.view.state).toBe("UPSELL");
    expect(r.view.cards[0].id).toBe("addon_return");

    r = turn({ source: "typed", text: "nahi" });
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.total).toBe(80);

    r = turn(button("yes"));
    expect(r.view.state).toBe("PAY");
    expect(r.view.paymentQr).toMatch(/^DEMO/);
    expect(r.events.some((e) => e.type === "order.created")).toBe(true);

    r = turn(button("pay_success"));
    expect(r.view.state).toBe("BILL");

    r = turn(button("phone:9876543212"));
    expect(r.view.state).toBe("END");
    expect(r.reply.text).toContain("12");
  });

  it("asks only for the missing detail", () => {
    const turn = session();
    const r = turn({ source: "typed", text: "Central jaana hai" });
    expect(r.view.state).toBe("DISCOVER");
    expect(r.view.chips.map((c) => c.slot)).toEqual(["destination"]);
  });

  it("gives tappable options after two misses", () => {
    const turn = session();
    turn({ source: "typed", text: "sentral stashun" });
    const r = turn({ source: "typed", text: "sentral" });
    expect(r.view.options?.length).toBeGreaterThan(0);
    expect(r.events).toContainEqual({ type: "recovery.options_shown", slot: "destination" });
  });

  it("hands off to staff from any step and comes back", () => {
    const turn = session();
    turn({ source: "typed", text: "two tickets to Airport" });
    let r = turn({ source: "typed", text: "staff se baat karni hai" });
    expect(r.view.banner).toBe("staff_requested");
    r = turn(button("staff_cancel"));
    expect(r.view.banner).toBeUndefined();
    expect(r.view.state).toBe("BROWSE");
  });

  it("reprompts at 8 s and wipes the session at 30 s", () => {
    const turn = session();
    turn({ source: "typed", text: "two tickets to Airport" });
    expect(turn({ source: "tap", system: "idle_8s" }).view.banner).toBe("reprompt");
    const r = turn({ source: "tap", system: "idle_30s" });
    expect(r.view.state).toBe("IDLE");
    expect(r.view.chips).toHaveLength(0);
    expect(r.events).toContainEqual({ type: "session.closed", reason: "timeout" });
  });
});

describe("stub engine: replies keep the current screen's content", () => {
  it("keeps the add-on offer through a reprompt", () => {
    const turn = session();
    turn({ source: "typed", text: "two tickets to Airport" });
    turn({ source: "tap", tap: { kind: "option", value: "single" } });
    const r = turn({ source: "tap", system: "idle_8s" });
    expect(r.view.state).toBe("UPSELL");
    expect(r.view.cards[0]?.id).toBe("addon_return");
  });

  it("keeps the compare table through staff handoff and back", () => {
    const turn = session("tv-retail");
    turn({ source: "typed", text: "50 inch TV, budget 50k" });
    turn({ source: "typed", text: "compare the first two" });
    turn(button("staff"));
    const r = turn(button("staff_cancel"));
    expect(r.view.state).toBe("COMPARE");
    expect(r.view.compare?.columns).toHaveLength(2);
    expect(r.view.cards).toHaveLength(2);
  });
});

describe("stub engine: TV purchase", () => {
  it("filters, compares and buys", () => {
    const turn = session("tv-retail");
    let r = turn({ source: "typed", text: "50 inch TV, budget 50k, for cricket" });
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards.length).toBeGreaterThanOrEqual(2);

    r = turn({ source: "typed", text: "pehle do compare karo" });
    expect(r.view.state).toBe("COMPARE");
    expect(r.view.compare?.columns).toHaveLength(2);

    r = turn({ source: "tap", tap: { kind: "option", value: r.view.cards[0].id } });
    expect(r.view.state).toBe("UPSELL");
    r = turn(button("addon_yes"));
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.cart).toHaveLength(2);
  });
});
