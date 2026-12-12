import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as data from "@/modules/postgres/data.mjs";
import { catalogToCsv, formatCsv, freshId, itemsFromCsv, parseCsv, parsePrice, planImport } from "@/modules/catalog/csv";
import { CatalogFileSchema } from "@/modules/catalog/schema";
import { draftFromAnswer, draftFromPhoto, type FetchLike } from "@/core/menuPhoto";
import { planFromCatalogs } from "@/core/templateUpdate";

/**
 * Changes to many shops, template updates, spreadsheets and menu photos, and the new-shop checklist (docs/PLATFORM-PLAN.md, workstreams F and G).
 * The first part needs no database; the second runs against a REAL Postgres (set TEST_DATABASE_URL) and is skipped without one.
 */
const URL = process.env.TEST_DATABASE_URL?.trim();
const MIGRATIONS = path.resolve(__dirname, "../../../db/migrations");
const REPO = path.resolve(__dirname, "../../..");
const cafe = CatalogFileSchema.parse(JSON.parse(fs.readFileSync(path.join(REPO, "packs/vertical/cafe/catalog.json"), "utf8")));
const item = (id: string, price = 100, attrs: Record<string, string | number | boolean> = { kind: "item" }) => ({ id, label: id[0].toUpperCase() + id.slice(1), price, attrs });

describe("spreadsheets (no database)", () => {
  it("reads quotes, commas, new lines inside a cell, a byte order mark and Windows line ends", () => {
    const text = '﻿id,label,price\r\ntea,"Tea, hot",40\r\nchai,"He said ""yes""\nand left",50\r\n';
    expect(parseCsv(text)).toEqual([["id", "label", "price"], ["tea", "Tea, hot", "40"], ["chai", 'He said "yes"\nand left', "50"]]);
    expect(parseCsv(formatCsv(parseCsv(text)))).toEqual(parseCsv(text));
    expect(() => parseCsv('a,"b')).toThrow(/never closed/);
  });

  it("a catalog goes out as a spreadsheet and comes back the same, attributes and all", () => {
    const back = itemsFromCsv(catalogToCsv(cafe), cafe.items);
    expect(back.problems).toEqual([]);
    expect(back.items).toEqual(cafe.items);
    expect(planImport(cafe, back.items, "replace").problems).toEqual([]);
    expect(planImport(cafe, back.items, "merge")).toMatchObject({ added: [], changed: [], removed: [], unchanged: cafe.items.length });
  });

  it("a text that looks like a number stays text when the catalog holds it as text, and a cell that looks like a formula is marked on the way out", () => {
    const known = [{ id: "a", label: "A", price: 10, attrs: { code: "007" } }];
    expect(itemsFromCsv("id,label,price,code\na,A,10,007\n", known).items[0].attrs.code).toBe("007");
    expect(itemsFromCsv("id,label,price,code\nb,B,10,007\n").items[0].attrs.code).toBe(7);
    const csv = catalogToCsv({ ...cafe, items: [{ id: "x", label: "=HYPERLINK(1)", price: 5, attrs: { note: "@home", mod_size_small: -20 } }] });
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain("'@home");
    expect(csv).toContain(",-20"); // a negative price change is not a formula
    expect(itemsFromCsv(csv).items[0]).toMatchObject({ label: "=HYPERLINK(1)", attrs: { note: "@home", mod_size_small: -20 } });
  });

  it("says what is wrong, row by row, in words a manager can act on", () => {
    const r = itemsFromCsv("id,label,price\nok,Fine,40\nbad,Bad,abc\n,,10\ndup,One,5\ndup,Two,6\nfree,Free,12.50\n");
    expect(r.items.map((i) => i.id)).toEqual(["ok", "dup"]);
    expect(r.problems).toEqual([
      'row 3 (Bad): the price "abc" is not a whole number of rupees.',
      "row 4: the item has no label.",
      'row 6 (Two): the id "dup" is used by an earlier row.',
      'row 7 (Free): the price "12.50" is not a whole number of rupees.',
    ]);
    expect(itemsFromCsv("name,cost\nx,1\n").problems).toEqual(['There is no "label" column.', 'There is no "price" column.']);
    expect(itemsFromCsv("").problems).toEqual(["The file is empty."]);
    expect(parsePrice("₹ 1,200")).toBe(1200);
    expect(parsePrice("Rs. 120")).toBe(120);
    expect(parsePrice("120/-")).toBe(120);
    expect(parsePrice("-5")).toBeNull();
  });

  it("a row without an id is the item of that name, or a new one with a fresh id", () => {
    const r = itemsFromCsv("id,label,price\n,latte,175\n,Chai Latte,90\n,Chai Latte,95\n", cafe.items);
    expect(r.items.map((i) => i.id)).toEqual(["latte", "chai-latte"]);
    expect(r.problems).toEqual(["row 4 (Chai Latte): the item is listed twice."]);
    expect(freshId("Masala Chai!", new Set(["masala-chai"]))).toBe("masala-chai-2");
    expect(freshId("இட்லி", new Set())).toBe("item");
  });

  it("merge adds and updates and leaves the rest; replace removes what is missing but never what the add-on offer needs", () => {
    const merge = planImport(cafe, [{ ...cafe.items[0], price: cafe.items[0].price + 5 }, item("chai-latte", 90)], "merge");
    expect(merge.added.map((i) => i.id)).toEqual(["chai-latte"]);
    expect(merge.changed).toHaveLength(1);
    expect(merge.removed).toEqual([]);
    expect(merge.result).toHaveLength(cafe.items.length + 1);
    expect(merge.problems).toEqual([]);
    const replace = planImport(cafe, [cafe.items[0]], "replace");
    expect(replace.removed).toHaveLength(cafe.items.length - 1);
    expect(replace.result).toHaveLength(1);
    const guarded = planImport(cafe, [cafe.items[0]], "replace", new Set(["addon_brownie"]));
    expect(guarded.problems.join()).toMatch(/"addon_brownie" is used by this pack's add-on offer/);
  });

  it("the result is checked like a kiosk checks a catalog: a combo of something that is not there is refused with the reason", () => {
    const plan = planImport(cafe, [item("combo-x", 99, { kind: "item", includes: "latte,nothing-here" })], "merge");
    expect(plan.problems.join()).toMatch(/includes "nothing-here", which is not in this catalog/);
    const bad = planImport(cafe, [{ id: "Bad Id", label: "X", price: 1, attrs: {} }], "merge");
    expect(bad.problems.join()).toMatch(/"Bad Id": use lowercase words/);
    expect(planImport(cafe, [], "merge").problems.join()).toMatch(/nothing to import/);
  });
});

describe("a menu photo becomes a draft, never a saved catalog (no database)", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const answer = (items: unknown[]) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Here you go:\n```json\n" + JSON.stringify({ items }) + "\n```" } }] }) });
  const env = { OPENROUTER_API_KEY: "sk-test", OPENROUTER_MODEL: "some/model" } as unknown as NodeJS.ProcessEnv;

  it("keeps what has a name and a usable price, drops the rest and says why, and gives each row a fresh id", () => {
    const d = draftFromAnswer(
      { items: [{ name: "Masala Chai", price: 40, category: "Tea" }, { name: "Latte", price: "₹ 180" }, { name: "Mystery", price: "ask" }, { name: "", price: 5 }, { name: "Masala Chai", price: 45 }, { name: "Free", price: 0 }] },
      [item("masala-chai-2")],
    );
    expect(d.items.map((i) => [i.id, i.label, i.price])).toEqual([["masala-chai", "Masala Chai", 40], ["latte", "Latte", 180]]);
    expect(d.items[0].attrs).toEqual({ kind: "item", category: "tea" });
    expect(d.skipped).toEqual(["Mystery: no usable price.", "A line with no name.", "Masala Chai: listed twice.", "Free: no usable price."]);
  });

  it("a name already in the catalog is that item, so it is updated rather than added twice", () => {
    const d = draftFromAnswer({ items: [{ name: "latte", price: 185 }] }, cafe.items);
    expect(d.items[0].id).toBe("latte");
  });

  it("asks a vision model through OpenRouter that keeps no data, sends the photo, and reads the answer out of the reply", async () => {
    const calls: { url: string; init: Parameters<FetchLike>[1] }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return answer([{ name: "Idli", price: 30 }, { name: "Dosa", price: 60 }]);
    };
    const d = await draftFromPhoto(png, [], fetchImpl, env);
    expect(d.items.map((i) => i.label)).toEqual(["Idli", "Dosa"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0].init.headers.Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(calls[0].init.body);
    expect(body.model).toBe("some/model");
    expect(body.provider).toEqual({ data_collection: "deny" });
    expect(body.messages[0].content[1]).toEqual({ type: "image_url", image_url: { url: png } });
  });

  it("refuses what is not a small PNG, JPEG or WebP, what it cannot read, and an install without a key, each with a plain reason", async () => {
    const never: FetchLike = async () => {
      throw new Error("must not be called");
    };
    await expect(draftFromPhoto("https://example.com/menu.png", [], never, env)).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(draftFromPhoto("data:image/gif;base64,R0lGOD", [], never, env)).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(draftFromPhoto("data:image/png;base64," + "A".repeat(6_000_000), [], never, env)).rejects.toThrow(/too big/);
    await expect(draftFromPhoto(png, [], never, {} as NodeJS.ProcessEnv)).rejects.toThrow(/OPENROUTER_API_KEY/);
    await expect(draftFromPhoto(png, [], async () => ({ ok: false, status: 502, json: async () => ({}) }), env)).rejects.toThrow(/answered 502/);
    await expect(draftFromPhoto(png, [], async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "I cannot read this." } }] }) }), env)).rejects.toThrow(/did not return a menu/);
    await expect(draftFromPhoto(png, [], async () => answer([{ name: "Free", price: 0 }]), env)).rejects.toThrow(/No items with prices/);
    await expect(draftFromPhoto(png, [], async () => Promise.reject(new Error("network")), env)).rejects.toThrow(/could not be read right now/);
  });
});

describe("what a template update brings, and what it leaves (no database)", () => {
  const was = [item("tea", 40), item("coffee", 60), item("cake", 80), item("old", 10)];
  const touch = (by: string, change = "changed") => ({ change, by });

  it("adds what is new, updates what the shop never touched, keeps what the shop changed and what it deleted, and never removes the shop's own", () => {
    const shipped = [item("tea", 45), item("coffee", 65), item("cake", 85), item("snack", 30), item("juice", 50)];
    const mine = [item("tea", 40), item("coffee", 61), item("cake", 85), item("own", 5)];
    const plan = planFromCatalogs(shipped, mine, new Map([
      ["tea", touch("template", "added")],
      ["coffee", touch("manager:a@b.example")],
      ["juice", touch("manager:a@b.example", "deleted")],
    ]));
    expect(plan.add.map((i) => i.id)).toEqual(["snack"]); // juice was deleted on purpose; cake already matches
    expect(plan.update.map((u) => [u.before.id, u.before.price, u.after.price])).toEqual([["tea", 40, 45]]);
    expect(plan.kept).toEqual([{ id: "coffee", reason: "changed_by_shop" }, { id: "juice", reason: "deleted_by_shop" }]);
    expect(was).toHaveLength(4);
  });

  it("an item the template itself wrote last is the template's to update, and a template that is the same changes nothing", () => {
    const mine = [item("tea", 40)];
    expect(planFromCatalogs([item("tea", 41)], mine, new Map([["tea", touch("template-update")]])).update).toHaveLength(1);
    expect(planFromCatalogs([item("tea", 41)], mine, new Map()).update).toHaveLength(1); // no history at all: nobody has touched it
    expect(planFromCatalogs([item("tea", 40)], mine, new Map())).toEqual({ add: [], update: [], kept: [] });
  });
});

describe.skipIf(!URL)("on a real database", () => {
  const schema = `t_bulk_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const urlFor = (s: string) => {
    const u = new globalThis.URL(URL!);
    u.searchParams.set("options", `-c search_path=${s}`);
    return u.toString();
  };
  let admin: pg.Pool;
  let db: pg.Pool;
  let work: string;
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: URL, max: 1 });
    await admin.query(`create schema ${schema}`);
    db = new pg.Pool({ connectionString: urlFor(schema), max: 4 });
    await data.migrate(db, MIGRATIONS);
    work = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-bulk-"));
    const packs = path.join(work, "packs");
    fs.cpSync(path.join(REPO, "packs"), packs, { recursive: true });
    const repoConfig = JSON.parse(fs.readFileSync(path.join(REPO, "tenant.config.json"), "utf8"));
    fs.writeFileSync(path.join(work, "tenant.config.json"), JSON.stringify({ ...repoConfig, activePack: "tv-retail", languages: ["en", "hi", "hinglish"] }));
    for (const [k, v] of Object.entries({
      DATABASE_URL: urlFor(schema), DATA_DIR: path.join(work, "data"), TENANT_CONFIG: path.join(work, "tenant.config.json"), PACKS_DIR: packs,
      KIOSK_CACHE_MS: "0", PAIR_RATE_PER_MIN: "1000", ADMIN_PIN: "root-pin-1234", KIOSK_PAIRING: "", CATALOG_SOURCE: "", SESSION_SECRET: "test-session-secret", OPENROUTER_API_KEY: "sk-test-photo",
    })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    (globalThis as Record<string, unknown>).__aivaPgDownUntil = undefined;
    vi.resetModules();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await (globalThis as { __aivaPg?: pg.Pool }).__aivaPg?.end().catch(() => {});
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db?.end();
    await admin?.query(`drop schema ${schema} cascade`);
    await admin?.end();
  });

  const req = (url: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
    new Request(`http://x${url}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });

  let platform: string;
  const managers: Record<string, string> = {};

  async function login(email: string, password: string) {
    const { POST } = await import("@/app/api/admin/login/route");
    const res = await POST(req("/api/admin/login", { body: { email, password } }));
    const cookie = /aiva_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
    expect(res.status).toBe(200);
    return `aiva_session=${cookie}`;
  }
  async function newShop(id: string, vertical: string, tags: string[] = [], withManager = true) {
    const shops = await import("@/app/api/admin/shops/route");
    const res = await shops.POST(req("/api/admin/shops", { cookie: platform, body: { id, name: `Shop ${id}`, vertical, tags, ...(withManager ? { manager: { email: `boss@${id}.example`, password: `${id}-password-1` } } : {}) } }));
    expect(res.status, await res.clone().text()).toBe(201);
    if (withManager) managers[id] = await login(`boss@${id}.example`, `${id}-password-1`);
  }
  const call = async (handler: (r: Request) => Promise<Response>, url: string, cookie: string, body?: unknown) => {
    const res = await handler(req(url, { cookie, body }));
    return { status: res.status, body: await res.json() };
  };
  const catalog = async (shop: string, pack = "cafe") => {
    const { GET } = await import("@/app/api/admin/catalog/route");
    const r = await call(GET, `/api/admin/catalog?pack=${pack}&shop=${shop}`, platform);
    return r.body.file.items as { id: string; label: string; price: number; attrs: Record<string, unknown> }[];
  };
  const priceOf = async (shop: string, id: string) => (await catalog(shop)).find((i) => i.id === id)?.price;
  const historyCount = async () => Number((await db.query("select count(*) from catalog_history")).rows[0].count);

  it("set up: shops of two kinds, in two groups, each with a manager", async () => {
    const { makeSessionCookie } = await import("@/core/adminAuth");
    platform = `aiva_admin=${makeSessionCookie().value}`;
    await newShop("bk-a", "cafe", ["north"]);
    await newShop("bk-b", "cafe", ["north"]);
    await newShop("bk-d", "cafe", ["north"], false);
    await newShop("bk-c", "cinema-snacks", ["south"]);
    expect(await priceOf("bk-a", "latte")).toBe(170);
  }, 60_000);

  describe("a change to several shops", () => {
    const price199 = { type: "price", pack: "cafe", id: "latte", price: 199 };
    let batch: string;

    it("the preview says what would happen to each shop and writes nothing", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const before = await historyCount();
      const r = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a", "bk-c", "no-such"] }, change: price199 });
      expect(r.status).toBe(200);
      expect(r.body.applied).toBe(false);
      const rows = Object.fromEntries(r.body.rows.map((x: { shopId: string }) => [x.shopId, x]));
      expect(rows["bk-a"]).toMatchObject({ status: "will_apply", before: { pack: "cafe", item: { price: 170 } }, after: { pack: "cafe", item: { price: 199 } } });
      expect(rows["bk-c"]).toMatchObject({ status: "refused", message: 'This shop does not run "cafe".' });
      expect(rows["no-such"]).toMatchObject({ status: "refused", message: "There is no such shop." });
      expect(await historyCount()).toBe(before);
      expect(await priceOf("bk-a", "latte")).toBe(170);
      expect((await db.query("select count(*) from bulk_batches")).rows[0].count).toBe("0");
    });

    it("a selector must choose shops, and the demo shop is never reached", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const none = await call(POST, "/api/admin/bulk", platform, { selector: {}, change: price199 });
      expect(none.status).toBe(400);
      expect(none.body.message).toMatch(/Choose which shops/);
      const demo = await call(POST, "/api/admin/bulk", platform, { selector: { vertical: "cafe", shops: ["demo"] }, change: price199 });
      expect(demo.body.rows.map((r: { shopId: string }) => r.shopId)).toEqual(["demo"]);
      expect(demo.body.rows[0].status).toBe("refused");
    });

    it("one shop refusing does not stop the others, a suspended shop is left alone, and the batch is recorded with who did it", async () => {
      const shops = await import("@/app/api/admin/shops/[id]/route");
      const sus = await shops.PATCH(req("/api/admin/shops/bk-d", { method: "PATCH", cookie: platform, body: { status: "suspended" } }), { params: Promise.resolve({ id: "bk-d" }) });
      expect(sus.status).toBe(200);
      const { POST } = await import("@/app/api/admin/bulk/route");
      const r = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a", "bk-b", "bk-c", "bk-d"] }, change: price199, apply: true });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      batch = r.body.batchId;
      const by = Object.fromEntries(r.body.rows.map((x: { shopId: string; status: string }) => [x.shopId, x.status]));
      expect(by).toEqual({ "bk-a": "applied", "bk-b": "applied", "bk-c": "refused", "bk-d": "refused" });
      expect(await priceOf("bk-a", "latte")).toBe(199);
      expect(await priceOf("bk-b", "latte")).toBe(199);
      expect(await priceOf("bk-d", "latte")).toBe(170);
      const rec = (await db.query("select actor from bulk_batches where id = $1", [batch])).rows[0];
      expect(rec.actor).toBe("platform:pin");
      expect((await db.query("select shop_id, status from bulk_results where batch_id = $1 order by shop_id", [batch])).rows.map((x) => `${x.shop_id}:${x.status}`)).toEqual(["bk-a:applied", "bk-b:applied", "bk-c:refused", "bk-d:refused"]);
      // each shop's own change log says which batch touched it
      const audit = (await db.query("select detail, actor from audit_log where shop_id = 'bk-a' and what = 'bulk.applied'")).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].detail).toMatchObject({ batch, change: "price" });
      expect(audit[0].actor).toBe("platform:pin");
      expect((await db.query("select changed_by from catalog_history where shop_id = 'bk-a' and item_id = 'latte' order by id desc limit 1")).rows[0].changed_by).toBe("platform:pin");
      const { GET } = await import("@/app/api/admin/bulk/route");
      const list = await call(GET, "/api/admin/bulk", platform);
      expect(list.body.batches[0].id).toBe(batch);
      expect(list.body.batches[0].results).toHaveLength(4);
    });

    it("naming a shop that does not exist does not stop the batch from being recorded", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const r = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-b", "ghost-shop"] }, change: { type: "price", pack: "cafe", id: "muffin", price: 99 }, apply: true });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(Object.fromEntries(r.body.rows.map((x: { shopId: string; status: string }) => [x.shopId, x.status]))).toEqual({ "bk-b": "applied", "ghost-shop": "refused" });
      expect((await db.query("select shop_id from bulk_results where batch_id = $1", [r.body.batchId])).rows.map((x) => x.shop_id)).toEqual(["bk-b"]);
      expect(await priceOf("bk-b", "muffin")).toBe(99);
      const route = await import("@/app/api/admin/bulk/[id]/route");
      expect((await route.POST(req("/x", { cookie: platform, body: { shopId: "bk-b" } }), { params: Promise.resolve({ id: r.body.batchId }) })).status).toBe(200);
    });

    it("doing it again says 'unchanged' and records nothing as applied", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const r = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a"] }, change: price199, apply: true });
      expect(r.body.rows[0].status).toBe("unchanged");
      expect((await db.query("select status from bulk_results where batch_id = $1", [r.body.batchId])).rows[0].status).toBe("unchanged");
    });

    it("one shop is put back, and only that one", async () => {
      const route = await import("@/app/api/admin/bulk/[id]/route");
      const ctx = { params: Promise.resolve({ id: batch }) };
      const res = await route.POST(req(`/api/admin/bulk/${batch}`, { cookie: platform, body: { shopId: "bk-a" } }), ctx);
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await priceOf("bk-a", "latte")).toBe(170);
      expect(await priceOf("bk-b", "latte")).toBe(199); // the other shop keeps the change
      expect((await db.query("select status from bulk_results where batch_id = $1 and shop_id = 'bk-a'", [batch])).rows[0].status).toBe("rolled_back");
      const again = await route.POST(req(`/api/admin/bulk/${batch}`, { cookie: platform, body: { shopId: "bk-a" } }), ctx);
      expect(again.status).toBe(400);
      expect((await again.json()).message).toMatch(/already been put back/);
      const refused = await route.POST(req(`/api/admin/bulk/${batch}`, { cookie: platform, body: { shopId: "bk-c" } }), ctx);
      expect((await refused.json()).message).toMatch(/was not made on this shop/);
      expect((await db.query("select what from audit_log where shop_id = 'bk-a' and what = 'bulk.rolled_back'")).rows).toHaveLength(1);
    });

    it("a shop that has been changed since is not put back over its manager's edit", async () => {
      const cat = await import("@/app/api/admin/catalog/route");
      const items = await catalog("bk-b");
      const latte = items.find((i) => i.id === "latte")!;
      const edit = await call(cat.POST, "/api/admin/catalog", managers["bk-b"], { pack: "cafe", item: { ...latte, price: 210 } });
      expect(edit.status).toBe(200);
      const route = await import("@/app/api/admin/bulk/[id]/route");
      const res = await route.POST(req(`/api/admin/bulk/${batch}`, { cookie: platform, body: { shopId: "bk-b" } }), { params: Promise.resolve({ id: batch }) });
      expect(res.status).toBe(409);
      expect((await res.json()).message).toMatch(/has been changed in this shop since/);
      expect(await priceOf("bk-b", "latte")).toBe(210);
    });

    it("sold out, across the shops of one kind, and back in stock", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const out = await call(POST, "/api/admin/bulk", platform, { selector: { vertical: "cafe", tag: "north" }, change: { type: "stock", pack: "cafe", id: "brownie", inStock: false }, apply: true });
      expect(out.body.rows.map((r: { shopId: string; status: string }) => `${r.shopId}:${r.status}`)).toEqual(["bk-a:applied", "bk-b:applied", "bk-d:refused"]);
      for (const shop of ["bk-a", "bk-b"]) expect((await catalog(shop)).find((i) => i.id === "brownie")!.attrs.stock).toBe(false);
      const route = await import("@/app/api/admin/bulk/[id]/route");
      const back = await route.POST(req("/x", { cookie: platform, body: { shopId: "bk-a" } }), { params: Promise.resolve({ id: out.body.batchId }) });
      expect(back.status).toBe(200);
      expect((await catalog("bk-a")).find((i) => i.id === "brownie")!.attrs.stock).not.toBe(false);
    });

    it("a new item is added to every shop that runs the pack, and a combo that points at nothing is refused for that shop with the reason", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const bad = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a", "bk-b"] }, change: { type: "item", pack: "cafe", item: { id: "combo-x", label: "Combo X", price: 99, attrs: { kind: "item", includes: "latte,ghost" } } } });
      expect(bad.body.rows.map((r: { status: string }) => r.status)).toEqual(["refused", "refused"]);
      expect(bad.body.rows[0].message).toMatch(/includes "ghost"/);
      const malformed = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a"] }, change: { type: "item", pack: "cafe", item: { id: "Bad Id", label: "x", price: 1 } } });
      expect(malformed.status).toBe(400); // wrong for every shop: the whole change is refused
      const ok = await call(POST, "/api/admin/bulk", platform, { selector: { shops: ["bk-a", "bk-b"] }, change: { type: "item", pack: "cafe", item: { id: "flapjack", label: "Flapjack", price: 70, attrs: { kind: "item", category: "snack" } } }, apply: true });
      expect(ok.body.rows.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
      expect((await catalog("bk-b")).some((i) => i.id === "flapjack")).toBe(true);
      const route = await import("@/app/api/admin/bulk/[id]/route");
      await route.POST(req("/x", { cookie: platform, body: { shopId: "bk-b" } }), { params: Promise.resolve({ id: ok.body.batchId }) });
      expect((await catalog("bk-b")).some((i) => i.id === "flapjack")).toBe(false); // an added item is put back by removing it
      expect((await catalog("bk-a")).some((i) => i.id === "flapjack")).toBe(true);
    });

    it("settings: checked for everyone before anything is written, applied to each shop, and put back", async () => {
      const { POST } = await import("@/app/api/admin/bulk/route");
      const bad = await call(POST, "/api/admin/bulk", platform, { selector: { tag: "north" }, change: { type: "settings", patch: { thresholds: { repromptMs: 5 } } }, apply: true });
      expect(bad.status).toBe(400);
      const noKey = await call(POST, "/api/admin/bulk", platform, { selector: { tag: "north" }, change: { type: "settings", patch: { activePack: "tv-retail" } }, apply: true });
      expect(noKey.status).toBe(400); // not a setting a shop has
      const ok = await call(POST, "/api/admin/bulk", platform, { selector: { tag: "north" }, change: { type: "settings", patch: { thresholds: { repromptMs: 12_000 } } }, apply: true });
      expect(ok.body.rows.map((r: { shopId: string; status: string }) => `${r.shopId}:${r.status}`)).toEqual(["bk-a:applied", "bk-b:applied", "bk-d:refused"]);
      const pool = (globalThis as { __aivaPg?: pg.Pool }).__aivaPg!;
      expect((await data.getShop(pool, "bk-a"))!.settings).toEqual({ thresholds: { repromptMs: 12_000 } });
      const route = await import("@/app/api/admin/bulk/[id]/route");
      const ctx = { params: Promise.resolve({ id: ok.body.batchId }) };
      expect((await route.POST(req("/x", { cookie: platform, body: { shopId: "bk-a" } }), ctx)).status).toBe(200);
      expect((await data.getShop(pool, "bk-a"))!.settings).toEqual({});
      // a shop that changed its own since keeps its value
      const settings = await import("@/app/api/admin/shop-settings/route");
      const own = await settings.PATCH(req("/api/admin/shop-settings", { method: "PATCH", cookie: `${platform}; aiva_view_shop=bk-b`, body: { settings: { thresholds: { repromptMs: 20_000 } } } }));
      expect((await settings.PATCH(req("/api/admin/shop-settings", { method: "PATCH", cookie: managers["bk-b"], body: { settings: { thresholds: { repromptMs: 1 } } } }))).status).toBe(400); // a manager cannot
      expect(own.status, await own.clone().text()).toBe(200);
      const conflict = await route.POST(req("/x", { cookie: platform, body: { shopId: "bk-b" } }), ctx);
      expect(conflict.status).toBe(409);
      expect((await data.getShop(pool, "bk-b"))!.settings).toEqual({ thresholds: { repromptMs: 20_000 } });
    });

    it("only the platform admin may preview, apply, list or put back, and see the fleet", async () => {
      const bulk = await import("@/app/api/admin/bulk/route");
      const one = await import("@/app/api/admin/bulk/[id]/route");
      const fleet = await import("@/app/api/admin/fleet/route");
      const m = managers["bk-a"];
      expect((await call(bulk.POST, "/api/admin/bulk", m, { selector: { shops: ["bk-a"] }, change: price199 })).status).toBe(403);
      expect((await call(bulk.POST, "/api/admin/bulk", m, { selector: { shops: ["bk-a"] }, change: price199, apply: true })).status).toBe(403);
      expect((await call(bulk.GET, "/api/admin/bulk", m)).status).toBe(403);
      expect((await one.POST(req("/x", { cookie: m, body: { shopId: "bk-a" } }), { params: Promise.resolve({ id: batch }) })).status).toBe(403);
      expect((await call(fleet.GET, "/api/admin/fleet", m)).status).toBe(403);
      expect((await call(bulk.POST, "/api/admin/bulk", "", { selector: { shops: ["bk-a"] }, change: price199 })).status).toBe(401);
    });
  });

  describe("the fleet", () => {
    it("lists every shop but the demo with its counters, conversations, estimated cost and whether a template update waits", async () => {
      const kiosks = await import("@/app/api/admin/kiosks/route");
      const made = await call(kiosks.POST, "/api/admin/kiosks", managers["bk-a"], { id: "bk-a-k1", name: "Front" });
      expect(made.status).toBe(201);
      const { pairDevice } = await import("@/core/shops");
      expect(await pairDevice(made.body.pairingCode)).not.toBeNull();
      const { GET } = await import("@/app/api/admin/fleet/route");
      const r = await call(GET, "/api/admin/fleet", platform);
      expect(r.status).toBe(200);
      const rows = Object.fromEntries(r.body.shops.map((s: { id: string }) => [s.id, s]));
      expect(Object.keys(rows).sort()).toEqual(["bk-a", "bk-b", "bk-c", "bk-d"]);
      expect(rows["bk-a"]).toMatchObject({ vertical: "cafe", status: "active", tags: ["north"], kiosks: 1, templateUpdate: false });
      expect(rows["bk-a"].online).toBeLessThanOrEqual(1);
      expect(rows["bk-d"].status).toBe("suspended");
      expect(rows["bk-c"].tags).toEqual(["south"]);
      expect(r.body.totals).toMatchObject({ shops: 4, kiosks: 1 });
      expect(typeof r.body.totals.cost30d).toBe("number");
    });
  });

  describe("spreadsheets, through the routes", () => {
    let mgr: string;
    beforeAll(async () => {
      await newShop("csv-a", "cafe");
      await newShop("csv-b", "cafe");
      mgr = managers["csv-a"];
    }, 60_000);

    const exportCsv = async (cookie: string, shop = "") => {
      const { GET } = await import("@/app/api/admin/catalog/export/route");
      const res = await GET(req(`/api/admin/catalog/export?pack=cafe${shop}`, { cookie }));
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(new Uint8Array(await res.arrayBuffer())); // keeps the byte order mark that Excel looks for
      return { status: res.status, type: res.headers.get("content-type"), disposition: res.headers.get("content-disposition"), text };
    };
    const importCsv = async (cookie: string, body: unknown, shop = "") => {
      const { POST } = await import("@/app/api/admin/catalog/import/route");
      return call(POST, `/api/admin/catalog/import${shop}`, cookie, body);
    };

    it("the shop's menu is a downloadable spreadsheet of its own", async () => {
      const out = await exportCsv(mgr);
      expect(out.status).toBe(200);
      expect(out.type).toMatch(/text\/csv/);
      expect(out.disposition).toBe('attachment; filename="csv-a-cafe-menu.csv"');
      expect(out.text.startsWith("﻿id,label,price,kind,category")).toBe(true);
      expect(out.text).toContain("latte,Latte,170");
      expect((await exportCsv(mgr, "&shop=csv-b")).status).toBe(403);
      expect((await exportCsv("")).status).toBe(401);
    });

    it("the preview says what a spreadsheet would change and saves nothing until confirmed", async () => {
      const rows = parseCsv((await exportCsv(mgr)).text);
      const price = rows[0].indexOf("price");
      rows.find((r) => r[0] === "espresso")![price] = "125";
      rows.push(["", "Chai Latte", "90", "item", "tea"]);
      const csv = formatCsv(rows);
      const before = await historyCount();
      const prev = await importCsv(mgr, { pack: "cafe", csv });
      expect(prev.status, JSON.stringify(prev.body)).toBe(200);
      expect(prev.body).toMatchObject({ saved: false, problems: [] });
      expect(prev.body.plan.added.map((i: { id: string }) => i.id)).toEqual(["chai-latte"]);
      expect(prev.body.plan.changed.map((c: { before: { price: number }; after: { price: number } }) => [c.before.price, c.after.price])).toEqual([[120, 125]]);
      expect(await historyCount()).toBe(before);
      expect(await priceOf("csv-a", "espresso")).toBe(120);
      const done = await importCsv(mgr, { pack: "cafe", csv, confirm: true });
      expect(done.body.saved).toBe(true);
      expect(await priceOf("csv-a", "espresso")).toBe(125);
      expect((await catalog("csv-a")).some((i) => i.id === "chai-latte")).toBe(true);
      expect(await priceOf("csv-b", "espresso")).toBe(120); // the other shop is not touched
      expect((await db.query("select changed_by from catalog_history where shop_id = 'csv-a' and item_id = 'chai-latte'")).rows[0].changed_by).toBe("manager:boss@csv-a.example");
      const audit = (await db.query("select what, detail, actor from audit_log where shop_id = 'csv-a' and what = 'catalog.imported'")).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].detail.detail).toBe("+1 ~1 -0");
      expect(audit[0].actor).toBe("manager:boss@csv-a.example");
    });

    it("a file with mistakes is answered with every one of them and saves nothing, even when confirmed", async () => {
      const before = await historyCount();
      const r = await importCsv(mgr, { pack: "cafe", csv: "id,label,price\nx,X,abc\n,,5\n", confirm: true });
      expect(r.body.saved).toBe(false);
      expect(r.body.problems).toEqual(['row 2 (X): the price "abc" is not a whole number of rupees.', "row 3: the item has no label."]);
      const combo = await importCsv(mgr, { pack: "cafe", csv: "id,label,price,includes\ncombo-y,Combo Y,99,\"latte,ghost\"\n", confirm: true });
      expect(combo.status).toBe(400);
      expect(combo.body.message).toMatch(/includes "ghost"/);
      expect(await historyCount()).toBe(before);
    });

    it("an id that is not allowed is reported as a problem, not a crash", async () => {
      const r = await importCsv(mgr, { pack: "cafe", csv: "id,label,price\nBad Id,Thing,50\n", confirm: true });
      expect(r.status).toBe(200);
      expect(r.body.saved).toBe(false);
      expect(r.body.problems[0]).toMatch(/row 2 \(Thing\): the id "Bad Id" is not allowed/);
    });

    it("'replace' makes the menu exactly the file, but not without the item the add-on offer needs", async () => {
      const lines = "id,label,price,kind\nlatte,Latte,170,item\n";
      const prev = await importCsv(mgr, { pack: "cafe", csv: lines, mode: "replace" });
      expect(prev.body.plan.removed.length).toBeGreaterThan(5);
      expect(prev.body.problems.join()).toMatch(/addon_brownie/);
      const refused = await importCsv(mgr, { pack: "cafe", csv: lines, mode: "replace", confirm: true });
      expect(refused.status).toBe(400);
      expect((await catalog("csv-a")).length).toBeGreaterThan(5);
      // keeping everything the add-on offer points at, and dropping the two sandwiches
      const rows = parseCsv((await exportCsv(mgr)).text).filter((r) => r[0] !== "veg-sandwich" && r[0] !== "egg-sandwich");
      const ok = await importCsv(mgr, { pack: "cafe", csv: formatCsv(rows), mode: "replace", confirm: true });
      expect(ok.body.saved, JSON.stringify(ok.body.problems)).toBe(true);
      expect(ok.body.plan.removed.map((i: { id: string }) => i.id).sort()).toEqual(["egg-sandwich", "veg-sandwich"]);
      const left = (await catalog("csv-a")).map((i) => i.id);
      expect(left).not.toContain("veg-sandwich");
      expect(left).toContain("addon_brownie");
    });

    it("a manager cannot import into another shop, and the request must say one thing or the other", async () => {
      expect((await importCsv(mgr, { pack: "cafe", csv: "id,label,price\nx,X,5\n" }, "?shop=csv-b")).status).toBe(403);
      expect((await importCsv(mgr, { pack: "cafe" })).status).toBe(400);
      expect((await importCsv(mgr, { pack: "cafe", csv: "a", items: [] })).status).toBe(400);
      expect((await importCsv("", { pack: "cafe", csv: "a" })).status).toBe(401);
    });

    it("a menu photo comes back as a draft the manager reviews: nothing is saved until the import is confirmed", async () => {
      const calls: string[] = [];
      vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
        calls.push(url);
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ items: [{ name: "Filter Coffee", price: 35, category: "coffee" }, { name: "Latte", price: 190 }, { name: "Smudged", price: "??" }] }) } }] }) };
      });
      const { POST } = await import("@/app/api/admin/menu-photo/route");
      const before = await historyCount();
      const r = await call(POST, "/api/admin/menu-photo", mgr, { pack: "cafe", image: "data:image/png;base64,iVBORw0KGgo=" });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(calls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
      expect(r.body.draft).toBe(true);
      expect(r.body.items.map((i: { id: string; price: number }) => [i.id, i.price])).toEqual([["filter-coffee", 35], ["latte", 190]]);
      expect(r.body.skipped).toEqual(["Smudged: no usable price."]);
      expect(r.body.plan.added.map((i: { id: string }) => i.id)).toEqual(["filter-coffee"]);
      expect(r.body.plan.changed).toHaveLength(1); // the latte, at the price on the board
      expect(await historyCount()).toBe(before);
      expect((await catalog("csv-a")).some((i) => i.id === "filter-coffee")).toBe(false);
      // the manager corrects a price, then confirms through the same import
      const reviewed = r.body.items.map((i: { id: string; price: number }) => (i.id === "latte" ? { ...i, price: 175 } : i));
      const done = await importCsv(mgr, { pack: "cafe", items: reviewed, confirm: true });
      expect(done.body.saved).toBe(true);
      expect(await priceOf("csv-a", "latte")).toBe(175);
      expect((await catalog("csv-a")).some((i) => i.id === "filter-coffee")).toBe(true);
      // not an image, and not a signed-in caller
      expect((await call(POST, "/api/admin/menu-photo", mgr, { pack: "cafe", image: "https://example.com/x.png" })).status).toBe(400);
      expect((await call(POST, "/api/admin/menu-photo", "", { pack: "cafe", image: "data:image/png;base64,iVBORw0KGgo=" })).status).toBe(401);
      vi.unstubAllGlobals();
    });
  });

  describe("a new shop's checklist", () => {
    it("starts undone, and each step is ticked by what actually happens", async () => {
      await newShop("ob-a", "cafe");
      const mgr = managers["ob-a"]; // signing in ticks the last step
      const route = await import("@/app/api/admin/onboarding/route");
      const get = async (cookie = mgr, q = "") => call(route.GET, `/api/admin/onboarding${q}`, cookie);
      const state = (b: { steps: { id: string; done: boolean }[] }) => Object.fromEntries(b.steps.map((s) => [s.id, s.done]));
      let r = await get();
      expect(r.status).toBe(200);
      expect(state(r.body)).toEqual({ menu: false, counter: false, conversation: false, signin: true });
      expect(r.body).toMatchObject({ done: 1, total: 4, complete: false });
      expect(r.body.steps[0].href).toBe("/admin/catalog");

      const kiosks = await import("@/app/api/admin/kiosks/route");
      const made = await call(kiosks.POST, "/api/admin/kiosks", mgr, { id: "ob-a-k1", name: "Front" });
      expect(state((await get()).body).counter).toBe(false); // added, not paired yet
      expect((await get()).body.steps[1].hint).toMatch(/enter its code/);
      const { pairDevice } = await import("@/core/shops");
      await pairDevice(made.body.pairingCode);
      expect(state((await get()).body).counter).toBe(true);

      const { appendTurn } = await import("@/modules/analytics/conversations");
      appendTurn({ ts: Date.now(), sessionId: "ob-1", pack: "cafe", shopId: "ob-a", lang: "en", kind: "typed", said: "a latte", reply: "Sure", state: "BROWSE", chips: [], cards: [], options: [], cart: [], total: 0, events: [] });
      expect(state((await get()).body).conversation).toBe(true);

      const tick = await call(route.POST, "/api/admin/onboarding", mgr, { flag: "menuReviewed", value: true });
      expect(tick.status).toBe(200);
      expect(tick.body).toMatchObject({ done: 4, total: 4, complete: true });
      const untick = await call(route.POST, "/api/admin/onboarding", mgr, { flag: "menuReviewed", value: false });
      expect(state(untick.body).menu).toBe(false);
    }, 60_000);

    it("only the named flag can be set, one shop's manager cannot read another's, and the demo shop has none", async () => {
      const route = await import("@/app/api/admin/onboarding/route");
      const mgr = managers["ob-a"];
      expect((await call(route.POST, "/api/admin/onboarding", mgr, { flag: "counter", value: true })).status).toBe(400);
      expect((await call(route.POST, "/api/admin/onboarding", mgr, { flag: "menuReviewed" })).status).toBe(400);
      expect((await call(route.GET, "/api/admin/onboarding?shop=bk-a", mgr)).status).toBe(403);
      expect((await call(route.GET, "/api/admin/onboarding?shop=demo", platform)).status).toBe(400);
      expect((await call(route.GET, "/api/admin/onboarding?shop=ob-a", platform)).status).toBe(200);
    });
  });

  describe("orders", () => {
    it("a shop sees its own orders, with their lines and whether they were paid, and no other shop's", async () => {
      const pool = (globalThis as { __aivaPg?: pg.Pool }).__aivaPg!;
      const base = { sessionId: "s-ord", pack: "cafe", total: 250, ts: Date.now() };
      await data.recordOrder(pool, { ...base, orderId: "ord-a1", shopId: "bk-a", lines: [{ label: "Latte", qty: 2, unitPrice: 100 }, { label: "Brownie", qty: 1, unitPrice: 50 }] });
      await data.recordOrder(pool, { ...base, orderId: "ord-b1", shopId: "bk-b", lines: [{ label: "Tea", qty: 1, unitPrice: 250 }] });
      await data.markPaid(pool, "ord-a1", Date.now());
      const a = await data.listOrders(pool, "bk-a");
      expect(a.map((o) => o.orderId)).toEqual(["ord-a1"]);
      expect(a[0]).toMatchObject({ total: 250, lines: [{ label: "Latte", qty: 2 }, { label: "Brownie", qty: 1 }] });
      expect(a[0].paidAt).not.toBeNull();
      expect((await data.listOrders(pool, "bk-b"))[0].paidAt).toBeNull();
      expect(await data.listOrders(pool, "bk-c")).toEqual([]);
    });
  });

  describe("a newer template", () => {
    const catalogFile = () => path.join(work, "packs/vertical/cafe/catalog.json");
    const manifestFile = () => path.join(work, "packs/vertical/cafe/pack.json");
    let originalCatalog: string;
    let originalManifest: string;

    beforeAll(async () => {
      originalCatalog = fs.readFileSync(catalogFile(), "utf8");
      originalManifest = fs.readFileSync(manifestFile(), "utf8");
      await newShop("tp-a", "cafe");
      await newShop("tp-b", "cafe", [], false);
    }, 60_000);
    afterAll(() => {
      fs.writeFileSync(catalogFile(), originalCatalog);
      fs.writeFileSync(manifestFile(), originalManifest);
    });

    it("a shop is offered the new version, shown what it brings and what it will leave, and nothing is written until it says yes", async () => {
      const cat = await import("@/app/api/admin/catalog/route");
      const items = await catalog("tp-a");
      const latte = items.find((i) => i.id === "latte")!;
      expect((await call(cat.POST, "/api/admin/catalog", managers["tp-a"], { pack: "cafe", item: { ...latte, price: 180 } })).status).toBe(200); // the shop's own change
      expect((await call(cat.DELETE, "/api/admin/catalog", managers["tp-a"], { pack: "cafe", id: "veg-sandwich" }) as { status: number }).status).toBe(200); // and its own deletion

      // the template moves on: a new item, a new price for brownie, latte and veg-sandwich, and a new version
      const file = JSON.parse(originalCatalog);
      for (const i of file.items) {
        if (i.id === "brownie") i.price += 5;
        if (i.id === "latte") i.price = 175;
        if (i.id === "veg-sandwich") i.price += 10;
      }
      file.items.push({ id: "cookie", label: "Cookie", price: 60, attrs: { kind: "item", category: "snack" } });
      fs.writeFileSync(catalogFile(), JSON.stringify(file, null, 2));
      fs.writeFileSync(manifestFile(), JSON.stringify({ ...JSON.parse(originalManifest), version: 2 }, null, 2));

      const route = await import("@/app/api/admin/template/route");
      const before = await historyCount();
      const r = await call(route.GET, "/api/admin/template", managers["tp-a"]);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const plan = r.body.plan;
      expect(plan).toMatchObject({ vertical: "cafe", have: 1, latest: 2, changes: true });
      expect(plan.add.map((i: { id: string }) => i.id)).toEqual(["cookie"]);
      expect(plan.update.map((u: { before: { id: string } }) => u.before.id)).toEqual(["brownie"]);
      expect(plan.kept).toEqual(expect.arrayContaining([{ id: "latte", reason: "changed_by_shop" }, { id: "veg-sandwich", reason: "deleted_by_shop" }]));
      expect(await historyCount()).toBe(before);

      const fleet = await import("@/app/api/admin/fleet/route");
      const rows = Object.fromEntries((await call(fleet.GET, "/api/admin/fleet", platform)).body.shops.map((s: { id: string; templateUpdate: boolean }) => [s.id, s.templateUpdate]));
      expect(rows["tp-a"]).toBe(true);
      expect(rows["bk-a"]).toBe(true); // every cafe shop is behind now
    });

    it("saying yes brings the news, leaves the shop's own work, and the shop is up to date", async () => {
      const route = await import("@/app/api/admin/template/route");
      const r = await call(route.POST, "/api/admin/template", managers["tp-a"], {});
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const items = await catalog("tp-a");
      const get = (id: string) => items.find((i) => i.id === id);
      expect(get("cookie")?.price).toBe(60);
      expect(get("brownie")?.price).toBe(95); // the template's new price (it was 90)
      expect(get("latte")?.price).toBe(180); // the shop's own price stays, not the template's 175
      expect(get("veg-sandwich")).toBeUndefined(); // the shop removed it; it stays removed
      const pool = (globalThis as { __aivaPg?: pg.Pool }).__aivaPg!;
      expect((await data.getShop(pool, "tp-a"))!.templateVersion).toBe(2);
      expect((await db.query("select changed_by from catalog_history where shop_id = 'tp-a' and item_id = 'brownie' order by id desc limit 1")).rows[0].changed_by).toBe("template-update");
      expect((await db.query("select detail, actor from audit_log where shop_id = 'tp-a' and what = 'template.updated'")).rows[0]).toMatchObject({ detail: { from: 1, to: 2, added: 1, updated: 1, kept: 2 }, actor: "manager:boss@tp-a.example" });
      const again = await call(route.GET, "/api/admin/template", managers["tp-a"]);
      expect(again.body.plan).toMatchObject({ have: 2, latest: 2, changes: false });
      expect(await priceOf("tp-b", "brownie")).toBe(90); // the other shop is not touched
    });

    it("a shop nobody has touched takes every change; a manager cannot update another shop; the demo shop has no template", async () => {
      const route = await import("@/app/api/admin/template/route");
      expect((await call(route.POST, "/api/admin/template?shop=tp-b", managers["tp-a"], {})).status).toBe(403);
      expect((await call(route.GET, "/api/admin/template?shop=tp-b", managers["tp-a"])).status).toBe(403);
      const plan = (await call(route.GET, "/api/admin/template?shop=tp-b", platform)).body.plan;
      expect(plan.update.map((u: { before: { id: string } }) => u.before.id).sort()).toEqual(["brownie", "latte", "veg-sandwich"]);
      const done = await call(route.POST, "/api/admin/template?shop=tp-b", platform, {});
      expect(done.status).toBe(200);
      expect(await priceOf("tp-b", "latte")).toBe(175);
      expect((await call(route.GET, "/api/admin/template?shop=demo", platform)).status).toBe(400);
      expect((await db.query("select actor from audit_log where shop_id = 'tp-b' and what = 'template.updated'")).rows[0].actor).toBe("platform:pin");
    });
  });
});
