import { describe, expect, it } from "vitest";
import { EventBus } from "@/core/events";
import { handleTurn } from "@/engine";

describe("EventBus", () => {
  it("delivers typed events with an envelope", () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.on("slot.filled", (e) => seen.push(`${e.sessionId}:${e.slot}`));
    bus.emit(
      { type: "slot.filled", slot: "destination", value: "Central" },
      { sessionId: "s1", pack: "ticketing", lang: "en" },
    );
    expect(seen).toEqual(["s1:destination"]);
  });
});

describe("engine stub", () => {
  it("returns a TurnResult with the reply, view and events", async () => {
    const r = await handleTurn({ sessionId: "s1", lang: "en", source: "typed", text: "hello" });
    expect(r.sessionId).toBe("s1");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.reply.text.length).toBeGreaterThan(0);
  });
});
