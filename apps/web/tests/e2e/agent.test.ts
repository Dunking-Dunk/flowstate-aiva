import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The app's side of the live voice link: who may call the agent endpoints, the room token, and the names handed to the recogniser. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-agent-"));
const configFile = path.join(dir, "tenant.config.json");
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));
const SECRET = "lk-secret-for-tests-0123456789abcdef";
const KEYS = { LIVEKIT_URL: "wss://example.livekit.cloud", LIVEKIT_API_KEY: "APItestkey", LIVEKIT_API_SECRET: SECRET, DEEPGRAM_API_KEY: "dg-test" };

const writeConfig = (agent: boolean | "auto") =>
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, modules: { ...repoConfig.modules, "agent.livekit": { enabled: agent } } }));

async function boot(env: Record<string, string> = KEYS, agent: boolean | "auto" = "auto") {
  for (const k of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "DEEPGRAM_API_KEY", "SARVAM_API_KEY", "TOKEN_RATE_PER_MIN"]) delete process.env[k];
  Object.assign(process.env, env, { DATA_DIR: dir, TENANT_CONFIG: configFile });
  writeConfig(agent);
  for (const k of ["__aivaPlatform", "__aivaBus", "__aivaTokenLimiter", "__aivaAgentBeat"]) delete (globalThis as Record<string, unknown>)[k];
  vi.resetModules();
  const beat = (await import("@/app/api/agent/heartbeat/route")).POST;
  const context = (await import("@/app/api/agent/context/route")).GET;
  const token = (await import("@/app/api/livekit-token/route")).POST;
  const packs = await import("@/core/packData");
  const health = (await import("@/app/api/health/route")).GET;
  const bearer = (s = SECRET) => ({ authorization: `Bearer ${s}` });
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://x${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const getToken = (body: unknown = { sessionId: "s_abc12345", lang: "en" }, ip = "1.1.1.1") =>
    token(post("/api/livekit-token", body, { "x-forwarded-for": ip }));
  const agentIsUp = () => beat(post("/api/agent/heartbeat", { rooms: 0, version: "t" }, bearer()));
  return { beat, context, token, packs, health, bearer, post, getToken, agentIsUp };
}

const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));

beforeEach(() => {
  fs.rmSync(path.join(dir, "packs"), { recursive: true, force: true });
});

describe("who may call the agent endpoints", () => {
  it("only the agent, with the LiveKit secret", async () => {
    const a = await boot();
    expect((await a.beat(a.post("/api/agent/heartbeat", {}))).status).toBe(401);
    expect((await a.beat(a.post("/api/agent/heartbeat", {}, a.bearer("wrong-secret")))).status).toBe(401);
    expect((await a.beat(a.post("/api/agent/heartbeat", {}, { authorization: "Basic abc" }))).status).toBe(401);
    expect((await a.context(new Request("http://x/api/agent/context?pack=ticketing"))).status).toBe(401);
    expect((await a.context(new Request("http://x/api/agent/context?pack=ticketing", { headers: a.bearer("nope") }))).status).toBe(401);
    expect((await a.agentIsUp()).status).toBe(200);
  });

  it("nobody at all when the secret is not set", async () => {
    const a = await boot({});
    expect((await a.beat(a.post("/api/agent/heartbeat", {}, { authorization: "Bearer " }))).status).toBe(401);
    expect((await a.beat(a.post("/api/agent/heartbeat", {}, a.bearer("")))).status).toBe(401);
  });
});

describe("heartbeat and the status everyone sees", () => {
  it("live voice is unavailable until the agent reports in, then on", async () => {
    const a = await boot();
    const before = (await (await a.health()).json()).capabilities.agent;
    expect(before.status).toBe("unavailable");
    await a.agentIsUp();
    const after = await (await a.health()).json();
    expect(after.capabilities.agent).toEqual({ status: "ok", using: "LiveKit agent" });
    expect(after.tier).toBe(1);
    expect(after.keys.livekit).toBe(true);
    expect(JSON.stringify(after)).not.toMatch(/lk-secret|dg-test|APItestkey/);
  });

  it("without keys it is plainly off and the kiosk stays on browser voice", async () => {
    const a = await boot({});
    expect((await (await a.health()).json()).tier).toBe(0);
  });
});

describe("the names handed to the recogniser", () => {
  it("lists the store's names, most useful first, from the current data", async () => {
    const a = await boot();
    const get = async (pack: string) => (await a.context(new Request(`http://x/api/agent/context?pack=${pack}`, { headers: a.bearer() }))).json();
    const t = await get("ticketing");
    expect(t.keyterms.slice(0, 6)).toEqual(expect.arrayContaining(["Central", "Airport", "Old Fort"]));
    expect(t.keyterms.indexOf("Central")).toBeLessThan(t.keyterms.indexOf("sentral")); // names before spellings
    const tv = await get("tv-retail");
    expect(tv.keyterms).toEqual(expect.arrayContaining(["Nova 43", "Samsung"].filter((x) => x === "Nova 43")));
    expect(t.keyterms.length).toBeLessThanOrEqual(80);
    expect(new Set(t.keyterms.map((x: string) => x.toLowerCase())).size).toBe(t.keyterms.length);
  });

  it("a station added in the admin reaches the next customer's recogniser", async () => {
    const a = await boot();
    a.packs.savePlace("ticketing", "destination", { id: "zoo-gate", label: "Zoo Gate", aliases: ["zoo"] });
    const res = await a.context(new Request("http://x/api/agent/context?pack=ticketing", { headers: a.bearer() }));
    expect((await res.json()).keyterms).toContain("Zoo Gate");
  });

  it("refuses an unknown pack", async () => {
    const a = await boot();
    expect((await a.context(new Request("http://x/api/agent/context?pack=../etc", { headers: a.bearer() }))).status).toBe(400);
  });
});

describe("the room token", () => {
  it("is refused with a reason when live voice cannot run, so the kiosk keeps browser speech", async () => {
    expect((await (await boot({})).getToken()).status).toBe(503);
    expect((await (await (await boot({})).getToken()).json()).error).toBe("disabled"); // no keys at all: not asked for
    expect((await (await (await boot({ LIVEKIT_URL: KEYS.LIVEKIT_URL })).getToken()).json()).error).toBe("key_not_set"); // half set up
    expect((await (await (await boot(KEYS)).getToken()).json()).error).toBe("agent_not_running"); // keys, but no worker
    const off = await boot(KEYS, false);
    await off.agentIsUp();
    expect((await (await off.getToken()).json()).error).toBe("disabled");
  });

  it("is for ONE room, short-lived, and sends the agent in with the session, language and pack", async () => {
    const a = await boot();
    await a.agentIsUp();
    const res = await a.getToken({ sessionId: "s_abc12345", lang: "hinglish" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ url: "wss://example.livekit.cloud", room: "aiva-s_abc12345-hinglish" });
    const c = claims(body.token);
    expect(c.iss).toBe("APItestkey");
    expect(c.sub).toBe("kiosk-s_abc12345");
    expect(c.exp - c.nbf).toBeLessThanOrEqual(15 * 60 + 5);
    expect(c.video).toMatchObject({ room: "aiva-s_abc12345-hinglish", roomJoin: true, canPublish: true, canSubscribe: true });
    expect(c.video.roomCreate).toBeFalsy();
    expect(c.video.roomAdmin).toBeFalsy();
    const dispatch = c.roomConfig.agents[0];
    expect(dispatch.agentName).toBe("aiva");
    expect(JSON.parse(dispatch.metadata)).toEqual({ sessionId: "s_abc12345", lang: "hinglish", pack: "ticketing" });
    expect(c.roomConfig).toMatchObject({ emptyTimeout: 30, departureTimeout: 20 });
  });

  it("never carries a key or the secret", async () => {
    const a = await boot();
    await a.agentIsUp();
    const text = JSON.stringify(await (await a.getToken()).json());
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("dg-test");
  });

  it("uses the active pack for a new customer", async () => {
    const a = await boot();
    await a.agentIsUp();
    fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: "tv-retail" }));
    const c = claims((await (await a.getToken()).json()).token);
    expect(JSON.parse(c.roomConfig.agents[0].metadata).pack).toBe("tv-retail");
  });

  const bad: [string, unknown][] = [
    ["a session id with a slash", { sessionId: "../admin", lang: "en" }],
    ["a session id that is too short", { sessionId: "ab", lang: "en" }],
    ["a session id with spaces", { sessionId: "s abc 123", lang: "en" }],
    ["an unknown language", { sessionId: "s_abc12345", lang: "klingon" }],
    ["no body fields", {}],
  ];
  for (const [name, body] of bad) {
    it(`refuses ${name}`, async () => {
      const a = await boot();
      await a.agentIsUp();
      expect((await a.getToken(body)).status).toBe(400);
    });
  }

  it("is rate limited per client", async () => {
    const a = await boot({ ...KEYS, TOKEN_RATE_PER_MIN: "3" });
    await a.agentIsUp();
    for (let i = 0; i < 3; i++) expect((await a.getToken(undefined, "4.4.4.4")).status).toBe(200);
    expect((await a.getToken(undefined, "4.4.4.4")).status).toBe(429);
    expect((await a.getToken(undefined, "5.5.5.5")).status).toBe(200);
  });
});
