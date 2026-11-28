import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { LangCode } from "@/core/types";
import { computeStats } from "@/modules/admin/stats";
import { readRecords } from "@/modules/analytics/logger";
import type { LogRecord } from "@/modules/analytics/records";

type Body = Record<string, unknown>;
const rec = (sessionId: string, ts: number, body: Body, pack = "ticketing", lang: LangCode = "en") =>
  ({ sessionId, ts, pack, lang, ...body }) as unknown as LogRecord;

const records: LogRecord[] = [
  // a: paid. One turn can jump straight to BROWSE.
  rec("a", 1, { type: "turn.state", state: "BROWSE" }),
  rec("a", 2, { type: "turn.state", state: "CONFIRM" }),
  rec("a", 3, { type: "order.created", orderId: "A1", total: 80 }),
  rec("a", 4, { type: "payment.success", orderId: "A1" }),
  // b: reached payment, then walked away
  rec("b", 10, { type: "turn.state", state: "PAY" }, "ticketing", "hi"),
  rec("b", 11, { type: "order.created", orderId: "B1", total: 40 }, "ticketing", "hi"),
  rec("a", 6, { type: "slot.filled", slot: "destination", value: "central" }),
  rec("a", 7, { type: "slot.corrected", slot: "destination", from: "central", to: "old-fort" }),
  rec("b", 9, { type: "slot.filled", slot: "destination", value: "old-fort" }, "ticketing", "hi"),
  rec("a", 8, { type: "session.closed", reason: "completed" }),
  rec("b", 12, { type: "session.closed", reason: "timeout" }, "ticketing", "hi"),
  rec("c", 19, { type: "slot.filled", slot: "budget", value: 50000 }, "tv-retail", "hinglish"),
  // c: needed options, then called staff
  rec("c", 20, { type: "turn.state", state: "DISCOVER" }, "tv-retail", "hinglish"),
  rec("c", 21, { type: "recovery.options_shown", slot: "budget" }, "tv-retail", "hinglish"),
  rec("c", 22, { type: "handoff.requested" }, "tv-retail", "hinglish"),
  // d: still at the kiosk
  rec("d", 99_000, { type: "turn.state", state: "UPSELL" }),
];

describe("admin stats", () => {
  const stats = computeStats(records, { now: 100_000 });

  it("counts sessions, orders, payments, staff calls and tap options", () => {
    expect(stats).toMatchObject({ sessions: 4, orders: 2, conversion: 0.5, paid: 1, handoffs: 1, noStaff: 3, notEnglish: 2 });
    expect(stats.salesValue).toBe(80); // b ordered but never paid
    expect(stats.languages[0]).toEqual({ lang: "en", count: 2 });
  });

  it("tallies what was finally asked for, and where it struggled", () => {
    expect(stats.asked).toEqual([
      { title: "Station", rows: [{ label: "Old Fort", count: 2 }] },
      { title: "TV budget", rows: [{ label: "₹30,001 to ₹50,000", count: 1 }] },
    ]);
    expect(stats.struggled).toEqual([
      { detail: "Budget", tapOptions: 1, corrected: 0 },
      { detail: "Destination", tapOptions: 0, corrected: 1 },
    ]);
  });

  it("counts every earlier step as reached, and finds the biggest drop", () => {
    expect(stats.funnel.map((f) => f.count)).toEqual([4, 3, 3, 2, 2, 1]);
    expect(stats.biggestDrop).toEqual({ from: "Started", to: "Saw options", lost: 1 });
  });

  it("lists the newest session first with its outcome", () => {
    expect(stats.recent.map((s) => [s.id, s.outcome])).toEqual([
      ["d", "In progress"],
      ["c", "Staff called"],
      ["b", "Timed out"],
      ["a", "Paid"],
    ]);
    expect(stats.recent.find((s) => s.id === "b")?.step).toBe(4);
  });

  it("does not call a session paid just because it reached the bill state without payment", () => {
    const s = computeStats([rec("x", 1, { type: "turn.state", state: "END" })], { now: 200_000 });
    expect(s.funnel.at(-1)?.count).toBe(0);
    expect(s.recent[0].outcome).toBe("Left");
  });

  it("counts a reused id as a new shopper after a close", () => {
    const reused = computeStats(
      [
        rec("k", 1, { type: "order.created", orderId: "1", total: 80 }),
        rec("k", 2, { type: "payment.success", orderId: "1" }),
        rec("k", 3, { type: "session.closed", reason: "completed" }),
        rec("k", 4, { type: "turn.state", state: "BROWSE" }),
        rec("k", 5, { type: "session.closed", reason: "restart" }),
        rec("k", 6, { type: "turn.state", state: "BROWSE" }),
      ],
      { now: 200_000 },
    );
    expect(reused).toMatchObject({ sessions: 3, paid: 1, salesValue: 80 });
    expect(reused.recent.map((s) => s.outcome)).toEqual(["Left", "Started over", "Paid"]);
  });

  it("does not count a close with nothing before it, and keeps a quiet shopper in progress", () => {
    expect(computeStats([rec("n", 1, { type: "session.closed", reason: "restart" })]).sessions).toBe(0);
    const quiet = computeStats([rec("q", 1_000, { type: "turn.state", state: "BROWSE" })], { now: 61_000 });
    expect(quiet.recent[0].outcome).toBe("In progress");
  });

  it("filters by pack and copes with an empty log", () => {
    expect(computeStats(records, { pack: "tv-retail" }).sessions).toBe(1);
    expect(computeStats([])).toMatchObject({ sessions: 0, conversion: null, biggestDrop: null });
  });

  it("reads the seed script's data", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aiva-adm-")), "events.jsonl");
    const script = path.resolve(__dirname, "../../../scripts/seed-events.mjs");
    execFileSync(process.execPath, [script, "--out", file], { stdio: "pipe" });
    const seeded = computeStats(readRecords(file));
    expect(seeded.sessions).toBe(40);
    expect(seeded.hasSampleData).toBe(true);
    expect(seeded.recent).toHaveLength(20);
    const counts = seeded.funnel.map((f) => f.count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(seeded.paid).toBeGreaterThan(0);
    expect(seeded.salesValue).toBeGreaterThan(0);
    expect(seeded.asked.map((a) => a.title)).toEqual(["Station", "TV size", "TV budget", "TV use"]);
    expect(seeded.struggled.length).toBeGreaterThan(0);
  });
});
