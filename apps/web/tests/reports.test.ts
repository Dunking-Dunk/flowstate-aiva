import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as data from "@/modules/postgres/data.mjs";
import { presetUpdates, takePresetUpdate, keepPreset } from "@/core/presetUpdates";
import { listPresets, presetOf } from "@/core/presets";
import { offeredPacks } from "@/core/verticals";

/** Phases 3 and 4 against a real database: seats, per-counter figures, and a shop's own preset versions. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe("a counter that does two things", () => {
  it("offers a second catalogue type only when it is a real, different one", () => {
    expect(offeredPacks({ activePack: "cinema-tickets", alsoSells: "cinema-snacks" })).toEqual(["cinema-tickets", "cinema-snacks"]);
    for (const alsoSells of [undefined, "none", "cinema-tickets", "no-such-pack"]) expect(offeredPacks({ activePack: "cinema-tickets", alsoSells })).toEqual(["cinema-tickets"]);
  });
});

describe.skipIf(!url)("phases 3 and 4 on a real database", () => {
  const schema = `t_reports_${Date.now()}`;
  let db: pg.Pool;
  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`create schema ${schema}`);
    await admin.end();
    db = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    await data.migrate(db, path.resolve(__dirname, "../../../db/migrations"));
    await data.createShop(db, { id: "plex", name: "Plex", vertical: "cinema-tickets" });
    await data.createKiosk(db, { id: "plex-1", shopId: "plex", name: "Box office", pack: "cinema-tickets" });
    await data.createKiosk(db, { id: "plex-2", shopId: "plex", name: "Snacks", pack: "cinema-snacks" });
  });
  afterAll(async () => {
    await db.query(`drop schema ${schema} cascade`);
    await db.end();
  });

  const soon = () => Date.now() + 60_000;

  it("two counters cannot hold one seat, even at the same moment", async () => {
    const show = "chola-moon@2026-12-10T18:30";
    const results = await Promise.all([data.holdSeats(db, "plex", "a", show, ["C4", "C5"], soon()), data.holdSeats(db, "plex", "b", show, ["C5", "C6"], soon())]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = results[0] ? "a" : "b";
    expect(await data.takenSeats(db, "plex", show, winner)).toEqual([]);
    expect(await data.takenSeats(db, "plex", show, "c")).toHaveLength(2);
    // Another shop's hall, and another time, are their own.
    expect(await data.takenSeats(db, "other", show, "c")).toEqual([]);
    await data.releaseSeats(db, "plex", winner);
    expect(await data.takenSeats(db, "plex", show, "c")).toEqual([]);
  });

  it("a counter order keeps its seats until it is paid, and cannot be paid once they went to somebody else", async () => {
    const show = "chola-moon@2026-12-10T21:45";
    const order = async (id: string, session: string, until: number) => {
      expect(await data.holdSeats(db, "plex", session, show, ["A1"], until)).toBe(true);
      await data.bookSeats(db, "plex", session, id, until);
      await data.recordOrder(db, { orderId: id, sessionId: session, pack: "cinema-tickets", total: 190, shopId: "plex", kioskId: "plex-1", payMethod: "counter", seats: 1, lines: [{ label: "Chola Moon, 9:45 pm (A1)", qty: 1, unitPrice: 190 }] });
    };
    await order("O-LATE", "late", Date.now() - 1000); // its time has run out
    await order("O-NEXT", "next", soon());
    expect(await data.markCounterPaid(db, "plex", "O-LATE", "staff")).toBe(false);
    expect(await data.markCounterPaid(db, "plex", "O-NEXT", "staff")).toBe(true);
    await data.releaseSeats(db, "plex", "next");
    expect(await data.takenSeats(db, "plex", show, "someone", Date.now() + 86_400_000)).toEqual(["A1"]); // sold for good
  });

  it("the counters add up to the shop", async () => {
    const at = Date.now();
    const sale = async (orderId: string, kioskId: string | undefined, total: number, label: string, paid: boolean) => {
      await data.recordOrder(db, { orderId, sessionId: orderId, pack: "cinema-snacks", total, ts: at, shopId: "plex", kioskId, payMethod: "counter", lines: [{ label, qty: 2, unitPrice: total / 2 }] });
      if (paid) await data.markPaid(db, orderId, at);
    };
    await sale("R1", "plex-2", 360, "Salted popcorn (large)", true);
    await sale("R2", "plex-2", 240, "Cola", false);
    await sale("R3", undefined, 100, "Cola", true);
    await data.recordHandoff(db, { sessionId: "R2", pack: "cinema-snacks", lang: "en", ts: at, shopId: "plex", kioskId: "plex-2" });

    const report = await data.counterReport(db, "plex", at - 1000);
    const row = (name: string | null) => report.counters.find((c) => c.name === name)!;
    expect(row("Snacks")).toMatchObject({ orders: 2, paid: 1, taken: 360, owed: 240, calls: 1 });
    expect(row(null)).toMatchObject({ orders: 1, taken: 100 });
    const whole = await data.shopUsage(db, "plex", at - 1000);
    expect(report.counters.reduce((n, c) => n + c.taken, 0)).toBe(whole.paidTotal);
    expect(report.counters.reduce((n, c) => n + c.orders, 0)).toBe(whole.orders);
    expect(report.items).toContainEqual({ label: "Salted popcorn", qty: 2, taken: 360 });
    expect(report.items).toContainEqual({ label: "Chola Moon", qty: 1, taken: 190 });
  });

  it("a shop keeps the preset it chose until it takes the update", async () => {
    await keepPreset(db, "plex", { preset: "snack-counter" });
    const shop = (await data.getShop(db, "plex"))!;
    const shipped = listPresets();
    expect(presetUpdates(shop.presets, shipped)).toEqual([]);

    const better = shipped.map((p) => (p.id === "snack-counter" ? { ...p, version: p.version + 1, manner: "Be even quicker." } : p));
    expect(presetUpdates(shop.presets, better)).toMatchObject([{ id: "snack-counter", from: 1, to: 2, changes: [{ what: "Assistant's manner", to: "Be even quicker." }] }]);
    const copy = shop.presets!["snack-counter"] as ReturnType<typeof listPresets>[number];
    expect(presetOf({ preset: "snack-counter", presetCopy: copy }, "cinema-snacks")?.manner).toBe(copy.manner);
    expect(await takePresetUpdate(db, "plex", "snack-counter", better)).toBe(true);
    expect(presetUpdates((await data.getShop(db, "plex"))!.presets, better)).toEqual([]);
    expect(await takePresetUpdate(db, "plex", "snack-counter", better)).toBe(false);
  });
});
