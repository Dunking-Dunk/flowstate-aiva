import { describe, expect, it } from "vitest";
import { handleTurn } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts, InMemorySessionStore } from "@/engine/testing/mocks";
import type { Session } from "@/core/types";

const session = (over: Partial<Session> = {}): Session => ({
  id: "s1",
  pack: "ticketing",
  lang: "en",
  state: "IDLE",
  slots: {},
  cart: [],
  questionsAsked: 0,
  misses: 0,
  upsellShown: false,
  startedAt: 0,
  lastActivity: 0,
  ...over,
});

describe("InMemorySessionStore", () => {
  it("stores copies, so callers cannot change a saved session by accident", async () => {
    const store = new InMemorySessionStore();
    const s = session();
    await store.set(s);
    s.state = "PAY";
    expect((await store.get("s1"))?.state).toBe("IDLE");
  });

  it("deletes a session (the 30 s reset wipes data)", async () => {
    const store = new InMemorySessionStore();
    await store.set(session());
    await store.delete("s1");
    expect(await store.get("s1")).toBeNull();
    expect(store.size).toBe(0);
  });
});

describe("MockCatalog", () => {
  const { catalog } = createMockPorts();

  it("filters TVs by size and budget", async () => {
    const tvs = await catalog.search({ filters: { pack: "tv-retail", size: 55, maxPrice: 48000 } });
    expect(tvs.map((t) => t.id)).toEqual(["aura55"]);
  });

  it("limits results to 3 by default", async () => {
    expect((await catalog.search({ filters: { pack: "tv-retail" } })).length).toBe(3);
  });

  it("looks items up by id and returns null for an unknown one", async () => {
    expect((await catalog.get("single"))?.price).toBe(40);
    expect(await catalog.get("nope")).toBeNull();
  });

  it("builds a compare table from catalog data only", async () => {
    const t = await catalog.compare(["nova50", "vista50"]);
    expect(t.columns).toEqual(["Nova 50", "Vista 50"]);
    expect(t.rows[0]).toEqual({ label: "Price", values: ["₹48,000", "₹42,000"] });
    expect(t.rows.map((r) => r.label)).toContain("hz");
  });
});

describe("MockPayment and MockNotify", () => {
  it("returns a DEMO QR that cannot be paid, and records calls", async () => {
    const { payment, notify } = createMockPorts();
    const qr = await payment.createQr({ orderId: "A1", total: 80 });
    expect(qr.demo).toBe(true);
    expect(qr.qr).toMatch(/^DEMO-UPI-NOT-PAYABLE/);
    await payment.simulateSuccess("A1");
    expect(payment.paid).toEqual(["A1"]);
    expect(await notify.send("whatsapp", "98xxxxxx12", { orderId: "A1", total: 80 })).toEqual({ simulated: true });
    expect(notify.sent).toHaveLength(1);
  });
});

describe("typed-sentence harness", () => {
  it("drives the engine one turn at a time and keeps a transcript", async () => {
    const h = createHarness(handleTurn, { lang: "en" });
    await h.say("hello");
    expect(h.last.sessionId).toBe(h.sessionId);
    expect(h.log).toHaveLength(1);
    expect(h.transcript()).toMatch(/^1\. \[\w+\] /);
  });

  it("sends taps, idle events and partials in the contract's shape", async () => {
    const seen: unknown[] = [];
    const h = createHarness(async (input) => {
      seen.push(input);
      return handleTurn(input);
    });
    await h.tap("button", "yes");
    await h.idle("idle_8s");
    await h.partial("pachas");
    expect(seen).toMatchObject([
      { source: "tap", tap: { kind: "button", value: "yes" } },
      { source: "tap", system: "idle_8s" },
      { source: "voice", text: "pachas", partial: true },
    ]);
  });
});
