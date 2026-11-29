import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { EventBus } from "@/core/events";
import { MemorySessionStore } from "@/core/sessionStore";
import type { Session } from "@/core/types";
import { appendRecord, attachJsonlLogger, readRecords } from "@/modules/analytics/logger";
import { maskRecord, type LogRecord } from "@/modules/analytics/records";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-data-"));
const ctx = { sessionId: "s1", pack: "ticketing", lang: "en" as const };

const session = (id: string): Session => ({
  id, pack: "ticketing", lang: "en", state: "IDLE", slots: {}, cart: [],
  questionsAsked: 0, misses: 0, upsellShown: false, startedAt: 0, lastActivity: 0,
});

describe("session store", () => {
  it("keeps copies, deletes, and expires abandoned sessions", async () => {
    let now = 1000;
    const store = new MemorySessionStore(500, () => now);
    const original = session("a");
    await store.set(original);
    original.misses = 9;
    expect((await store.get("a"))?.misses).toBe(0);
    await store.delete("a");
    expect(await store.get("a")).toBeNull();
    await store.set(session("b"));
    now += 501;
    expect(await store.get("b")).toBeNull();
    expect(store.size).toBe(0);
  });
});

describe("waiting for staff", () => {
  it("keeps a held session past the usual limit, until the next save", async () => {
    let now = 0;
    const store = new MemorySessionStore(500, () => now);
    await store.set(session("a"));
    store.hold("a", 5000);
    now = 4000;
    expect(await store.get("a")).not.toBeNull();
    await store.set(session("a"));
    now = 4600;
    expect(await store.get("a")).toBeNull();
  });
});

describe("event log", () => {
  const mask = (slot: string, value: unknown) =>
    (maskRecord({ type: "slot.filled", slot, value, ...ctx, ts: 1 }) as unknown as { value: unknown }).value;

  it("masks phone numbers in any script and leaves prices and counts alone", () => {
    expect(mask("note", "call 98765 43210 now")).toBe("call xxxxxxxx10 now");
    expect(mask("note", "९८७६५४३२१०")).toBe("xxxxxxxx१०");
    expect(mask("note", 9876543210)).toBe("xxxxxxxx10");
    expect(mask("phone", "1234")).toBe("[hidden]");
    expect(mask("budget", 50000)).toBe(50000);
    expect(mask("budget", 1000000)).toBe(1000000);
    expect(mask("budget", 9876543210)).toBe("xxxxxxxx10"); // a phone number read as a budget
    expect(mask("note", "98765.43210 or (987) 654-3210")).not.toMatch(/43210|654/);
  });

  it("writes bus events but not partial speech, and survives a failing subscriber", () => {
    const file = path.join(dir, "log.jsonl");
    const bus = new EventBus();
    bus.onAny(() => {
      throw new Error("boom");
    });
    attachJsonlLogger(bus, file);
    const original = console.error;
    console.error = () => {};
    bus.emit({ type: "speech.partial", text: "hello" }, ctx);
    bus.emit({ type: "handoff.requested" }, ctx);
    console.error = original;
    fs.appendFileSync(file, "{half a li");
    expect(readRecords(file).map((r) => r.type)).toEqual(["handoff.requested"]);
  });

  it("seed script writes readable records and refuses to overwrite", () => {
    const script = path.resolve(__dirname, "../../../../scripts/seed-events.mjs");
    const file = path.join(dir, "seed.jsonl");
    const run = () => execFileSync(process.execPath, [script, "--out", file, "--sessions", "20"], { stdio: "pipe" });
    run();
    const records = readRecords(file);
    expect(new Set(records.map((r) => r.sessionId)).size).toBe(20);
    expect(records.some((r) => r.type === "order.created")).toBe(true);
    expect(run).toThrow();
  });
});

describe("damaged log", () => {
  it("starts a new line after a half-written one", () => {
    const file = path.join(dir, "half.jsonl");
    fs.writeFileSync(file, '{"half');
    appendRecord({ type: "handoff.requested", ...ctx, ts: 1 } as LogRecord, file);
    expect(readRecords(file)).toHaveLength(1);
  });
});

describe("POST /api/turn", () => {
  let POST: (req: Request) => Promise<Response>;
  let records: () => LogRecord[];

  beforeAll(async () => {
    process.env.DATA_DIR = dir;
    process.env.TENANT_CONFIG = path.resolve(__dirname, "../../../../tenant.config.json");
    const { vi } = await import("vitest");
    vi.resetModules(); // so core/paths picks up the temporary data folder
    ({ POST } = await import("@/app/api/turn/route"));
    records = () => readRecords(path.join(dir, "events.jsonl"));
  });

  const post = (body: unknown) =>
    POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(body) }));

  it("rejects bad input", async () => {
    const res = await post({ sessionId: "s1", lang: "fr", source: "typed" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ fields: ["lang"] });
  });

  it("answers a turn and records each new state once", async () => {
    const turn = { sessionId: "api-1", lang: "en", source: "typed", text: "purple monkey dishwasher" }; // nothing the kiosk can read
    expect((await post(turn)).status).toBe(200);
    await post(turn);
    const mine = records().filter((r) => r.sessionId === "api-1");
    expect(mine.filter((r) => r.type === "turn.state")).toHaveLength(1);
    // Two unclear turns in a row make the engine offer tap options.
    expect(mine.map((r) => r.type)).toContain("recovery.options_shown");
    expect(mine[0].pack).toBe("ticketing");
  });
});
