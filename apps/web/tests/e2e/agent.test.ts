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

const writeConfig = (agent: boolean | "auto", gemini = false, avatar = false) =>
  fs.writeFileSync(
    configFile,
    JSON.stringify({ ...repoConfig, modules: { ...repoConfig.modules, "agent.livekit": { enabled: agent }, "agent.gemini": { enabled: gemini }, "avatar.video": { enabled: avatar } } }),
  );
const GEMINI = { LLM_PROVIDER: "gemini", LLM_API_KEY: "gm-secret-for-tests", LLM_MODEL: "gemini-test" };

async function boot(env: Record<string, string> = KEYS, agent: boolean | "auto" = "auto", gemini = false, avatar = false) {
  for (const k of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "DEEPGRAM_API_KEY", "SARVAM_API_KEY", "TOKEN_RATE_PER_MIN", "LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k];
  Object.assign(process.env, env, { DATA_DIR: dir, TENANT_CONFIG: configFile });
  writeConfig(agent, gemini, avatar);
  for (const k of ["__aivaPlatform", "__aivaBus", "__aivaTokenLimiter", "__aivaAgentBeat"]) delete (globalThis as Record<string, unknown>)[k];
  vi.resetModules();
  const beat = (await import("@/app/api/agent/heartbeat/route")).POST;
  const context = (await import("@/app/api/agent/context/route")).GET;
  const understandRoute = (await import("@/app/api/agent/understand/route")).POST;
  const chatLog = (await import("@/app/api/agent/chat-log/route")).POST;
  const token = (await import("@/app/api/livekit-token/route")).POST;
  const packs = await import("@/core/packData");
  const health = (await import("@/app/api/health/route")).GET;
  const bearer = (s = SECRET) => ({ authorization: `Bearer ${s}` });
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://x${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const getToken = (body: unknown = { sessionId: "s_abc12345", lang: "en" }, ip = "1.1.1.1") =>
    token(post("/api/livekit-token", body, { "x-forwarded-for": ip }));
  const agentIsUp = () => beat(post("/api/agent/heartbeat", { rooms: 0, version: "t" }, bearer()));
  return { beat, context, token, packs, health, bearer, post, getToken, agentIsUp, understandRoute, chatLog };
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
    expect(JSON.parse(dispatch.metadata)).toEqual({ sessionId: "s_abc12345", lang: "hinglish", pack: "ticketing", mode: "brain", avatar: false, hearing: "sarvam", voice: "sarvam", here: "central" });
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

describe("open conversation (Gemini) is a separate, guarded switch", () => {
  const modeOf = async (a: Awaited<ReturnType<typeof boot>>) => {
    await a.agentIsUp();
    return JSON.parse(claims((await (await a.getToken()).json()).token).roomConfig.agents[0].metadata).mode;
  };

  it("is off by default, even with a Gemini key: the brain alone answers", async () => {
    expect(await modeOf(await boot({ ...KEYS, ...GEMINI }))).toBe("brain");
  });

  it("is on only when the switch is on, the key is Gemini's, and the live agent is up", async () => {
    expect(await modeOf(await boot({ ...KEYS, ...GEMINI }, "auto", true))).toBe("gemini");
    expect(await modeOf(await boot({ ...KEYS, ...GEMINI, LLM_PROVIDER: "openai" }, "auto", true))).toBe("brain"); // not a Gemini key
    expect(await modeOf(await boot(KEYS, "auto", true))).toBe("brain"); // no key
    // Gemini on while live voice is off is not a valid configuration (the module depends on live voice), so it is refused
    // outright rather than quietly ignored; the admin editor refuses to save it with a reason.
    const off = await boot({ ...KEYS, ...GEMINI }, false, true);
    await off.agentIsUp();
    expect((await off.getToken()).status).toBe(500);
  });

  it("shows in the status, without the key", async () => {
    const a = await boot({ ...KEYS, ...GEMINI }, "auto", true);
    await a.agentIsUp();
    const body = await (await a.health()).json();
    expect(body.capabilities.chat).toEqual({ status: "ok", using: "Gemini talks, the brain answers" });
    expect(body.capabilities.tts.using).toMatch(/Gemini/);
    expect(JSON.stringify(body)).not.toContain("gm-secret");
  });
});

describe("the agent asks whether the rules understood", () => {
  const ask = (a: Awaited<ReturnType<typeof boot>>, body: unknown, bearer = true) =>
    a.understandRoute(a.post("/api/agent/understand", body, bearer ? a.bearer() : {}));

  it("needs the LiveKit secret", async () => {
    const a = await boot();
    expect((await ask(a, { text: "hello", lang: "en", pack: "ticketing" }, false)).status).toBe(401);
  });

  it("yes for details, intents and small talk; no for anything else; and it changes nothing", async () => {
    const a = await boot();
    const says = async (text: string, lang = "en") => (await (await ask(a, { text, lang, pack: "ticketing" })).json()).understood;
    expect(await says("two tickets to Central")).toBe(true);
    expect(await says("hello")).toBe(true);
    expect(await says("yes please")).toBe(true);
    expect(await says("I want to talk to the staff")).toBe(true);
    expect(await says("Central tak do ticket", "hinglish")).toBe(true);
    expect(await says("is the airport station very far from the city centre")).toBe(true); // it names a station
    expect(await says("do you sell umbrellas and where is the washroom")).toBe(false);
    expect(await says("purple monkey dishwasher")).toBe(false);
  });

  it("refuses bad input", async () => {
    const a = await boot();
    expect((await ask(a, { text: "", lang: "en", pack: "ticketing" })).status).toBe(400);
    expect((await ask(a, { text: "hi", lang: "klingon", pack: "ticketing" })).status).toBe(400);
    expect((await ask(a, { text: "hi", lang: "en", pack: "../etc" })).status).toBe(400);
  });
});

describe("chats the conversation model answered are logged for the admin", () => {
  const conversations = path.join(dir, "conversations.jsonl");
  beforeEach(() => fs.rmSync(conversations, { force: true }));

  it("needs the secret, hides numbers and emails, and appears in the Conversations data", async () => {
    const a = await boot();
    const body = { sessionId: "s_chat1234", lang: "en", said: "my mail is a@b.co", reply: "Nice to meet you." };
    expect((await a.chatLog(a.post("/api/agent/chat-log", body))).status).toBe(401);
    expect((await a.chatLog(a.post("/api/agent/chat-log", body, a.bearer()))).status).toBe(200);
    const saved = fs.readFileSync(conversations, "utf8");
    expect(saved).toContain("agent.chat");
    expect(saved).toContain("[email]");
    expect(saved).not.toContain("a@b.co");
  });

  it("is not written when saving conversations is off", async () => {
    const a = await boot();
    fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, saveConversations: false }));
    await a.chatLog(a.post("/api/agent/chat-log", { sessionId: "s_chat1234", lang: "en", said: "hi", reply: "hello" }, a.bearer()));
    expect(fs.existsSync(conversations)).toBe(false);
  });

  it("refuses a bad session id", async () => {
    const a = await boot();
    expect((await a.chatLog(a.post("/api/agent/chat-log", { sessionId: "../x", lang: "en", said: "a", reply: "b" }, a.bearer()))).status).toBe(400);
  });
});

describe("the talking face (avatar video) is its own switch", () => {
  const meta = async (a: Awaited<ReturnType<typeof boot>>) => {
    await a.agentIsUp();
    return JSON.parse(claims((await (await a.getToken()).json()).token).roomConfig.agents[0].metadata);
  };

  it("is off by default, and asks the agent for a face only when switched on", async () => {
    expect((await meta(await boot())).avatar).toBe(false);
    expect((await meta(await boot(KEYS, "auto", false, true))).avatar).toBe(true);
  });

  it("needs no key, but does need live voice: on without it is refused as a configuration", async () => {
    const off = await boot(KEYS, false, false, true);
    await off.agentIsUp();
    expect((await off.getToken()).status).toBe(500);
  });

  it("shows in the status as a stand-in, and the drawn face is the fallback when it is off", async () => {
    const on = await boot(KEYS, "auto", false, true);
    await on.agentIsUp();
    expect((await (await on.health()).json()).capabilities.avatar).toEqual({ status: "ok", using: "photoreal face from the GPU renderer" });
    const off = await boot();
    await off.agentIsUp();
    expect((await (await off.health()).json()).capabilities.avatar.using).toBe("3D assistant (drawn in the browser)");
  });
});

describe("auto language: the agent detects the customer's language (needs Sarvam's recogniser)", () => {
  it("is refused without a Sarvam key, and the five fixed languages still work", async () => {
    const a = await boot();
    await a.agentIsUp();
    const res = await a.getToken({ sessionId: "s_auto1234", lang: "auto" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("auto_language_unavailable");
    expect((await a.getToken({ sessionId: "s_auto1234", lang: "hi" })).status).toBe(200);
  });

  it("with a Sarvam key it gives a room named auto and asks the agent for auto mode", async () => {
    const a = await boot({ ...KEYS, SARVAM_API_KEY: "sv-test" });
    await a.agentIsUp();
    const res = await a.getToken({ sessionId: "s_auto5678", lang: "auto" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.room).toBe("aiva-s_auto5678-auto");
    expect(JSON.parse(claims(body.token).roomConfig.agents[0].metadata).lang).toBe("auto");
  });

  it("rejects a language that is neither auto nor one of the five", async () => {
    const a = await boot({ ...KEYS, SARVAM_API_KEY: "sv-test" });
    await a.agentIsUp();
    expect((await a.getToken({ sessionId: "s_auto9999", lang: "fr" })).status).toBe(400);
  });
});
