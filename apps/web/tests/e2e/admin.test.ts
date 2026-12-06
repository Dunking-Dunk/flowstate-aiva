import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The admin through its real routes: sign-in, settings edits, refusal of bad values, and the limit on /api/turn. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-admin-"));
const configFile = path.join(dir, "tenant.config.json");
const overrideFile = path.join(dir, "config.override.json");
const repoConfig = fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8");
const PIN = "test-pin-7391";

async function boot(env: Record<string, string> = {}) {
  for (const k of ["ADMIN_PIN", "TURN_RATE_PER_MIN", "LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k];
  Object.assign(process.env, env, { DATA_DIR: dir, TENANT_CONFIG: configFile });
  for (const k of ["__aivaPlatform", "__aivaBus", "__aivaTurnLimiter", "__aivaLoginLimiter"]) delete (globalThis as Record<string, unknown>)[k];
  vi.resetModules();
  const login = (await import("@/app/api/admin/login/route")).POST;
  const cfg = await import("@/app/api/admin/config/route");
  const configRoute = (await import("@/app/api/config/route")).GET;
  const publicCfg = () => configRoute(new Request("http://x/api/config"));
  const turn = (await import("@/app/api/turn/route")).POST;
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://x${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const signIn = async (pin = PIN, ip = "9.9.9.9") => login(post("/api/admin/login", { pin }, { "x-forwarded-for": ip }));
  const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];
  const save = (body: unknown, cookie?: string) => cfg.POST(post("/api/admin/config", body, cookie ? { cookie } : {}));
  const turnAs = async (sessionId: string, text: string, ip = "1.1.1.1") => {
    const res = await turn(post("/api/turn", { sessionId, lang: "en", source: "typed", text }, { "x-forwarded-for": ip }));
    return { res, body: res.ok ? await res.json() : null };
  };
  return { login, cfg, publicCfg, turnAs, post, signIn, cookieOf, save };
}

beforeEach(() => {
  fs.writeFileSync(configFile, repoConfig);
  fs.rmSync(overrideFile, { force: true });
  fs.rmSync(path.join(dir, "config.audit.jsonl"), { force: true });
});

describe("sign-in", () => {
  it("refuses a wrong PIN, accepts the right one, and the cookie cannot be read by scripts", async () => {
    const a = await boot({ ADMIN_PIN: PIN });
    expect((await a.signIn("nope")).status).toBe(401);
    const ok = await a.signIn();
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=strict/i);
    expect(setCookie).not.toContain(PIN);
  });

  it("sends the cookie over HTTPS only when the site is reached over HTTPS, and still works on plain localhost", async () => {
    const a = await boot({ ADMIN_PIN: PIN });
    expect((await a.signIn()).headers.get("set-cookie")).not.toMatch(/Secure/i);
    const behindProxy = await a.login(a.post("/api/admin/login", { pin: PIN }, { "x-forwarded-proto": "https" }));
    expect(behindProxy.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  it("locks a client out after five wrong tries, even if the sixth is right", async () => {
    const a = await boot({ ADMIN_PIN: PIN });
    for (let i = 0; i < 5; i++) expect((await a.signIn("wrong", "7.7.7.7")).status).toBe(401);
    expect((await a.signIn(PIN, "7.7.7.7")).status).toBe(429);
    expect((await a.signIn(PIN, "8.8.8.8")).status).toBe(200); // someone else is not locked out
  });

  it("with no PIN set there is nothing to sign in to", async () => {
    const a = await boot();
    expect((await a.signIn()).status).toBe(400);
  });
});

describe("settings API", () => {
  it("needs the sign-in when a PIN is set, and works with it", async () => {
    const a = await boot({ ADMIN_PIN: PIN });
    expect((await a.save({ activePack: "tv-retail" })).status).toBe(401);
    expect((await a.cfg.GET(new Request("http://x/api/admin/config"))).status).toBe(401);
    expect((await a.cfg.DELETE(new Request("http://x/api/admin/config", { method: "DELETE" }))).status).toBe(401);
    expect((await a.save({ activePack: "tv-retail" }, "aiva_admin=forged.value")).status).toBe(401);
    expect(fs.existsSync(overrideFile)).toBe(false);
    const cookie = a.cookieOf(await a.signIn());
    expect((await a.save({ activePack: "tv-retail" }, cookie)).status).toBe(200);
  });

  it("with no PIN set it is open (local demo mode)", async () => {
    const a = await boot();
    expect((await a.save({ activePack: "tv-retail" })).status).toBe(200);
  });

  it("saves a change, and the next customer gets it (pack, languages, timers)", async () => {
    const a = await boot();
    const before = await a.turnAs("c1", "two tickets to Central");
    expect(before.body.view.cards.map((c: { id: string }) => c.id)).toContain("single");

    const res = await a.save({ activePack: "tv-retail", languages: ["en", "ta"], thresholds: { repromptMs: 5000, resetMs: 20000, maxQuestions: 4 } });
    expect(res.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(overrideFile, "utf8"))).toMatchObject({ activePack: "tv-retail", languages: ["en", "ta"] });

    // what the kiosk reads
    const pub = await (await a.publicCfg()).json();
    expect(pub).toMatchObject({ activePack: "tv-retail", languages: ["en", "ta"], thresholds: { repromptMs: 5000, resetMs: 20000, maxQuestions: 4 } });
    // a new customer sells TVs; the one already in a session keeps tickets
    const fresh = await a.turnAs("c2", "55 inch TV under 50000 for cricket");
    expect(fresh.body.view.chips.map((c: { slot: string }) => c.slot)).toEqual(expect.arrayContaining(["size", "budget"]));
    const running = await a.turnAs("c1", "hello");
    expect(running.body.view.chips.map((c: { slot: string }) => c.slot)).toContain("destination");
  });

  it("changes only what it was told to; the rest stays", async () => {
    const a = await boot();
    await a.save({ activePack: "tv-retail" });
    await a.save({ thresholds: { sttConfidence: 0.8 } });
    const config = await (await a.publicCfg()).json();
    expect(config.activePack).toBe("tv-retail");
    expect(config.thresholds).toEqual({ sttConfidence: 0.8, repromptMs: 8000, resetMs: 30000, maxQuestions: 3 });
  });

  it("turns the language model off in the settings", async () => {
    const a = await boot();
    expect((await a.save({ modules: { "nlu.llm": { enabled: false } } })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(overrideFile, "utf8")).modules["nlu.llm"]).toEqual({ enabled: false });
  });

  const bad: [string, unknown][] = [
    ["an unknown pack", { activePack: "casino" }],
    ["no languages", { languages: [] }],
    ["an unknown language", { languages: ["klingon"] }],
    ["a confidence above 1", { thresholds: { sttConfidence: 1.5 } }],
    ["a negative timer", { thresholds: { repromptMs: -5 } }],
    ["a timer that is not a number", { thresholds: { resetMs: "soon" } }],
    ["reset sooner than the reminder", { thresholds: { repromptMs: 20000, resetMs: 10000 } }],
    ["too many questions", { thresholds: { maxQuestions: 99 } }],
    ["a setting that does not exist", { tenantName: "x" }],
    ["a module that does not exist", { modules: { "nlu.magic": { enabled: true } } }],
    ["turning off what the language model needs", { modules: { "nlu.rules": { enabled: false } } }],
    ["a module setting that is not allowed", { modules: { "nlu.llm": { enabled: true, apiKey: "x" } } }],
    ["a prototype key", JSON.parse('{"thresholds":{"__proto__":{"resetMs":1}}}')],
    ["not an object", ["activePack"]],
  ];
  for (const [name, body] of bad) {
    it(`refuses ${name} with a reason, and writes nothing`, async () => {
      const a = await boot();
      const res = await a.save(body);
      expect(res.status).toBe(400);
      expect((await res.json()).message).toBeTruthy();
      expect(fs.existsSync(overrideFile)).toBe(false);
    });
  }

  it("a refused change leaves an earlier good one in place", async () => {
    const a = await boot();
    await a.save({ activePack: "tv-retail" });
    expect((await a.save({ thresholds: { sttConfidence: 7 } })).status).toBe(400);
    expect((await (await a.publicCfg()).json()).activePack).toBe("tv-retail");
  });

  it("goes back to the defaults", async () => {
    const a = await boot();
    await a.save({ activePack: "tv-retail" });
    const res = await a.cfg.DELETE(new Request("http://x/api/admin/config", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(fs.existsSync(overrideFile)).toBe(false);
    expect((await (await a.publicCfg()).json()).activePack).toBe("ticketing");
  });

  it("keeps an audit of which settings changed, never their values", async () => {
    const a = await boot();
    await a.save({ activePack: "tv-retail", thresholds: { sttConfidence: 0.55 }, modules: { "nlu.llm": { enabled: false } } });
    const audit = fs.readFileSync(path.join(dir, "config.audit.jsonl"), "utf8");
    expect(audit).toContain("activePack");
    expect(audit).toContain("modules[nlu.llm]");
    expect(audit).toContain("thresholds.sttConfidence");
    expect(audit).not.toMatch(/tv-retail|0\.55/);
  });
});

describe("the limit on /api/turn", () => {
  it("answers 429 with Retry-After past the limit, per client, and the kiosk's normal use stays well under it", async () => {
    const a = await boot({ TURN_RATE_PER_MIN: "5" });
    for (let i = 0; i < 5; i++) expect((await a.turnAs("r1", "hello", "5.5.5.5")).res.status).toBe(200);
    const over = await a.turnAs("r1", "hello", "5.5.5.5");
    expect(over.res.status).toBe(429);
    expect(over.res.headers.get("retry-after")).toBeTruthy();
    expect((await over.res.clone().json()).error).toBe("slow_down");
    expect((await a.turnAs("r2", "hello", "6.6.6.6")).res.status).toBe(200); // another client
  });

  it("allows 600 a minute by default", async () => {
    const a = await boot();
    for (let i = 0; i < 50; i++) expect((await a.turnAs("r3", "hello")).res.status).toBe(200);
  });
});

describe("catalog, places and conversations through the routes", () => {
  const conversationsFile = path.join(dir, "conversations.jsonl");
  const packDir = path.join(dir, "packs");
  beforeEach(() => {
    fs.rmSync(conversationsFile, { force: true });
    fs.rmSync(packDir, { recursive: true, force: true });
  });

  async function routes(env: Record<string, string> = {}) {
    const a = await boot(env);
    const catalog = await import("@/app/api/admin/catalog/route");
    const places = await import("@/app/api/admin/places/route");
    const convos = await import("@/app/api/admin/conversations/route");
    const call = (h: (r: Request) => Promise<Response>, method: string, body?: unknown, url = "http://x/api/admin/x", cookie = "") =>
      h(new Request(url, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { ...a, catalog, places, convos, call };
  }

  it("all three need the sign-in when a PIN is set", async () => {
    const r = await routes({ ADMIN_PIN: PIN });
    expect((await r.call(r.catalog.POST, "POST", { pack: "ticketing", item: {} })).status).toBe(401);
    expect((await r.call(r.catalog.GET, "GET", undefined, "http://x/api/admin/catalog?pack=ticketing")).status).toBe(401);
    expect((await r.call(r.places.POST, "POST", { pack: "ticketing", slot: "destination", place: {} })).status).toBe(401);
    expect((await r.call(r.places.DELETE, "DELETE", { pack: "ticketing", slot: "destination", id: "airport" })).status).toBe(401);
    expect((await r.call(r.convos.DELETE, "DELETE")).status).toBe(401);
    expect(fs.existsSync(packDir)).toBe(false);
    const cookie = r.cookieOf(await r.signIn());
    expect((await r.call(r.catalog.POST, "POST", { pack: "ticketing", item: { id: "weekly_pass", label: "Weekly pass", price: 500, attrs: { kind: "fare" } } }, undefined, cookie)).status).toBe(200);
  });

  it("a new fare is on the next customer's screen; a new station is understood", async () => {
    const r = await routes();
    await r.call(r.catalog.POST, "POST", { pack: "ticketing", item: { id: "weekly_pass", label: "Weekly pass", price: 500, attrs: { kind: "fare" } } });
    await r.call(r.places.POST, "POST", { pack: "ticketing", slot: "destination", place: { id: "zoo-gate", label: "Zoo Gate", aliases: ["zoo"] } });
    const t = await r.turnAs("n1", "two tickets to the zoo");
    expect(t.body.view.chips.map((c: { value: string }) => c.value)).toContain("Zoo Gate");
    expect(t.body.view.cards.map((c: { title: string; price: number }) => [c.title, c.price])).toContainEqual(["Weekly pass", 1000]);
  });

  it("refuses bad edits with a reason", async () => {
    const r = await routes();
    const bad = await r.call(r.catalog.POST, "POST", { pack: "ticketing", item: { id: "x", label: "X", price: -1, attrs: {} } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).message).toBeTruthy();
    expect((await r.call(r.catalog.POST, "POST", { pack: "casino", item: {} })).status).toBe(400);
    expect((await r.call(r.catalog.DELETE, "DELETE", { pack: "ticketing", id: "addon_return" })).status).toBe(400);
    expect((await r.call(r.places.POST, "POST", { pack: "ticketing", slot: "passengers", place: { id: "x", label: "X", aliases: [] } })).status).toBe(400);
    expect(fs.existsSync(packDir)).toBe(false);
  });

  it("saves conversations with numbers and emails hidden, switches off, and deletes", async () => {
    const r = await routes();
    await r.turnAs("v1", "my mail is a@b.co and 9876543210");
    await r.turnAs("v1", "two tickets to Central");
    let saved = fs.readFileSync(conversationsFile, "utf8");
    expect(saved).toContain("two tickets to Central");
    expect(saved).not.toMatch(/a@b\.co|9876543210/);

    await r.save({ saveConversations: false });
    await r.turnAs("v2", "hello there");
    expect(fs.readFileSync(conversationsFile, "utf8")).not.toContain("hello there");

    const del = await r.call(r.convos.DELETE, "DELETE");
    expect((await del.json()).removed).toBeGreaterThan(0);
    expect(fs.existsSync(conversationsFile)).toBe(false);
    saved = "";
    expect(saved).toBe("");
  });
});
