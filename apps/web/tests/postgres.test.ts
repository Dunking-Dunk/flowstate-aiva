import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Session, TurnInput, TurnResult } from "@/core/types";
import { CatalogFileSchema } from "@/modules/catalog/schema";
import * as data from "@/modules/postgres/data.mjs";

/**
 * The database layer against a REAL Postgres (`make db`, or the service container in CI). Set TEST_DATABASE_URL to run them; without it they are skipped.
 * Each file works in its own schema, so it never touches the real tables and can run next to the others.
 */
const URL = process.env.TEST_DATABASE_URL?.trim();
const MIGRATIONS = path.resolve(__dirname, "../../../db/migrations");
const PACKS = path.resolve(__dirname, "../../../packs");
const schema = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;

const urlFor = (s: string) => {
  const u = new globalThis.URL(URL!);
  u.searchParams.set("options", `-c search_path=${s}`);
  return u.toString();
};
const shipped = (pack: string) => JSON.parse(fs.readFileSync(path.join(PACKS, "vertical", pack, "catalog.json"), "utf8"));
const until = async (check: () => Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

describe.skipIf(!URL)("postgres data layer", () => {
  let admin: pg.Pool;
  let db: pg.Pool;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: URL, max: 1 });
    await admin.query(`create schema ${schema}`);
    db = new pg.Pool({ connectionString: urlFor(schema), max: 4 });
    process.env.DATABASE_URL = urlFor(schema);
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
  });
  afterAll(async () => {
    await db?.end();
    await (globalThis as { __aivaPg?: pg.Pool }).__aivaPg?.end().catch(() => {});
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    delete process.env.DATABASE_URL;
    await admin?.query(`drop schema ${schema} cascade`);
    await admin?.end();
  });

  it("applies the migrations once, in order, and again does nothing", async () => {
    const first = await data.migrate(db, MIGRATIONS);
    expect(first[0]).toBe("0001_init.sql");
    expect(await data.migrate(db, MIGRATIONS)).toEqual([]);
    expect((await data.migrationStatus(db, MIGRATIONS)).every((m) => m.applied)).toBe(true);
    const tables = (await db.query("select table_name from information_schema.tables where table_schema = $1", [schema])).rows.map((r) => r.table_name);
    for (const t of ["catalog_items", "catalog_history", "sessions", "turns", "events", "orders", "order_lines", "handoffs", "settings_versions", "audit_log"]) expect(tables).toContain(t);
  });

  it("two copies of the app starting together do not both migrate", async () => {
    const other = `${schema}_b`;
    await admin.query(`create schema ${other}`);
    const pool = new pg.Pool({ connectionString: urlFor(other), max: 4 });
    try {
      const [a, b] = await Promise.all([data.migrate(pool, MIGRATIONS), data.migrate(pool, MIGRATIONS)]);
      expect([...a, ...b]).toEqual(["0001_init.sql"]); // applied by exactly one of them
    } finally {
      await pool.end();
      await admin.query(`drop schema ${other} cascade`);
    }
  });

  it("a failing migration is rolled back whole and reported", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-mig-"));
    fs.writeFileSync(path.join(dir, "0001_a.sql"), "create table half_a (id int);");
    fs.writeFileSync(path.join(dir, "0002_bad.sql"), "create table half_b (id int); select * from does_not_exist;");
    const other = `${schema}_c`;
    await admin.query(`create schema ${other}`);
    const pool = new pg.Pool({ connectionString: urlFor(other), max: 2 });
    try {
      await expect(data.migrate(pool, dir)).rejects.toThrow(/0002_bad.sql failed/);
      const tables = (await pool.query("select table_name from information_schema.tables where table_schema = $1", [other])).rows.map((r) => r.table_name);
      expect(tables).toContain("half_a"); // the first file stays applied
      expect(tables).not.toContain("half_b"); // the failed one left nothing behind
    } finally {
      await pool.end();
      await admin.query(`drop schema ${other} cascade`);
    }
  });

  describe("catalog", () => {
    it("copies a catalog in, round-trips to the same file, and a second copy writes nothing", async () => {
      const file = shipped("tv-retail");
      expect(await data.syncCatalog(db, file, { by: "import" })).toMatchObject({ added: file.items.length, changed: 0, deleted: 0 });
      const back = await data.loadCatalogFile(db, "tv-retail");
      expect(CatalogFileSchema.safeParse(back).success).toBe(true);
      expect(back!.items.map((i) => [i.id, i.label, i.price])).toEqual(file.items.map((i: { id: string; label: string; price: number }) => [i.id, i.label, i.price]));
      expect(data.canonical(back!.items[0].attrs)).toBe(data.canonical(file.items[0].attrs ?? {}));
      const before = Number((await db.query("select count(*) from catalog_history")).rows[0].count);
      expect(await data.syncCatalog(db, file)).toMatchObject({ added: 0, changed: 0, deleted: 0, same: file.items.length }); // key order in jsonb is not a change
      expect(Number((await db.query("select count(*) from catalog_history")).rows[0].count)).toBe(before);
    });

    it("keeps a history row for every price change, addition and removal", async () => {
      const file = structuredClone(shipped("ticketing"));
      await data.syncCatalog(db, file);
      const [first, second] = file.items;
      first.price += 5; // changed
      file.items.splice(1, 1); // removed
      file.items.push({ id: "extra-pass", label: "Extra pass", price: 7, attrs: {} }); // added
      expect(await data.syncCatalog(db, file, { by: "tester" })).toMatchObject({ added: 1, changed: 1, deleted: 1 });
      const rows = (await db.query("select item_id, change, old_price, new_price, changed_by from catalog_history where pack = 'ticketing' and changed_by = 'tester' order by id")).rows;
      expect(rows.find((r) => r.item_id === first.id)).toMatchObject({ change: "changed", new_price: first.price, old_price: first.price - 5 });
      expect(rows.find((r) => r.item_id === second.id)).toMatchObject({ change: "deleted", new_price: null });
      expect(rows.find((r) => r.item_id === "extra-pass")).toMatchObject({ change: "added", new_price: 7 });
      expect((await data.loadCatalogFile(db, "ticketing"))!.items.map((i) => i.id)).not.toContain(second.id);
    });

    it("refuses a negative price at the database too", async () => {
      await expect(db.query("insert into catalog_items (pack, id, label, price) values ('tv-retail', 'bad', 'Bad', -1)")).rejects.toThrow();
    });

    it("serves the same answers as the file catalog, from memory, and notices a change within the check interval", async () => {
      process.env.CATALOG_CHECK_MS = "0";
      vi.resetModules();
      const { postgresCatalog, forgetCatalog } = await import("@/modules/postgres/catalog");
      const { loadCatalog } = await import("@/modules/catalog/catalog");
      forgetCatalog("tv-retail");
      const fromDb = (await postgresCatalog("tv-retail"))!;
      const fromFile = loadCatalog("tv-retail", PACKS);
      const queries: Parameters<typeof fromDb.search>[0][] = [{ text: "aura" }, { filters: { size: 55 }, limit: 5 }, { filters: { maxPrice: 40000, use_case: "cricket" }, limit: 3 }];
      for (const q of queries) {
        expect((await fromDb.search(q)).map((i) => i.id)).toEqual((await fromFile.search(q)).map((i) => i.id));
      }
      expect(await fromDb.compare(["aura55", "nova55"])).toEqual(await fromFile.compare(["aura55", "nova55"]));
      const file = shipped("tv-retail");
      file.items.find((i: { id: string }) => i.id === "aura55").price = 1111;
      await data.syncCatalog(db, file);
      await postgresCatalog("tv-retail"); // starts the background check
      expect(await until(async () => (await (await postgresCatalog("tv-retail"))!.get("aura55"))?.price === 1111)).toBe(true);
      delete process.env.CATALOG_CHECK_MS;
    });
  });

  describe("sessions", () => {
    const session = (id: string): Session =>
      ({ id, pack: "chennai-metro", lang: "en", state: "BROWSE", slots: { destination: { value: "guindy", confidence: 1, confirmed: true } }, cart: [], questionsAsked: 0, misses: 0, upsellShown: false, startedAt: 1, lastActivity: 2 }) as unknown as Session;

    it("a session saved by one copy is found by another that never saw it (a restart)", async () => {
      const { PostgresSessionStore } = await import("@/modules/postgres/sessions");
      const one = new PostgresSessionStore();
      await one.set(session("s-restart"));
      expect(await until(async () => (await db.query("select 1 from sessions where id = 's-restart'")).rowCount === 1)).toBe(true);
      const two = new PostgresSessionStore(); // empty memory: reads the database
      expect((await two.get("s-restart"))?.slots.destination.value).toBe("guindy");
      expect(await two.get("s-nobody")).toBeNull();
    });

    it("a delete is not undone by a save that was still on its way", async () => {
      const { PostgresSessionStore } = await import("@/modules/postgres/sessions");
      const store = new PostgresSessionStore();
      for (let i = 0; i < 5; i++) await store.set(session("s-order"));
      await store.delete("s-order");
      await new Promise((r) => setTimeout(r, 400));
      expect((await db.query("select 1 from sessions where id = 's-order'")).rowCount).toBe(0);
      expect(await new PostgresSessionStore().get("s-order")).toBeNull();
    });

    it("an expired session is not returned, and the sweep removes it", async () => {
      await data.saveSession(db, session("s-old"), 60_000);
      await db.query("update sessions set expires_at = now() - interval '1 second' where id = 's-old'");
      expect(await data.loadSession(db, "s-old")).toBeNull();
      expect(await data.sweepSessions(db)).toBeGreaterThanOrEqual(1);
    });

    it("holding a session (staff called) lengthens its life in the database", async () => {
      await data.saveSession(db, session("s-hold"), 1_000);
      await data.extendSession(db, "s-hold", 2 * 60 * 60 * 1000);
      const hours = (await db.query("select extract(epoch from expires_at - now()) / 3600 as h from sessions where id = 's-hold'")).rows[0].h;
      expect(Number(hours)).toBeGreaterThan(1.9);
    });
  });

  describe("what happened", () => {
    it("writes turns, events, orders (with lines and payment), handoffs, settings and audit rows", async () => {
      await data.insertTurn(db, { ts: 1_700_000_000_000, sessionId: "s1", pack: "chennai-metro", lang: "en", kind: "typed", said: "two to egmore", reply: "ok", state: "BROWSE", chips: ["To: Egmore"], cards: ["Single ₹20"], options: [], cart: [], total: 0, events: [], banner: undefined });
      await data.insertEvent(db, { type: "cart.updated", sessionId: "s1", ts: 1_700_000_000_500, pack: "chennai-metro", lang: "en", total: 40, lines: 1 });
      await data.recordOrder(db, { orderId: "o-1", sessionId: "s1", pack: "chennai-metro", total: 40, ts: 1_700_000_001_000, lines: [{ label: "Return journey", qty: 2, unitPrice: 20 }] });
      await data.recordOrder(db, { orderId: "o-1", sessionId: "s1", pack: "chennai-metro", total: 40, lines: [{ label: "Return journey", qty: 2, unitPrice: 20 }] }); // the same order twice is one order
      await data.markPaid(db, "o-1", 1_700_000_002_000);
      await data.recordHandoff(db, { sessionId: "s1", pack: "chennai-metro", lang: "en" });
      await data.insertSettings(db, "changed", ["thresholds.maxQuestions"], { thresholds: { maxQuestions: 2 } });
      await data.insertAudit(db, "pack", "item.changed", "tv-retail", { detail: "aura55" });
      expect((await db.query("select said, chips, cards from turns where session_id = 's1'")).rows[0]).toMatchObject({ said: "two to egmore", chips: ["To: Egmore"], cards: ["Single ₹20"] });
      expect((await db.query("select type, payload from events where session_id = 's1'")).rows[0]).toMatchObject({ type: "cart.updated", payload: { total: 40, lines: 1 } });
      expect((await db.query("select count(*)::int as n from orders where order_id = 'o-1'")).rows[0].n).toBe(1);
      expect((await db.query("select item_label, qty, unit_price from order_lines where order_id = 'o-1'")).rows).toEqual([{ item_label: "Return journey", qty: 2, unit_price: 20 }]);
      expect((await db.query("select paid_at is not null as paid from orders where order_id = 'o-1'")).rows[0].paid).toBe(true);
      expect((await db.query("select resolved_at from handoffs where session_id = 's1'")).rows[0].resolved_at).toBeNull();
      expect((await db.query("select changed_keys from settings_versions order by id desc limit 1")).rows[0].changed_keys).toEqual(["thresholds.maxQuestions"]);
      expect((await db.query("select source, what from audit_log order by id desc limit 1")).rows[0]).toEqual({ source: "pack", what: "item.changed" });
    });
  });

  describe("the import can run any time", () => {
    it("a row already in the database is not copied again, and a new one is", async () => {
      const turn = { ts: 1_600_000_000_000, sessionId: "s-imp", pack: "chennai-metro", lang: "en", kind: "typed", said: "hello", reply: "Hi", state: "DISCOVER" };
      const event = { type: "slot.filled", sessionId: "s-imp", ts: 1_600_000_000_100, pack: "chennai-metro", lang: "en", slot: "destination", value: "guindy" };
      for (let i = 0; i < 3; i++) {
        await data.insertTurn(db, turn, { onlyNew: true });
        await data.insertEvent(db, event, { onlyNew: true });
        await data.insertAudit(db, "pack", "item.added", "tv-retail", { detail: "x1" }, 1_600_000_000_200, { onlyNew: true });
        await data.recordHandoff(db, { sessionId: "s-imp", pack: "chennai-metro", lang: "en", ts: 1_600_000_000_300 }, { onlyNew: true });
        await data.insertSettings(db, "imported", [], { a: 1 }, undefined, { onlyNew: true });
      }
      await data.insertTurn(db, { ...turn, ts: turn.ts + 1, said: "again" }, { onlyNew: true });
      const n = async (sql: string) => Number((await db.query(sql)).rows[0].n);
      expect(await n("select count(*) n from turns where session_id = 's-imp'")).toBe(2);
      expect(await n("select count(*) n from events where session_id = 's-imp'")).toBe(1);
      expect(await n("select count(*) n from audit_log where detail = '{\"detail\": \"x1\"}'::jsonb")).toBe(1);
      expect(await n("select count(*) n from handoffs where session_id = 's-imp'")).toBe(1);
      expect(await n("select count(*) n from settings_versions where what = 'imported'")).toBe(1);
      // the live app's own writes (no onlyNew) are never skipped: two identical events in one millisecond are two events
      await data.insertEvent(db, { ...event, sessionId: "s-live" });
      await data.insertEvent(db, { ...event, sessionId: "s-live" });
      expect(await n("select count(*) n from events where session_id = 's-live'")).toBe(2);
    });
  });

  describe("orders written in the same instant", () => {
    it("a payment that follows its order immediately is still recorded against it, and a staff call after it too", async () => {
      vi.resetModules();
      const { mirrorOrder, mirrorEvent } = await import("@/modules/postgres/mirror");
      const cart = [{ id: "nova55", label: "Nova 55", qty: 1, unitPrice: 49_500 }] as never;
      for (let i = 0; i < 5; i++) {
        const sessionId = `s-race-${i}`;
        mirrorOrder({ orderId: `o-race-${i}`, sessionId, pack: "tv-retail", total: 49_500, cart }); // nothing awaited in between: the payment follows at once
        mirrorEvent({ type: "payment.success", orderId: `o-race-${i}`, sessionId, pack: "tv-retail", lang: "en", ts: Date.now() });
      }
      expect(await until(async () => (await db.query("select 1 from orders where order_id like 'o-race-%' and paid_at is not null")).rowCount === 5)).toBe(true);
      expect((await db.query("select count(*)::int n from order_lines where order_id like 'o-race-%'")).rows[0].n).toBe(5);
    });
  });

  describe("the admin's edits", () => {
    it("a price change, a removal and a settings change reach the database with their history", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-pg-admin-"));
      const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../tenant.config.json"), "utf8"));
      const configFile = path.join(dir, "tenant.config.json");
      fs.writeFileSync(configFile, JSON.stringify(repoConfig));
      process.env.DATA_DIR = dir;
      process.env.TENANT_CONFIG = configFile;
      vi.resetModules();
      const packs = await import("@/core/packData");
      const settings = await import("@/core/configStore");
      const item = packs.readCatalog("tv-retail").file.items.find((i) => i.id === "aura55")!;
      packs.saveCatalogItem("tv-retail", { ...item, price: 41_234 });
      expect(await until(async () => (await db.query("select price from catalog_items where pack = 'tv-retail' and id = 'aura55'")).rows[0]?.price === 41_234)).toBe(true);
      const history = (await db.query("select change, new_price, changed_by from catalog_history where pack = 'tv-retail' and item_id = 'aura55' and new_price = 41234")).rows;
      expect(history).toEqual([{ change: "changed", new_price: 41_234, changed_by: "admin" }]);
      packs.deleteCatalogItem("tv-retail", "kiran32");
      expect(await until(async () => (await db.query("select 1 from catalog_items where pack = 'tv-retail' and id = 'kiran32'")).rowCount === 0)).toBe(true);
      expect((await db.query("select change from catalog_history where pack = 'tv-retail' and item_id = 'kiran32' order by id desc limit 1")).rows[0].change).toBe("deleted");
      packs.resetCatalog("tv-retail"); // back to the shipped file: the database follows, each step in the history
      expect(await until(async () => (await db.query("select price from catalog_items where pack = 'tv-retail' and id = 'aura55'")).rows[0]?.price === item.price)).toBe(true);
      expect((await db.query("select 1 from catalog_items where pack = 'tv-retail' and id = 'kiran32'")).rowCount).toBe(1);
      expect((await db.query("select count(*)::int n from audit_log where source = 'pack' and pack = 'tv-retail'")).rows[0].n).toBeGreaterThanOrEqual(3);
      settings.saveConfigPatch({ thresholds: { maxQuestions: 2 } });
      expect(await until(async () => (await db.query("select 1 from settings_versions where what = 'changed' and override @> '{\"thresholds\": {\"maxQuestions\": 2}}'")).rowCount === 1)).toBe(true);
      expect(await until(async () => ((await db.query("select 1 from audit_log where source = 'config' and what = 'changed'")).rowCount ?? 0) >= 1)).toBe(true); // written in parallel with the settings row
    }, 30_000);
  });

  describe("the running app with DATABASE_URL set", () => {
    it("copies turns, events, the order and the session to the database while answering exactly as before", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-pg-app-"));
      const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../tenant.config.json"), "utf8"));
      const configFile = path.join(dir, "tenant.config.json");
      fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: "chennai-metro", kioskStation: "central" }));
      process.env.DATA_DIR = dir;
      process.env.TENANT_CONFIG = configFile;
      process.env.CATALOG_SOURCE = "postgres";
      vi.resetModules();
      await data.syncCatalog(db, shipped("chennai-metro"), { by: "import" });
      const { POST } = await import("@/app/api/turn/route");
      const turn = async (text: string, extra: Partial<TurnInput> = {}): Promise<TurnResult> =>
        (await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify({ sessionId: "s_app_pg", lang: "en", source: "typed", text, ...extra }) }))).json();
      const first = await turn("two tickets to Egmore");
      expect(first.view.cards.map((c) => c.id)).toContain("return");
      await turn("", { source: "tap", text: undefined, tap: { kind: "option", value: "return" } });
      await turn("yes");
      // paid in the very next instant, before the order row can have been written: the payment must still be recorded against the order
      await turn("", { source: "tap", text: undefined, tap: { kind: "button", value: "pay_success" } });
      expect(await until(async () => Number((await db.query("select count(*) from turns where session_id = 's_app_pg'")).rows[0].count) >= 4)).toBe(true);
      expect((await db.query("select said from turns where session_id = 's_app_pg' order by ts, id")).rows[0].said).toBe("two tickets to Egmore");
      expect(Number((await db.query("select count(*) from events where session_id = 's_app_pg'")).rows[0].count)).toBeGreaterThan(0);
      expect(await until(async () => (await db.query("select data->>'state' as state from sessions where id = 's_app_pg'")).rows[0]?.state !== undefined)).toBe(true);
      expect(await until(async () => (await db.query("select 1 from orders where session_id = 's_app_pg'")).rowCount === 1)).toBe(true);
      const lines = (await db.query("select item_label, qty from order_lines l join orders o using (order_id) where o.session_id = 's_app_pg'")).rows;
      expect(lines).toEqual([{ item_label: "Return journey", qty: 2 }]);
      expect(await until(async () => (await db.query("select 1 from orders where session_id = 's_app_pg' and paid_at is not null")).rowCount === 1)).toBe(true);
      delete process.env.CATALOG_SOURCE;
    }, 30_000);
  });
});

describe("the database is optional and its failure never reaches a customer", () => {
  it("with the database unreachable, sessions still work from memory and the catalog falls back to the file", async () => {
    process.env.DATABASE_URL = "postgres://nobody:nothing@127.0.0.1:1/none"; // nothing listens on port 1
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    (globalThis as Record<string, unknown>).__aivaPgDownUntil = undefined;
    vi.resetModules();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { PostgresSessionStore } = await import("@/modules/postgres/sessions");
    const { postgresCatalog, forgetCatalog } = await import("@/modules/postgres/catalog");
    const { dbDown } = await import("@/modules/postgres/pool");
    const warm = await postgresCatalog("tv-retail"); // a catalog already in memory keeps being served while the database is down
    expect(await postgresCatalog("tv-retail")).toBe(warm);
    forgetCatalog("tv-retail");
    const store = new PostgresSessionStore();
    const t = Date.now();
    await store.set({ id: "s-out", pack: "x", lang: "en", state: "IDLE", slots: {}, cart: [], questionsAsked: 0, misses: 0, upsellShown: false, startedAt: 0, lastActivity: 0 } as unknown as Session);
    expect((await store.get("s-out"))?.id).toBe("s-out");
    expect(await store.get("s-never-seen")).toBeNull(); // the read fails fast and says "not found"
    expect(await postgresCatalog("tv-retail")).toBeNull(); // the caller reads the file
    expect(dbDown()).toBe(true); // the circuit is open: later turns do not wait for the database at all
    const t2 = Date.now();
    await store.get("s-another");
    expect(Date.now() - t2).toBeLessThan(100);
    expect(Date.now() - t).toBeLessThan(6000);
    errors.mockRestore();
    delete process.env.DATABASE_URL;
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
  }, 20_000);

  it("without DATABASE_URL nothing connects: no pool, no mirror, the memory store", async () => {
    delete process.env.DATABASE_URL;
    vi.resetModules();
    const { getPool, dbEnabled } = await import("@/modules/postgres/pool");
    expect(dbEnabled()).toBe(false);
    expect(getPool()).toBeNull();
    const { mirrorTurn, mirrorEvent } = await import("@/modules/postgres/mirror");
    expect(() => {
      mirrorTurn({} as never);
      mirrorEvent({ type: "handoff.requested", sessionId: "s", pack: "p", lang: "en", ts: 1 });
    }).not.toThrow();
  });
});

describe.skipIf(!URL)("applying the migrations at start-up", () => {
  it("retries until the database is there, and creates the tables on a fresh one", async () => {
    const admin = new pg.Pool({ connectionString: URL, max: 1 });
    const fresh = `${schema}_start`;
    await admin.query(`create schema ${fresh}`);
    process.env.DATABASE_URL = urlFor(fresh);
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    (globalThis as Record<string, unknown>).__aivaPgDownUntil = undefined;
    vi.resetModules();
    try {
      const { applyMigrations } = await import("@/modules/postgres/start");
      expect(await applyMigrations([0])).toBe(true);
      const has = (await admin.query("select to_regclass($1) as t", [`${fresh}.turns`])).rows[0].t;
      expect(has).not.toBeNull();
      expect(await applyMigrations([0])).toBe(true); // again: nothing to do, still fine
    } finally {
      await (globalThis as { __aivaPg?: pg.Pool }).__aivaPg?.end().catch(() => {});
      (globalThis as Record<string, unknown>).__aivaPg = undefined;
      delete process.env.DATABASE_URL;
      await admin.query(`drop schema ${fresh} cascade`);
      await admin.end();
    }
  });

  it("gives up after its tries when the database never answers, and says so once", async () => {
    process.env.DATABASE_URL = "postgres://nobody:nothing@127.0.0.1:1/none";
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    vi.resetModules();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { applyMigrations } = await import("@/modules/postgres/start");
      expect(await applyMigrations([0, 10])).toBe(false);
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
      await (globalThis as { __aivaPg?: pg.Pool }).__aivaPg?.end().catch(() => {});
      (globalThis as Record<string, unknown>).__aivaPg = undefined;
      delete process.env.DATABASE_URL;
    }
  });
});
