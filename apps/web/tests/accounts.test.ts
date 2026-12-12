import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as data from "@/modules/postgres/data.mjs";

/**
 * Accounts, roles and the shop of each admin request (docs/PLATFORM-PLAN.md, workstreams D and the admin scoping). The password and cookie parts need no database; the
 * rest runs against a REAL Postgres (set TEST_DATABASE_URL) and is skipped without one.
 */
const URL = process.env.TEST_DATABASE_URL?.trim();
const MIGRATIONS = path.resolve(__dirname, "../../../db/migrations");
const REPO = path.resolve(__dirname, "../../..");

describe("passwords and session cookies (no database)", () => {
  it("a password is a salted scrypt hash, checked in constant time, and a short one is refused", async () => {
    const { hashPassword, verifyPassword } = await import("@/core/accounts");
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b); // each has its own salt
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("correct horse batterY", a)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    await expect(hashPassword("short")).rejects.toThrow(/at least 10/);
  });

  it("a session cookie proves only who, expires, and cannot be altered", async () => {
    const { makeUserSession, userOfSession } = await import("@/core/accounts");
    const now = 1_700_000_000_000;
    const { value } = makeUserSession("user-1", now);
    expect(userOfSession(value, now + 1000)).toBe("user-1");
    expect(userOfSession(value, now + 13 * 3600_000)).toBeNull(); // twelve hours
    const [id, exp, mac] = value.split(".");
    expect(userOfSession(`user-2.${exp}.${mac}`, now + 1000)).toBeNull(); // another person
    expect(userOfSession(`${id}.${Number(exp) + 99_999_999}.${mac}`, now + 1000)).toBeNull(); // a longer life
    expect(userOfSession(`${id}.${exp}.${mac.replace(/.$/, mac.endsWith("0") ? "1" : "0")}`, now + 1000)).toBeNull();
    expect(userOfSession("", now)).toBeNull();
    expect(userOfSession(undefined, now)).toBeNull();
    expect(userOfSession("a.b", now)).toBeNull();
  });

  it("every admin route asks who is calling, first (a route that forgets would be open)", () => {
    const root = path.resolve(__dirname, "../src/app/api/admin");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else if (e.name === "route.ts") files.push(path.join(dir, e.name));
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    const exempt = new Set(["login", "logout"]); // they are how a person becomes known
    for (const file of files) {
      const rel = path.relative(root, path.dirname(file)).replace(/\\/g, "/");
      if (exempt.has(rel)) continue;
      const src = fs.readFileSync(file, "utf8");
      const handlers = [...src.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].length;
      const checks = [...src.matchAll(/await authorize\(|await counter\(/g)].length;
      expect(checks, `${rel} has ${handlers} handler(s) and ${checks} permission check(s)`).toBeGreaterThanOrEqual(handlers);
      expect(src, rel).not.toMatch(/guard\(/);
    }
  });
});

describe.skipIf(!URL)("roles on a real database", () => {
  const schema = `t_acct_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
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
    work = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-acct-"));
    const packs = path.join(work, "packs");
    fs.cpSync(path.join(REPO, "packs"), packs, { recursive: true });
    const repoConfig = JSON.parse(fs.readFileSync(path.join(REPO, "tenant.config.json"), "utf8"));
    fs.writeFileSync(path.join(work, "tenant.config.json"), JSON.stringify({ ...repoConfig, activePack: "tv-retail", languages: ["en", "hi", "hinglish"] }));
    for (const [k, v] of Object.entries({
      DATABASE_URL: urlFor(schema), DATA_DIR: path.join(work, "data"), TENANT_CONFIG: path.join(work, "tenant.config.json"), PACKS_DIR: packs,
      KIOSK_CACHE_MS: "0", PAIR_RATE_PER_MIN: "1000", ADMIN_PIN: "root-pin-1234", KIOSK_PAIRING: "", CATALOG_SOURCE: "", SESSION_SECRET: "test-session-secret",
    })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    (globalThis as Record<string, unknown>).__aivaPg = undefined;
    (globalThis as Record<string, unknown>).__aivaPgDownUntil = undefined;
    vi.resetModules();
  });

  afterAll(async () => {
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

  /** The platform admin's cookie (the PIN session) and a way to sign a person in through the real login route. */
  async function pinCookie() {
    const { makeSessionCookie } = await import("@/core/adminAuth");
    return `aiva_admin=${makeSessionCookie().value}`;
  }
  async function login(email: string, password: string) {
    const { POST } = await import("@/app/api/admin/login/route");
    const res = await POST(req("/api/admin/login", { body: { email, password } }));
    const cookie = /aiva_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
    return { status: res.status, cookie: cookie ? `aiva_session=${cookie}` : undefined };
  }

  let platform: string;
  let mgrA: string; // a manager of shop "acct-a"
  let mgrB: string; // a manager of shop "acct-b"

  it("the platform admin creates two shops, each with a first manager, through the routes", async () => {
    platform = await pinCookie();
    const shops = await import("@/app/api/admin/shops/route");
    for (const id of ["acct-a", "acct-b"]) {
      const res = await shops.POST(req("/api/admin/shops", { cookie: platform, body: { id, name: `Shop ${id}`, vertical: "tv-retail", manager: { email: `Boss@${id}.example`, password: `${id}-password-1` } } }));
      expect(res.status, await res.clone().text()).toBe(201);
      expect((await res.json()).manager.email).toBe(`boss@${id}.example`); // stored in lower case
    }
    const a = await login("BOSS@acct-a.example", "acct-a-password-1");
    const b = await login("boss@acct-b.example", "acct-b-password-1");
    expect(a.status).toBe(200);
    mgrA = a.cookie!;
    mgrB = b.cookie!;
    expect(mgrA).toBeTruthy();
  });

  it("a wrong password and an unknown email get the same refusal, and the cookie is HttpOnly", async () => {
    const wrong = await login("boss@acct-a.example", "not-the-password");
    const unknown = await login("nobody@example.com", "whatever-it-is-1");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.cookie).toBeUndefined();
    const { POST } = await import("@/app/api/admin/login/route");
    const ok = await POST(req("/api/admin/login", { body: { email: "boss@acct-a.example", password: "acct-a-password-1" } }));
    expect(ok.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(ok.headers.get("set-cookie")).toMatch(/SameSite=strict/i);
  });

  // The permission table (docs/PLATFORM-PLAN.md section 2), one expectation per row and role. null means "allowed"; a number is the refusal.
  describe("the permission table", () => {
    const rows = async () => {
      const { PERMISSIONS } = await import("@/core/adminAccess");
      return Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[];
    };
    const EXPECT: Record<string, { platform: boolean; manager: boolean }> = {
      "staff.work": { platform: true, manager: true },
      "shops.manage": { platform: true, manager: false },
      "platform.settings": { platform: true, manager: false },
      "shop.settings": { platform: true, manager: true },
      "shop.agent": { platform: true, manager: false },
      "catalog.read": { platform: true, manager: true },
      "catalog.edit": { platform: true, manager: true },
      "lists.read": { platform: true, manager: true },
      "lists.edit": { platform: true, manager: false },
      "kiosks.manage": { platform: true, manager: true },
      "conversations.read": { platform: true, manager: true },
      "conversations.clear": { platform: true, manager: true },
      "usage.read": { platform: true, manager: true },
      "users.manage": { platform: true, manager: true },
      "users.platform": { platform: true, manager: false },
      "fleet.read": { platform: true, manager: false },
      "bulk.apply": { platform: true, manager: false },
    };

    it("the table in the code is the table in the plan: no row missing, none extra", async () => {
      expect((await rows()).sort()).toEqual(Object.keys(EXPECT).sort());
    });

    for (const [permission, want] of Object.entries(EXPECT)) {
      it(`${permission}: platform admin ${want.platform ? "may" : "may not"}, shop manager ${want.manager ? "may" : "may not"}`, async () => {
        const { authorize } = await import("@/core/adminAccess");
        const p = await authorize(req("/x?shop=acct-a", { cookie: platform }), permission as never);
        expect(p.ok).toBe(want.platform);
        const m = await authorize(req("/x", { cookie: mgrA }), permission as never);
        expect(m.ok).toBe(want.manager);
        if (!m.ok) expect(m.response.status).toBe(403);
        const nobody = await authorize(req("/x"), permission as never);
        expect(nobody.ok).toBe(false);
        if (!nobody.ok) expect(nobody.response.status).toBe(401);
      });
    }
  });

  describe("a manager is held to their own shop", () => {
    it("the shop comes from who they are; naming another shop is refused, even in the query", async () => {
      const { authorize } = await import("@/core/adminAccess");
      const own = await authorize(req("/x", { cookie: mgrA }), "catalog.read");
      expect(own.ok && own.shop).toBe("acct-a");
      const other = await authorize(req("/x?shop=acct-b", { cookie: mgrA }), "catalog.read");
      expect(other.ok).toBe(false);
      if (!other.ok) expect(other.response.status).toBe(403);
      const demo = await authorize(req("/x?shop=demo", { cookie: mgrA }), "catalog.read");
      expect(demo.ok).toBe(false);
    });

    it("a shop the platform admin had opened that is gone falls back to the demo shop, but a shop the request names that does not exist is an error", async () => {
      const { authorize, VIEW_SHOP_COOKIE } = await import("@/core/adminAccess");
      const stale = await authorize(req("/x", { cookie: `${platform}; ${VIEW_SHOP_COOKIE}=no-longer-here` }), "catalog.read");
      expect(stale.ok && stale.shop).toBe("demo");
      const named = await authorize(req("/x?shop=no-longer-here", { cookie: platform }), "catalog.read");
      expect(named.ok).toBe(false);
      if (!named.ok) expect(named.response.status).toBe(404);
    });

    it("catalog: each manager edits their own shop's prices, and the other shop and the template are untouched", async () => {
      const catalog = await import("@/app/api/admin/catalog/route");
      const read = async (cookie: string, shop = "") => {
        const res = await catalog.GET(req(`/api/admin/catalog?pack=tv-retail${shop}`, { cookie }));
        return { status: res.status, body: await res.json() };
      };
      const a = await read(mgrA);
      expect(a.status).toBe(200);
      const item = a.body.file.items.find((i: { id: string }) => i.id === "aura55");
      const saved = await catalog.POST(req("/api/admin/catalog", { cookie: mgrA, body: { pack: "tv-retail", item: { ...item, price: 12345 } } }));
      expect(saved.status, await saved.clone().text()).toBe(200);
      expect((await read(mgrA)).body.file.items.find((i: { id: string }) => i.id === "aura55").price).toBe(12345);
      expect((await read(mgrB)).body.file.items.find((i: { id: string }) => i.id === "aura55").price).toBe(item.price); // shop B is unchanged
      expect((await read(mgrB, "&shop=acct-a")).status).toBe(403); // B cannot ask for A
      const blocked = await catalog.POST(req("/api/admin/catalog?shop=acct-b", { cookie: mgrA, body: { pack: "tv-retail", item: { ...item, price: 1 } } }));
      expect(blocked.status).toBe(403);
      expect((await read(platform, "&shop=demo")).body.file.items.find((i: { id: string }) => i.id === "aura55").price).toBe(item.price); // the demo shop's file
      // who did it is on the record, in the catalog history and in the change log
      expect((await db.query("select changed_by from catalog_history where shop_id = 'acct-a' and item_id = 'aura55' and change = 'changed'")).rows[0].changed_by).toBe("manager:boss@acct-a.example");
      await vi.waitFor(async () => expect((await db.query("select actor from audit_log where shop_id = 'acct-a' and what = 'item.changed'")).rows[0]?.actor).toBe("manager:boss@acct-a.example"));
    });

    it("a manager can only open the packs their shop runs", async () => {
      const catalog = await import("@/app/api/admin/catalog/route");
      const res = await catalog.GET(req("/api/admin/catalog?pack=chennai-metro", { cookie: mgrA }));
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/does not run "chennai-metro"/);
    });

    it("an item can be rolled back from the history, and the rollback is itself recorded", async () => {
      const catalog = await import("@/app/api/admin/catalog/route");
      const hist = await (await catalog.GET(req("/api/admin/catalog?pack=tv-retail&history=1", { cookie: mgrA }))).json();
      const change = hist.history.find((h: { itemId: string; change: string }) => h.itemId === "aura55" && h.change === "changed");
      const undone = await catalog.POST(req("/api/admin/catalog", { cookie: mgrA, body: { pack: "tv-retail", rollback: change.id } }));
      expect(undone.status, await undone.clone().text()).toBe(200);
      expect((await (await catalog.GET(req("/api/admin/catalog?pack=tv-retail", { cookie: mgrA }))).json()).file.items.find((i: { id: string }) => i.id === "aura55").price).not.toBe(12345);
    });

    it("conversations: a manager sees and deletes only their own shop's", async () => {
      const { appendTurn, readShopTurns } = await import("@/modules/analytics/conversations");
      const base = { ts: Date.now(), pack: "tv-retail", lang: "en" as const, kind: "voice" as const, reply: "Hi", state: "IDLE" as const, chips: [], cards: [], options: [], cart: [], total: 0, events: [] };
      appendTurn({ ...base, sessionId: "s-a", shopId: "acct-a" });
      appendTurn({ ...base, sessionId: "s-b", shopId: "acct-b" });
      appendTurn({ ...base, sessionId: "s-demo" }); // from before shops existed: the demo shop's
      expect(readShopTurns("acct-a").map((t) => t.sessionId)).toEqual(["s-a"]);
      expect(readShopTurns("demo").map((t) => t.sessionId)).toEqual(["s-demo"]);
      const route = await import("@/app/api/admin/conversations/route");
      const res = await route.DELETE(req("/api/admin/conversations", { method: "DELETE", cookie: mgrA }));
      expect((await res.json()).removed).toBe(1);
      expect(readShopTurns("acct-a")).toEqual([]);
      expect(readShopTurns("acct-b").map((t) => t.sessionId)).toEqual(["s-b"]);
      expect(readShopTurns("demo").map((t) => t.sessionId)).toEqual(["s-demo"]);
    });

    it("counters: a manager adds their own and cannot touch another shop's (it is 'not found')", async () => {
      const kiosks = await import("@/app/api/admin/kiosks/route");
      const one = await kiosks.POST(req("/api/admin/kiosks", { cookie: mgrA, body: { id: "acct-a-k1", name: "Front", pack: "tv-retail" } }));
      expect(one.status, await one.clone().text()).toBe(201);
      expect((await one.json()).pairingCode).toMatch(/^\d{8}$/);
      const other = await kiosks.POST(req("/api/admin/kiosks", { cookie: mgrA, body: { id: "acct-b-k9", shopId: "acct-b", name: "Sneaky" } }));
      expect(other.status).toBe(403);
      const otherPack = await kiosks.POST(req("/api/admin/kiosks", { cookie: mgrA, body: { id: "acct-a-k2", name: "Other kind", pack: "chennai-metro" } }));
      expect(otherPack.status).toBe(403); // only the platform admin gives a counter another kind of assistant
      await kiosks.POST(req("/api/admin/kiosks", { cookie: mgrB, body: { id: "acct-b-k1", name: "Front B" } }));
      const route = await import("@/app/api/admin/kiosks/[id]/route");
      const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
      expect((await route.PATCH(req("/x", { method: "PATCH", cookie: mgrA, body: { repair: true } }), ctx("acct-b-k1"))).status).toBe(404);
      expect((await route.DELETE(req("/x", { method: "DELETE", cookie: mgrA }), ctx("acct-b-k1"))).status).toBe(404);
      expect(await data.getKiosk(db, "acct-b-k1")).not.toBeNull();
      expect((await route.PATCH(req("/x", { method: "PATCH", cookie: mgrA, body: { repair: true } }), ctx("acct-a-k1"))).status).toBe(200);
    });

    it("settings: a manager changes the allowed list inside its ranges, and nothing else", async () => {
      const route = await import("@/app/api/admin/shop-settings/route");
      const patch = (cookie: string, settings: unknown) => route.PATCH(req("/api/admin/shop-settings", { method: "PATCH", cookie, body: { settings } }));
      expect((await patch(mgrA, { handsFree: false, stages: { receipt: { qr: false } } })).status).toBe(200);
      const own = await (await route.GET(req("/api/admin/shop-settings", { cookie: mgrA }))).json();
      expect(own.settings).toMatchObject({ handsFree: false, stages: { receipt: { qr: false } } });
      for (const key of [{ thresholds: { repromptMs: 8000 } }, { roles: { "tv-retail": { prompt: "x" } } }, { notes: { finding: "x" } }, { selling: { upsell: false } }, { stages: { cards: 2 } }]) {
        const refused = await patch(mgrA, key);
        expect(refused.status, JSON.stringify(key)).toBe(400); // our team's, not the manager's
        expect((await refused.json()).message).toMatch(new RegExp(Object.keys(key)[0]));
      }
      expect((await (await route.GET(req("/api/admin/shop-settings", { cookie: mgrB }))).json()).settings).toEqual({}); // B is unchanged
      const tooFast = await patch(`${platform}; aiva_view_shop=acct-a`, { thresholds: { repromptMs: 10 } });
      expect(tooFast.status).toBe(400);
      expect((await tooFast.json()).message).toMatch(/repromptMs/);
      for (const key of [{ turnMode: "stt" }, { speech: { voice: "sarvam" } }, { modules: { "nlu.llm": { enabled: false } } }, { activePack: "ticketing" }, { livePack: "ticketing" }]) {
        expect((await patch(mgrA, key)).status, JSON.stringify(key)).toBe(400); // ours, not theirs
      }
      expect((await patch(`${platform}; aiva_view_shop=acct-a`, { turnMode: "stt" })).status).toBe(200); // the platform admin may, for a shop they have open
      expect((await patch(platform, { turnMode: "stt" })).status).toBe(409); // the demo shop has no settings of its own: it runs on the platform's
    });

    it("platform settings are the platform admin's alone", async () => {
      const config = await import("@/app/api/admin/config/route");
      expect((await config.GET(req("/api/admin/config", { cookie: mgrA }))).status).toBe(403);
      expect((await config.POST(req("/api/admin/config", { cookie: mgrA, body: { handsFree: true } }))).status).toBe(403);
      expect((await config.DELETE(req("/api/admin/config", { method: "DELETE", cookie: mgrA }))).status).toBe(403);
      expect((await config.GET(req("/api/admin/config", { cookie: platform }))).status).toBe(200);
      const shops = await import("@/app/api/admin/shops/route");
      expect((await shops.GET(req("/api/admin/shops", { cookie: mgrA }))).status).toBe(403);
      expect((await shops.POST(req("/api/admin/shops", { cookie: mgrA, body: { id: "mine", name: "Mine", vertical: "tv-retail" } }))).status).toBe(403);
      const places = await import("@/app/api/admin/places/route");
      expect((await places.GET(req("/api/admin/places?pack=tv-retail", { cookie: mgrA }))).status).toBe(200); // may read the lists
      expect((await places.POST(req("/api/admin/places", { cookie: mgrA, body: { pack: "tv-retail", reset: true } }))).status).toBe(403); // not change them
    });

    it("team: a manager adds and switches off people of their own shop, never another's", async () => {
      const users = await import("@/app/api/admin/users/route");
      const one = await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "cashier@acct-a.example", password: "cashier-pass-123" } }));
      expect(one.status, await one.clone().text()).toBe(201);
      expect((await one.json()).user).toMatchObject({ role: "shop_manager", shopId: "acct-a" });
      expect((await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "x@y.example", password: "cashier-pass-123", shopId: "acct-b" } }))).status).toBe(403);
      expect((await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "root@y.example", password: "cashier-pass-123", role: "platform_admin" } }))).status).toBe(403);
      expect((await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "weak@acct-a.example", password: "short" } }))).status).toBe(400);
      const list = (await (await users.GET(req("/api/admin/users", { cookie: mgrA }))).json()).users as { email: string }[];
      expect(list.map((u) => u.email).sort()).toEqual(["boss@acct-a.example", "cashier@acct-a.example"]);
      expect(JSON.stringify(list)).not.toMatch(/scrypt|password/i); // a hash never leaves the server
      const route = await import("@/app/api/admin/users/[id]/route");
      const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
      const bossB = (await data.listUsers(db, "acct-b"))[0];
      const bossA = (await data.listUsers(db, "acct-a")).find((u) => u.email === "boss@acct-a.example")!;
      const cashier = (await data.listUsers(db, "acct-a")).find((u) => u.email === "cashier@acct-a.example")!;
      const patch = (cookie: string, id: string, body: unknown) => route.PATCH(req("/x", { method: "PATCH", cookie, body }), ctx(id));
      expect((await patch(mgrA, bossB.id, { disabled: true })).status).toBe(404);
      expect((await patch(mgrA, bossA.id, { disabled: true })).status).toBe(400); // not yourself
      expect((await patch(mgrA, cashier.id, { password: "a-new-password-9" })).status).toBe(200);
      expect((await login("cashier@acct-a.example", "cashier-pass-123")).status).toBe(401);
      const cashierSession = await login("cashier@acct-a.example", "a-new-password-9");
      expect(cashierSession.status).toBe(200);
      // switching a person off ends their session at once, not at its expiry
      const { authorize } = await import("@/core/adminAccess");
      expect((await authorize(req("/x", { cookie: cashierSession.cookie }), "catalog.read")).ok).toBe(true);
      expect((await patch(mgrA, cashier.id, { disabled: true })).status).toBe(200);
      expect((await authorize(req("/x", { cookie: cashierSession.cookie }), "catalog.read")).ok).toBe(false);
      expect((await login("cashier@acct-a.example", "a-new-password-9")).status).toBe(401);
    });

    it("the demo shop is run by the platform admin: no manager can be made for it", async () => {
      const { addUser } = await import("@/core/accounts");
      await expect(addUser({ email: "demo@x.example", password: "long-enough-pass", role: "shop_manager", shopId: "demo" })).rejects.toThrow(/demo shop/);
    });
  });

  describe("shops that are switched off, and sessions that are forged", () => {
    it("a forged or altered session is nobody", async () => {
      const { authorize } = await import("@/core/adminAccess");
      const real = mgrA.replace("aiva_session=", "");
      const [id, exp, mac] = real.split(".");
      for (const bad of [`${id}.${exp}.deadbeef`, `00000000-0000-0000-0000-000000000000.${exp}.${mac}`, "aiva_session"]) {
        expect((await authorize(req("/x", { cookie: `aiva_session=${bad}` }), "catalog.read")).ok).toBe(false);
      }
    });

    it("suspending a shop locks its manager out at once", async () => {
      const { authorize } = await import("@/core/adminAccess");
      expect((await authorize(req("/x", { cookie: mgrB }), "catalog.read")).ok).toBe(true);
      const route = await import("@/app/api/admin/shops/[id]/route");
      expect((await route.PATCH(req("/x", { method: "PATCH", cookie: platform, body: { status: "suspended" } }), { params: Promise.resolve({ id: "acct-b" }) })).status).toBe(200);
      const denied = await authorize(req("/x", { cookie: mgrB }), "catalog.read");
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.response.status).toBe(403);
      expect((await login("boss@acct-b.example", "acct-b-password-1")).status).toBe(200); // they can sign in, but every call is refused
      await route.PATCH(req("/x", { method: "PATCH", cookie: platform, body: { status: "active" } }), { params: Promise.resolve({ id: "acct-b" }) });
      expect((await authorize(req("/x", { cookie: mgrB }), "catalog.read")).ok).toBe(true);
    });
  });

  describe("the platform admin opens a shop", () => {
    it("'open as shop' sets the shop their screens and calls then use, and is on the record", async () => {
      const view = await import("@/app/api/admin/view-shop/route");
      expect((await view.POST(req("/api/admin/view-shop", { cookie: mgrA, body: { shop: "acct-b" } }))).status).toBe(403);
      expect((await view.POST(req("/api/admin/view-shop", { cookie: platform, body: { shop: "no-such" } }))).status).toBe(404);
      const ok = await view.POST(req("/api/admin/view-shop", { cookie: platform, body: { shop: "acct-b" } }));
      expect(ok.status).toBe(200);
      const opened = /aiva_view_shop=([^;]+)/.exec(ok.headers.get("set-cookie") ?? "")![1];
      const { authorize } = await import("@/core/adminAccess");
      const seen = await authorize(req("/x", { cookie: `${platform}; aiva_view_shop=${opened}` }), "catalog.read");
      expect(seen.ok && seen.shop).toBe("acct-b");
      expect(seen.ok && seen.who).toBe("platform:pin");
      await vi.waitFor(async () => expect((await db.query("select actor from audit_log where shop_id = 'acct-b' and what = 'shop.opened'")).rowCount).toBe(1));
    });
  });

  describe("an admin with accounts is never open", () => {
    it("with no PIN, once a person exists, nobody gets in without signing in", async () => {
      const saved = process.env.ADMIN_PIN;
      process.env.ADMIN_PIN = "";
      try {
        const { authorize } = await import("@/core/adminAccess");
        const { forgetPeople } = await import("@/core/accounts");
        forgetPeople();
        const open = await authorize(req("/x"), "catalog.read");
        expect(open.ok).toBe(false); // people exist
        expect((await authorize(req("/x", { cookie: mgrA }), "catalog.read")).ok).toBe(true);
      } finally {
        process.env.ADMIN_PIN = saved;
      }
    });
  });

  describe("counter staff", () => {
    it("may do the counter's work in their own shop, and nothing else anywhere", async () => {
      const { PERMISSIONS, authorize } = await import("@/core/adminAccess");
      const users = await import("@/app/api/admin/users/route");
      const made = await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "till@acct-a.example", password: "acct-a-till-pass-1", role: "staff" } }));
      expect(made.status, await made.clone().text()).toBe(201);
      const staff = (await login("till@acct-a.example", "acct-a-till-pass-1")).cookie!;
      for (const permission of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) {
        const s = await authorize(req("/x", { cookie: staff }), permission);
        expect(s.ok, permission).toBe(permission === "staff.work");
      }
      const other = await authorize(req("/x?shop=acct-b", { cookie: staff }), "staff.work");
      expect(other.ok).toBe(false);
      // A manager cannot make a platform admin this way, and staff cannot make anyone.
      const up = await users.POST(req("/api/admin/users", { cookie: mgrA, body: { email: "x@acct-a.example", password: "long-enough-pass-1", role: "platform_admin" } }));
      expect(up.status).toBe(403);
      const byStaff = await users.POST(req("/api/admin/users", { cookie: staff, body: { email: "y@acct-a.example", password: "long-enough-pass-1", role: "staff" } }));
      expect(byStaff.status).toBe(403);
    });
  });
});
