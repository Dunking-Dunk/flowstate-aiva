import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TurnResult } from "@/core/types";
import * as data from "@/modules/postgres/data.mjs";

/**
 * Shops on the request path (docs/PLATFORM-PLAN.md, workstream C): pairing a kiosk, who is asking, the layers of configuration, what a manager may change, and above
 * all that one shop never reaches another's conversations or catalog. Against a REAL Postgres (set TEST_DATABASE_URL); without it these are skipped.
 */
const URL = process.env.TEST_DATABASE_URL?.trim();
const MIGRATIONS = path.resolve(__dirname, "../../../db/migrations");
const REPO = path.resolve(__dirname, "../../..");
const schema = `t_shops_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
const urlFor = (s: string) => {
  const u = new globalThis.URL(URL!);
  u.searchParams.set("options", `-c search_path=${s}`);
  return u.toString();
};
const until = async (check: () => Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

describe.skipIf(!URL)("shops on the request path", () => {
  let admin: pg.Pool;
  let db: pg.Pool;
  let work: string;
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: URL, max: 1 });
    await admin.query(`create schema ${schema}`);
    db = new pg.Pool({ connectionString: urlFor(schema), max: 4 });
    await data.migrate(db, MIGRATIONS);
    // a folder of its own for the data, the config and a copy of the verticals, so a vertical can carry a defaults.json without touching the repo
    work = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-shops-"));
    const packs = path.join(work, "packs");
    fs.cpSync(path.join(REPO, "packs"), packs, { recursive: true });
    fs.writeFileSync(path.join(packs, "vertical", "tv-retail", "defaults.json"), JSON.stringify({ roles: { "tv-retail": { prompt: "Be brief and friendly." } }, handsFree: false }));
    const repoConfig = JSON.parse(fs.readFileSync(path.join(REPO, "tenant.config.json"), "utf8"));
    fs.writeFileSync(path.join(work, "tenant.config.json"), JSON.stringify({ ...repoConfig, activePack: "tv-retail", languages: ["en", "hi", "hinglish"] }));
    for (const [k, v] of Object.entries({
      DATABASE_URL: urlFor(schema), DATA_DIR: path.join(work, "data"), TENANT_CONFIG: path.join(work, "tenant.config.json"), PACKS_DIR: packs,
      KIOSK_CACHE_MS: "0", PAIR_RATE_PER_MIN: "1000", ADMIN_PIN: "", KIOSK_PAIRING: "", CATALOG_SOURCE: "", LIVEKIT_API_SECRET: "test-secret",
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

  const req = (url: string, init: { method?: string; body?: unknown; cookie?: string; bearer?: string } = {}) =>
    new Request(`http://x${url}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  const cookieOf = (res: Response) => /aiva_kiosk=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

  /** A shop with one paired counter, made through the admin routes, as a platform admin would. Returns the cookie the device holds. */
  async function shopWithKiosk(id: string, pack = "tv-retail") {
    const shops = await import("@/app/api/admin/shops/route");
    const kiosks = await import("@/app/api/admin/kiosks/route");
    const pair = await import("@/app/api/kiosk/pair/route");
    const made = await shops.POST(req("/api/admin/shops", { body: { id, name: `Shop ${id}`, vertical: pack } }));
    expect(made.status, await made.clone().text()).toBe(201);
    const k = await kiosks.POST(req("/api/admin/kiosks", { body: { id: `${id}-k1`, shopId: id, name: "Counter 1", pack } }));
    expect(k.status).toBe(201);
    const code = (await k.json()).pairingCode as string;
    const paired = await pair.POST(req("/api/kiosk/pair", { body: { code } }));
    expect(paired.status).toBe(200);
    return { cookie: `aiva_kiosk=${cookieOf(paired)}`, code, kioskId: `${id}-k1` };
  }

  const turn = async (cookie: string | undefined, sessionId: string, extra: object = {}): Promise<{ status: number; body: TurnResult & { error?: string } }> => {
    const { POST } = await import("@/app/api/turn/route");
    const res = await POST(req("/api/turn", { cookie, body: { sessionId, lang: "en", source: "tap", ui: { action: "focus", id: "aura55" }, ...extra } }));
    return { status: res.status, body: await res.json() };
  };
  const priceOf = (r: { body: TurnResult }) => r.body.view?.cards.find((c) => c.id === "aura55")?.price;

  describe("pairing", () => {
    it("a code is eight digits, works once, and the device token is kept only as a hash", async () => {
      await data.createShop(db, { id: "pair-shop", name: "Pair", vertical: "tv-retail" });
      const { kiosk, code } = await data.createKiosk(db, { id: "pair-k", shopId: "pair-shop", name: "Pair counter", pack: "tv-retail" });
      expect(code).toMatch(/^\d{8}$/);
      expect(kiosk).toMatchObject({ paired: false, pairingOpen: true });
      expect(await data.pairKiosk(db, "00000000")).toBeNull();
      expect(await data.pairKiosk(db, "12ab")).toBeNull();
      const paired = await data.pairKiosk(db, `${code.slice(0, 4)} ${code.slice(4)}`); // the spaces a person types are fine
      expect(paired).toMatchObject({ kioskId: "pair-k", shopId: "pair-shop" });
      expect(await data.pairKiosk(db, code)).toBeNull(); // used
      expect((await data.kioskByToken(db, paired!.token))!.kiosk).toMatchObject({ id: "pair-k", paired: true, pairingOpen: false });
      const row = (await db.query("select token_hash, pair_code_hash from kiosks where id = 'pair-k'")).rows[0];
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.token_hash).not.toBe(paired!.token);
      expect(row.pair_code_hash).toBeNull();
      expect(await data.kioskByToken(db, "not-a-token")).toBeNull();
    });

    it("an expired code does not work, and a new code signs the old device out", async () => {
      await data.createShop(db, { id: "pair-shop2", name: "Pair 2", vertical: "tv-retail" });
      const { code } = await data.createKiosk(db, { id: "pair-k2", shopId: "pair-shop2", name: "Counter", pack: "tv-retail" });
      await db.query("update kiosks set pair_expires_at = now() - interval '1 second' where id = 'pair-k2'");
      expect(await data.pairKiosk(db, code)).toBeNull();
      const again = await data.repairKiosk(db, "pair-k2");
      const first = await data.pairKiosk(db, again.code);
      expect(first).not.toBeNull();
      const second = await data.repairKiosk(db, "pair-k2");
      expect(await data.kioskByToken(db, first!.token)).toBeNull(); // signed out
      expect(await data.pairKiosk(db, second.code)).not.toBeNull();
    });

    it("the pair route answers the same for every bad code, sets an HttpOnly cookie on success, never returns the token, and limits guessing", async () => {
      const pair = await import("@/app/api/kiosk/pair/route");
      const bad = await pair.POST(req("/api/kiosk/pair", { body: { code: "99999999" } }));
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ error: "invalid_code" });
      const { code } = await shopWithKiosk("pair-route");
      expect(code).toMatch(/^\d{8}$/);
      const made = await data.createKiosk(db, { id: "pair-route-k2", shopId: "pair-route", name: "Second", pack: "tv-retail" });
      const ok = await pair.POST(req("/api/kiosk/pair", { body: { code: made.code } }));
      expect(ok.status).toBe(200);
      expect(ok.headers.get("set-cookie")).toMatch(/aiva_kiosk=[^;]+; Path=\/; HttpOnly; SameSite=Lax/);
      const text = await ok.text();
      expect(text).not.toContain(cookieOf(ok)!);
      const { RateLimiter } = await import("@/core/rateLimit");
      const holder = globalThis as { __aivaPairLimiter?: unknown };
      const generous = holder.__aivaPairLimiter;
      holder.__aivaPairLimiter = new RateLimiter(10); // the real allowance: ten tries a minute
      let limited = 0;
      for (let i = 0; i < 30; i++) if ((await pair.POST(req("/api/kiosk/pair", { body: { code: "11111111" } }))).status === 429) limited++;
      expect(limited).toBe(20);
      holder.__aivaPairLimiter = generous;
    });
  });

  describe("who is asking", () => {
    it("no cookie is the single-shop install; a paired cookie is its shop and counter; an unknown one is refused", async () => {
      const { identify } = await import("@/core/shops");
      expect(await identify(req("/x"))).toEqual({ ok: true, identity: {} });
      const { cookie, kioskId } = await shopWithKiosk("who-a");
      const known = await identify(req("/x", { cookie }));
      expect(known).toMatchObject({ ok: true, identity: { shopId: "who-a", kioskId } });
      expect(await identify(req("/x", { cookie: "aiva_kiosk=forged" }))).toEqual({ ok: false, status: 401, error: "kiosk_unpaired" });
    });

    it("KIOSK_PAIRING=required refuses a device with no cookie; a suspended shop is refused; reopening it works again", async () => {
      const { identify } = await import("@/core/shops");
      const { cookie } = await shopWithKiosk("who-b");
      process.env.KIOSK_PAIRING = "required";
      expect(await identify(req("/x"))).toEqual({ ok: false, status: 401, error: "kiosk_unpaired" });
      process.env.KIOSK_PAIRING = "";
      const route = await import("@/app/api/admin/shops/[id]/route");
      const patch = (status: string) => route.PATCH(req("/api/admin/shops/who-b", { method: "PATCH", body: { status } }), { params: Promise.resolve({ id: "who-b" }) });
      expect((await patch("suspended")).status).toBe(200);
      expect(await identify(req("/x", { cookie }))).toEqual({ ok: false, status: 403, error: "shop_suspended" });
      expect((await turn(cookie, "s_susp")).status).toBe(403);
      expect((await patch("active")).status).toBe(200);
      expect((await identify(req("/x", { cookie }))).ok).toBe(true);
    });

    it("the config the kiosk reads is its own: its pack, its shop name, the shop's languages, the vertical's defaults", async () => {
      const { cookie } = await shopWithKiosk("who-c");
      const { GET } = await import("@/app/api/config/route");
      const own = await (await GET(req("/api/config", { cookie }))).json();
      expect(own).toMatchObject({ tenant: "who-c", activePack: "tv-retail", shopName: "Shop who-c", languages: ["en"], handsFree: false }); // handsFree from the template's defaults.json
      const single = await (await GET(req("/api/config"))).json();
      expect(single).toMatchObject({ tenant: "demo", languages: ["en", "hi", "hinglish"] });
      expect(single.shopName).toBeUndefined();
      const gone = await GET(req("/api/config", { cookie: "aiva_kiosk=forged" }));
      expect(gone.status).toBe(401);
      expect(await gone.json()).toEqual({ error: "kiosk_unpaired" });
    });

    it("the screen says \"Demo data\" until the shop's manager has looked the starter menu over, and always on the demo install", async () => {
      const { cookie } = await shopWithKiosk("who-d");
      const { GET } = await import("@/app/api/config/route");
      expect((await (await GET(req("/api/config", { cookie }))).json()).demo).toBe(true); // the starter prices are invented
      expect((await (await GET(req("/api/config"))).json()).demo).toBe(true);
      const { setFlag } = await import("@/core/onboarding");
      const { forgetShop } = await import("@/core/shops");
      await setFlag("who-d", "menuReviewed", true);
      forgetShop("who-d");
      expect((await (await GET(req("/api/config", { cookie }))).json()).demo).toBe(false);
      expect((await (await GET(req("/api/config"))).json()).demo).toBe(true);
    });
  });

  describe("open counters", () => {
    it("a listed counter opens by link without pairing; an unlisted one does not, by link or by a made-up cookie", async () => {
      const { identify } = await import("@/core/shops");
      const { GET } = await import("@/app/shop/[kiosk]/route");
      const visit = (kiosk: string) => GET(req(`/shop/${kiosk}`), { params: Promise.resolve({ kiosk }) });
      await shopWithKiosk("open-a");
      await shopWithKiosk("open-b");
      process.env.PUBLIC_KIOSKS = "open-a-k1";
      try {
        const yes = await visit("open-a-k1");
        expect(yes.status).toBe(307);
        expect(yes.headers.get("location")).toBe("/");
        expect(yes.headers.get("set-cookie")).toContain("aiva_open=open-a-k1; Path=/; HttpOnly");
        expect(await identify(req("/x", { cookie: "aiva_open=open-a-k1" }))).toMatchObject({ ok: true, identity: { shopId: "open-a", kioskId: "open-a-k1" } });
        const no = await visit("open-b-k1");
        expect(no.headers.get("set-cookie")).toContain("Max-Age=0");
        expect(await identify(req("/x", { cookie: "aiva_open=open-b-k1" }))).toEqual({ ok: true, identity: {} });
      } finally {
        delete process.env.PUBLIC_KIOSKS;
      }
      expect(await identify(req("/x", { cookie: "aiva_open=open-a-k1" }))).toEqual({ ok: true, identity: {} }); // taken off the list: the link stops working
    });
  });

  describe("settings", () => {
    it("a manager may set what is allowed, inside its range; everything else is refused with nothing written", async () => {
      const { saveSettings, composeConfig } = await import("@/core/shops");
      await shopWithKiosk("set-a");
      // the timings are our team's: a manager is refused them by name, with nothing written
      await expect(saveSettings({ shopId: "set-a" }, { thresholds: { repromptMs: 9000 } }, "shop_manager")).rejects.toThrow(/thresholds/);
      const cfg = await saveSettings({ shopId: "set-a" }, { languages: ["en", "ta"], thresholds: { repromptMs: 9000 } }, "platform_admin");
      expect(cfg).toMatchObject({ languages: ["en", "ta"], thresholds: { repromptMs: 9000, resetMs: 30000 } });
      const stored = async () => (await data.getShop(db, "set-a"))!.settings;
      expect(await stored()).toEqual({ languages: ["en", "ta"], thresholds: { repromptMs: 9000 } });
      for (const bad of [
        { speech: { voice: "sarvam" } }, // ours: costs money
        { modules: { "tts.sarvam": { enabled: false } } },
        { activePack: "ticketing" },
        { languages: [] },
        { languages: ["klingon"] },
        { surprise: true },
      ]) {
        await expect(saveSettings({ shopId: "set-a" }, bad, "shop_manager"), JSON.stringify(bad)).rejects.toThrow();
      }
      for (const bad of [
        { thresholds: { repromptMs: 100 } }, // below the safe range
        { thresholds: { sttConfidence: 0.1 } },
        { thresholds: { resetMs: 9000 } }, // not above the reprompt time of 9000, and below the range too
      ]) {
        await expect(saveSettings({ shopId: "set-a" }, bad, "platform_admin"), JSON.stringify(bad)).rejects.toThrow();
      }
      await expect(saveSettings({ shopId: "set-a" }, { thresholds: { repromptMs: 20000, resetMs: 12000 } }, "platform_admin")).rejects.toThrow(/resetMs/); // each in range, together not
      expect(await stored()).toEqual({ languages: ["en", "ta"], thresholds: { repromptMs: 9000 } }); // untouched by every refusal
      await expect(saveSettings({ shopId: "no-such" }, { handsFree: true }, "shop_manager")).rejects.toThrow(/no shop/);
      void composeConfig;
    });

    it("the platform admin may also set speech and modules for a shop; the change is audited with the shop", async () => {
      const { saveSettings } = await import("@/core/shops");
      await shopWithKiosk("set-b");
      const cfg = await saveSettings({ shopId: "set-b" }, { speech: { voice: "deepgram" }, modules: { "tts.sarvam": { enabled: false } } }, "platform_admin");
      expect(cfg.speech.voice).toBe("deepgram");
      expect(await until(async () => (await db.query("select 1 from audit_log where shop_id = 'set-b' and what = 'shop.settings.changed'")).rowCount === 1)).toBe(true);
    });

    it("a counter has its own settings over the shop's, and the next request sees a change at once", async () => {
      const { saveSettings } = await import("@/core/shops");
      const { cookie, kioskId } = await shopWithKiosk("set-c");
      await saveSettings({ shopId: "set-c" }, { kioskStation: "central" }, "shop_manager");
      await saveSettings({ shopId: "set-c", kioskId }, { kioskStation: "guindy", languages: ["en", "hi"] }, "shop_manager");
      const { GET } = await import("@/app/api/config/route");
      expect(await (await GET(req("/api/config", { cookie }))).json()).toMatchObject({ languages: ["en", "hi"] });
      await expect(saveSettings({ shopId: "set-c", kioskId: "set-a-k1" }, { handsFree: true }, "shop_manager")).rejects.toThrow(/no kiosk/); // another shop's counter
      expect((await data.getKiosk(db, kioskId))!.settings).toEqual({ kioskStation: "guindy", languages: ["en", "hi"] });
    });

    it("a stored layer that is not valid is skipped, and the kiosk keeps working", async () => {
      const { cookie } = await shopWithKiosk("set-d");
      await db.query(`update shops set settings = '{"thresholds": {"repromptMs": 5}, "nonsense": 1}' where id = 'set-d'`);
      const { GET } = await import("@/app/api/config/route");
      const res = await GET(req("/api/config", { cookie }));
      expect(res.status).toBe(200);
      expect((await res.json()).thresholds.repromptMs).toBe(8000); // the platform's value
    });
  });

  describe("draft and publish", () => {
    it("a draft is seen only by a preview, goes live on publish, and an earlier version can be put back", async () => {
      const { saveDraft, publishDraft, discardDraft, restoreVersion, history } = await import("@/core/publish");
      const { configFor, identityFor, saveSettings } = await import("@/core/shops");
      const { checkConfig } = await import("@/core/platform");
      const { kioskId } = await shopWithKiosk("set-p");
      const target = { shopId: "set-p", kioskId };
      const counterNow = async (preview = false) => {
        const who = await identityFor("set-p", kioskId);
        if (!who.ok) throw new Error(who.error);
        return configFor({ ...who.identity, preview }, () => checkConfig());
      };
      const stored = async () => (await data.getKiosk(db, kioskId))!;

      await expect(saveDraft(target, { stages: { cards: 2 } }, [], "shop_manager")).rejects.toThrow(); // the sale's stages are our team's
      await saveDraft(target, { tone: "Be formal.", stages: { receipt: { qr: false } } }, [], "shop_manager");
      expect((await stored()).settings).toEqual({});
      expect((await counterNow()).tone).toBeUndefined();
      expect((await counterNow(true)).tone).toBe("Be formal.");

      await publishDraft(target, "a manager");
      expect((await counterNow()).tone).toBe("Be formal.");
      expect((await stored()).draft).toBeNull();
      expect((await history(target)).map((v) => v.version)).toEqual([2, 1]); // what was there before the first change is kept too

      // Reset hands a key back to the level above; a draft equal to what is live is no draft.
      await expect(saveDraft(target, {}, ["stages.cards"], "shop_manager")).rejects.toThrow(/cannot be reset/); // not the manager's to hand back
      await expect(saveDraft(target, {}, ["roles"], "shop_manager")).rejects.toThrow(/cannot be reset/);
      expect((await saveDraft(target, {}, ["stages.receipt.qr"], "shop_manager")).draft).toEqual({ tone: "Be formal." });
      await discardDraft(target);
      await expect(publishDraft(target)).rejects.toThrow(/nothing to publish/);
      expect((await saveDraft(target, { tone: "Be formal." }, [], "shop_manager")).draft).toBeNull();

      const first = (await history(target)).at(-1)!;
      await restoreVersion(target, first.id, "shop_manager", "a manager");
      expect((await stored()).settings).toEqual({});
      expect((await history(target))[0].version).toBe(3);
      await expect(restoreVersion({ shopId: "set-p" }, first.id, "shop_manager")).rejects.toThrow(/no such version/); // a counter's version is not the shop's

      // A change saved at once is carried into a waiting draft, so publishing it does not undo the change.
      await saveDraft(target, { note: "By the door." }, [], "shop_manager");
      await saveSettings(target, { handsFree: true }, "shop_manager");
      await publishDraft(target);
      expect((await stored()).settings).toEqual({ handsFree: true, note: "By the door." });
    });

    it("a manager putting an old version back leaves our team's technical settings as they are", async () => {
      const { saveDraft, publishDraft, restoreVersion, history } = await import("@/core/publish");
      const { kioskId } = await shopWithKiosk("set-r");
      const target = { shopId: "set-r", kioskId };
      await saveDraft(target, { thresholds: { repromptMs: 9000 }, stages: { cards: 2 }, roles: { "tv-retail": { prompt: "Be brief." } } }, [], "platform_admin");
      await publishDraft(target, "our team");
      await saveDraft(target, { note: "By the door.", stages: { receipt: { qr: false } } }, [], "shop_manager");
      await publishDraft(target, "a manager");
      const first = (await history(target)).at(-1)!; // before the first change: nothing set
      await restoreVersion(target, first.id, "shop_manager", "a manager");
      expect((await data.getKiosk(db, kioskId))!.settings).toEqual({ thresholds: { repromptMs: 9000 }, stages: { cards: 2 }, roles: { "tv-retail": { prompt: "Be brief." } } });
    });

    it("a draft is checked like any change", async () => {
      const { saveDraft } = await import("@/core/publish");
      const { kioskId } = await shopWithKiosk("set-q");
      const target = { shopId: "set-q", kioskId };
      await expect(saveDraft(target, { speech: { voice: "deepgram" } }, [], "shop_manager")).rejects.toThrow();
      await expect(saveDraft(target, {}, ["languages"], "shop_manager")).rejects.toThrow(/cannot be reset/);
      await expect(saveDraft({ shopId: "set-p", kioskId }, { handsFree: true }, [], "shop_manager")).rejects.toThrow(/no kiosk/);
    });
  });

  describe("the staff screen", () => {
    it("shows calls and orders of one shop, and each is done once", async () => {
      await shopWithKiosk("set-s");
      await shopWithKiosk("set-t");
      const now = Date.now();
      await data.recordHandoff(db, { sessionId: "s-1", pack: "tv-retail", lang: "ta", ts: now, shopId: "set-s", kioskId: "set-s-k1" });
      await data.recordHandoff(db, { sessionId: "s-2", pack: "tv-retail", lang: "en", ts: now - 3_600_000, shopId: "set-s", kioskId: "set-s-k1" }); // long over
      const order = (orderId: string, payMethod: string) => data.recordOrder(db, { orderId, sessionId: "s-1", pack: "tv-retail", total: 500, ts: now, shopId: "set-s", kioskId: "set-s-k1", payMethod, lines: [{ label: "Thing", qty: 2, unitPrice: 250 }] });
      await order("S-CASH", "counter");
      await order("S-LEFT", "stripe"); // never paid: nobody's work
      await order("S-FREE", "none");

      const board = await data.staffBoard(db, "set-s", now);
      expect(board.calls).toMatchObject([{ counter: "Counter 1", lang: "ta", claimedBy: null }]);
      expect(board.orders.map((o) => o.orderId).sort()).toEqual(["S-CASH", "S-FREE"]);
      expect(board.orders[0].lines).toEqual([{ label: "Thing", qty: 2 }]);
      expect((await data.staffBoard(db, "set-t", now)).orders).toEqual([]);

      const call = board.calls[0].id;
      expect(await data.claimCall(db, "set-t", call, "x")).toBe(false); // another shop's call
      expect(await data.claimCall(db, "set-s", call, "staff:a")).toBe(true);
      expect(await data.claimCall(db, "set-s", call, "staff:b")).toBe(false);
      await data.cancelCalls(db, "s-1"); // somebody is on the way: the customer going back does not remove it
      expect((await data.staffBoard(db, "set-s", now)).calls).toHaveLength(1);
      expect(await data.resolveCall(db, "set-s", call)).toBe(true);
      expect((await data.staffBoard(db, "set-s", now)).calls).toEqual([]);

      expect(await data.markHandedOver(db, "set-s", "S-CASH", "staff:a")).toBe(false); // not paid yet
      expect(await data.markCounterPaid(db, "set-s", "S-CASH", "staff:a")).toBe(true);
      expect(await data.markHandedOver(db, "set-s", "S-CASH", "staff:a")).toBe(true);
      expect(await data.markHandedOver(db, "set-s", "S-FREE", "staff:a")).toBe(true);
      expect((await data.staffBoard(db, "set-s", now)).orders).toEqual([]);

      await data.saveMessage(db, { id: "m-1", shopId: "set-s", orderId: "S-CASH", channel: "whatsapp", state: "queued", attempts: 1, last2: "10" });
      expect((await data.staffBoard(db, "set-s", now)).failed).toEqual([]);
      await data.saveMessage(db, { id: "m-1", shopId: "set-s", orderId: "S-CASH", channel: "whatsapp", state: "failed", attempts: 5, last2: "10" });
      expect((await data.staffBoard(db, "set-s", now)).failed).toMatchObject([{ orderId: "S-CASH", channel: "whatsapp", last2: "10" }]);
    });
  });

  describe("isolation", () => {
    it("two shops sell the same pack at their own prices, and each counter sees only its own", async () => {
      const a = await shopWithKiosk("iso-a");
      const b = await shopWithKiosk("iso-b");
      const base = (await data.loadCatalogFile(db, "tv-retail", "iso-a"))!;
      expect(base.items.length).toBeGreaterThan(3); // each shop started from a copy of the template's catalog
      const cheaper = structuredClone(base);
      cheaper.items.find((i) => i.id === "aura55")!.price = 1111;
      await data.syncCatalog(db, cheaper, { shop: "iso-a" });
      const templatePrice = base.items.find((i) => i.id === "aura55")!.price;
      expect(priceOf(await turn(a.cookie, "s_iso_a1"))).toBe(1111);
      expect(priceOf(await turn(b.cookie, "s_iso_b1"))).toBe(templatePrice);
      expect(priceOf(await turn(undefined, "s_iso_demo"))).toBe(templatePrice); // the single-shop install is neither
    });

    it("a conversation belongs to its shop: another shop's counter, and an unpaired device, are refused", async () => {
      const a = await shopWithKiosk("iso-c");
      const b = await shopWithKiosk("iso-d");
      expect((await turn(a.cookie, "s_own_a")).status).toBe(200);
      const stolen = await turn(b.cookie, "s_own_a");
      expect(stolen.status).toBe(403);
      expect(stolen.body.error).toBe("wrong_shop");
      expect((await turn(undefined, "s_own_a")).status).toBe(403); // the single-shop install cannot take part either
      expect((await turn(a.cookie, "s_own_a")).status).toBe(200); // and its owner still can
      expect((await turn(a.cookie, "s_own_demo")).status).toBe(200);
      await turn(undefined, "s_own_demo2");
      expect((await turn(a.cookie, "s_own_demo2")).status).toBe(403); // a shop's counter cannot take part in the single-shop install's
      expect(await until(async () => (await db.query("select count(*)::int n from turns where session_id = 's_own_a' and shop_id = 'iso-c'")).rows[0].n >= 2)).toBe(true);
      expect((await db.query("select count(*)::int n from turns where session_id = 's_own_a' and shop_id <> 'iso-c'")).rows[0].n).toBe(0);
    });

    it("the voice agent may name the shop; a browser may not, and a stranger's bearer does nothing", async () => {
      await shopWithKiosk("iso-e");
      const { POST } = await import("@/app/api/turn/route");
      const body = { sessionId: "s_agent_1", lang: "en", source: "tap", ui: { action: "focus", id: "aura55" }, shopId: "iso-e" };
      const asAgent = await POST(req("/api/turn", { body, bearer: "test-secret" }));
      expect(asAgent.status).toBe(200);
      expect(await until(async () => (await db.query("select shop_id from sessions where id = 's_agent_1'")).rows[0]?.shop_id === "iso-e")).toBe(true);
      const asBrowser = await POST(req("/api/turn", { body: { ...body, sessionId: "s_agent_2" } }));
      expect(asBrowser.status).toBe(200);
      expect(await until(async () => (await db.query("select shop_id from sessions where id = 's_agent_2'")).rows[0]?.shop_id === "demo")).toBe(true); // the field was dropped
      const wrongSecret = await POST(req("/api/turn", { body: { ...body, sessionId: "s_agent_3" }, bearer: "guess" }));
      expect(wrongSecret.status).toBe(200);
      expect(await until(async () => (await db.query("select shop_id from sessions where id = 's_agent_3'")).rows[0]?.shop_id === "demo")).toBe(true);
      const unknown = await POST(req("/api/turn", { body: { ...body, sessionId: "s_agent_4", shopId: "no-such-shop" }, bearer: "test-secret" }));
      expect(unknown.status).toBe(401);
      // the agent's role and word list come from the shop's own catalog
      const pack = await import("@/app/api/agent/pack/route");
      const role = await (await pack.GET(req("/api/agent/pack?pack=tv-retail&shop=iso-e", { bearer: "test-secret" }))).json();
      expect(role.items.map((i: { id: string }) => i.id)).toContain("aura55");
      expect((await pack.GET(req("/api/agent/pack?pack=tv-retail&shop=iso-e"))).status).toBe(401); // not for browsers
    });

    it("the admin routes need the platform admin, and a shop's catalog survives its kiosk being removed", async () => {
      process.env.ADMIN_PIN = "1234";
      try {
        const shops = await import("@/app/api/admin/shops/route");
        expect((await shops.GET(req("/api/admin/shops"))).status).toBe(401);
        expect((await shops.POST(req("/api/admin/shops", { body: { id: "nope", name: "No", vertical: "tv-retail" } }))).status).toBe(401);
        const kiosks = await import("@/app/api/admin/kiosks/route");
        expect((await kiosks.POST(req("/api/admin/kiosks", { body: { id: "x-k", shopId: "iso-a", name: "x", pack: "tv-retail" } }))).status).toBe(401);
      } finally {
        process.env.ADMIN_PIN = "";
      }
      const shops = await import("@/app/api/admin/shops/route");
      const list = await (await shops.GET(req("/api/admin/shops"))).json();
      expect(list.shops.find((s: { id: string }) => s.id === "iso-a").kiosks).toHaveLength(1);
      expect((await shops.POST(req("/api/admin/shops", { body: { id: "Bad Id", name: "x", vertical: "tv-retail" } }))).status).toBe(400);
      expect((await shops.POST(req("/api/admin/shops", { body: { id: "unknown-vertical", name: "x", vertical: "bakery" } }))).status).toBe(400);
      const route = await import("@/app/api/admin/kiosks/[id]/route");
      expect((await route.DELETE(req("/x", { method: "DELETE" }), { params: Promise.resolve({ id: "iso-a-k1" }) })).status).toBe(200);
      expect(await data.getKiosk(db, "iso-a-k1")).toBeNull();
      expect((await data.loadCatalogFile(db, "tv-retail", "iso-a"))!.items.length).toBeGreaterThan(3);
    });

    it("a cafe shop made from the template: its own menu, and 'sold out' in its admin reaches its next customer and no other shop's", async () => {
      const a = await shopWithKiosk("iso-g", "cafe");
      const b = await shopWithKiosk("iso-h", "cafe");
      const catalog = await import("@/app/api/admin/catalog/route");
      const read = await (await catalog.GET(req("/api/admin/catalog?pack=cafe&shop=iso-g"))).json();
      const latte = read.file.items.find((i: { id: string }) => i.id === "latte");
      expect(latte.attrs).toMatchObject({ mod_size_large: 30, mod_milk_oat: 40 }); // the modifiers came with the template
      const saved = await catalog.POST(req("/api/admin/catalog?shop=iso-g", { body: { pack: "cafe", item: { ...latte, attrs: { ...latte.attrs, stock: false } } } }));
      expect(saved.status, await saved.clone().text()).toBe(200);
      const ask = (cookie: string, sessionId: string) => turn(cookie, sessionId, { source: "typed", text: "a large oat coffee", ui: undefined });
      const ra = await ask(a.cookie, "s_cafe_g");
      const rb = await ask(b.cookie, "s_cafe_h");
      const ids = (r: { body: TurnResult }) => r.body.view.cards.map((c) => c.id);
      expect(ids(ra)).not.toContain("latte"); // sold out in shop G
      expect(ids(ra)).toContain("cappuccino");
      expect(ids(rb)).toContain("latte"); // shop H still has it
      expect(rb.body.view.cards.find((c) => c.id === "latte")?.price).toBe(170 + 30 + 40);
      // a price the manager sets is the price the next customer is told
      const cappuccino = read.file.items.find((i: { id: string }) => i.id === "cappuccino");
      await catalog.POST(req("/api/admin/catalog?shop=iso-g", { body: { pack: "cafe", item: { ...cappuccino, price: 200 } } }));
      expect((await ask(a.cookie, "s_cafe_g2")).body.view.cards.find((c) => c.id === "cappuccino")?.price).toBe(200 + 30 + 40);
      expect((await ask(b.cookie, "s_cafe_h2")).body.view.cards.find((c) => c.id === "cappuccino")?.price).toBe(160 + 30 + 40);
    });

    it("a second counter in a shop can run a different pack, and gets that pack's starting catalog once", async () => {
      await shopWithKiosk("iso-f", "tv-retail");
      const kiosks = await import("@/app/api/admin/kiosks/route");
      const res = await kiosks.POST(req("/api/admin/kiosks", { body: { id: "iso-f-metro", shopId: "iso-f", name: "Metro counter", pack: "chennai-metro" } }));
      expect(res.status).toBe(201);
      expect((await data.loadCatalogFile(db, "chennai-metro", "iso-f"))!.items.length).toBeGreaterThan(0);
      const priced = (await data.loadCatalogFile(db, "chennai-metro", "iso-f"))!;
      priced.items[0].price += 1;
      await data.syncCatalog(db, priced, { shop: "iso-f" });
      await kiosks.POST(req("/api/admin/kiosks", { body: { id: "iso-f-metro2", shopId: "iso-f", name: "Metro 2", pack: "chennai-metro" } }));
      expect((await data.loadCatalogFile(db, "chennai-metro", "iso-f"))!.items[0].price).toBe(priced.items[0].price); // not overwritten by the template
    });
  });
});
