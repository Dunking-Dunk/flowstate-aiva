import { describe, expect, it } from "vitest";
import { buildMachine, eventsFrom, loadFlow, nextState, parseFlow } from "@/flow";

const walk = (packId: string, events: string[]) => {
  const machine = buildMachine(loadFlow(packId));
  let state = "IDLE";
  const seen = [state];
  for (const e of events) {
    const next = nextState(machine, state, e);
    expect(next, `${state} + ${e}`).not.toBeNull();
    state = next!;
    seen.push(state);
  }
  return seen;
};

describe("flow machine built from flow.json", () => {
  it("ticketing: IDLE to END", () => {
    expect(walk("ticketing", ["START", "SLOTS_FULL", "CHOSEN", "DECIDED", "AFFIRM", "PAID", "DONE"])).toEqual([
      "IDLE", "DISCOVER", "BROWSE", "UPSELL", "CONFIRM", "PAY", "BILL", "END",
    ]);
  });

  it("tv-retail: has a compare step and can go back", () => {
    expect(walk("tv-retail", ["START", "SLOTS_FULL", "COMPARE", "BACK", "COMPARE", "CHOSEN"])).toEqual([
      "IDLE", "DISCOVER", "BROWSE", "COMPARE", "BROWSE", "COMPARE", "UPSELL",
    ]);
  });

  it("ticketing has no compare step (the flow decides, not the code)", () => {
    const machine = buildMachine(loadFlow("ticketing"));
    expect(nextState(machine, "BROWSE", "COMPARE")).toBeNull();
    expect(eventsFrom(loadFlow("tv-retail"), "BROWSE")).toContain("COMPARE");
    expect(eventsFrom(loadFlow("ticketing"), "BROWSE")).not.toContain("COMPARE");
  });

  it("a denied confirmation goes back to browsing", () => {
    expect(walk("ticketing", ["START", "SLOTS_FULL", "CHOSEN", "DECIDED", "DENY"]).at(-1)).toBe("BROWSE");
  });

  it("a correction can send the customer back to ask again, and forward again", () => {
    expect(walk("ticketing", ["START", "SLOTS_FULL", "CHOSEN", "NEED_SLOTS", "SLOTS_FULL"]).at(-1)).toBe("BROWSE");
  });

  it("RESTART and TIMEOUT_30S work from every state that is not final", () => {
    const spec = loadFlow("tv-retail");
    const machine = buildMachine(spec);
    for (const state of Object.keys(spec.states).filter((s) => s !== "END")) {
      expect(nextState(machine, state, "RESTART"), state).toBe("IDLE");
      expect(nextState(machine, state, "TIMEOUT_30S"), state).toBe("END");
    }
  });

  it("refuses moves the flow does not allow", () => {
    const machine = buildMachine(loadFlow("ticketing"));
    expect(nextState(machine, "IDLE", "PAID")).toBeNull();
    expect(nextState(machine, "PAY", "AFFIRM")).toBeNull(); // paying is not confirmable twice
    expect(nextState(machine, "END", "START")).toBeNull();
  });
});

describe("flow spec validation", () => {
  const base = {
    id: "x", initial: "IDLE", slots: {}, catalog: { kind: "k" },
    states: { IDLE: { on: { START: "END" } }, END: { type: "final" } },
  };

  it("accepts a valid spec", () => {
    expect(parseFlow(base).maxQuestions).toBe(3);
  });

  it("rejects a transition to a state that does not exist", () => {
    expect(() => parseFlow({ ...base, states: { IDLE: { on: { START: "NOWHERE" } }, END: { type: "final" } } })).toThrow(/NOWHERE/);
  });

  it("rejects an unknown state name and a missing initial state", () => {
    expect(() => parseFlow({ ...base, states: { IDLE: {}, LOBBY: { type: "final" } } })).toThrow(/LOBBY/);
    expect(() => parseFlow({ ...base, initial: "DISCOVER" })).toThrow(/initial/);
  });

  it("both pack flows load", () => {
    expect(loadFlow("ticketing").catalog.quantityFrom).toBe("passengers");
    expect(loadFlow("tv-retail").catalog.filters).toEqual({ size: "$size", maxPrice: "$budget" });
  });
});
