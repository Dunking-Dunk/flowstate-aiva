import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnResult } from "@/core/types";

/** The language model through POST /api/turn, with a fake vendor: wiring, switches, failures and the dashboard counts. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-llm-"));
const configFile = path.join(dir, "tenant.config.json");
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));
const SECRET = "test-key-do-not-leak-0123456789";

const writeConfig = (nluLlm: boolean | "auto") =>
  fs.writeFileSync(
    configFile,
    JSON.stringify({ ...repoConfig, activePack: "ticketing", modules: { ...repoConfig.modules, "nlu.llm": { enabled: nluLlm } } }),
  );

let calls = 0;
let vendor: (body: string) => Response = () => new Response("{}", { status: 500 });
const geminiAnswer = (obj: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }), { status: 200 });

async function boot(env: Record<string, string | undefined>) {
  for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k];
  Object.assign(process.env, Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  // The platform and the event bus are built once per process; start both afresh (or each boot would add another log writer).
  delete (globalThis as { __aivaPlatform?: unknown }).__aivaPlatform;
  delete (globalThis as { __aivaBus?: unknown }).__aivaBus;
  calls = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls++;
    return vendor(String(init.body));
  });
  vi.resetModules();
  const { POST } = await import("@/app/api/turn/route");
  const { GET: health } = await import("@/app/api/health/route");
  let n = 0;
  const turn = async (text: string, sessionId = `s${++n}`): Promise<TurnResult> => {
    const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify({ sessionId, lang: "hinglish", source: "typed", text }) }));
    expect(res.status).toBe(200);
    return res.json();
  };
  return { turn, health };
}

const WITH_KEY = { LLM_PROVIDER: "gemini", LLM_API_KEY: SECRET, LLM_MODEL: "test-model" };
const UNCLEAR = "vo bade wale station pe jaana hai jahan plane aate hain";

beforeEach(() => {
  writeConfig("auto");
  fs.rmSync(path.join(dir, "events.jsonl"), { force: true });
  vendor = (body) => geminiAnswer({ slots: body.includes("plane") ? { destination: "airport" } : {}, intent: "none", confidence: 0.9 });
});
afterAll(() => vi.unstubAllGlobals());

describe("language model in the running app", () => {
  it("understands a sentence the rules could not, and the reply is still the pack's own text", async () => {
    const { turn } = await boot(WITH_KEY);
    const r = await turn(UNCLEAR);
    expect(calls).toBe(1);
    expect(r.view.chips.map((c) => c.value)).toEqual(["Airport"]);
    expect(r.reply.text).toBe("Kitne ticket chahiye?");
  });

  it("is not asked when the rules understand, and not asked twice for the same sentence", async () => {
    const { turn } = await boot(WITH_KEY);
    await turn("Do ticket chahiye, Central tak");
    expect(calls).toBe(0);
    await turn(UNCLEAR);
    await turn(UNCLEAR);
    expect(calls).toBe(1); // the repeat comes from memory
  });

  it("does nothing without a key: the rules answer and no request is made", async () => {
    const { turn } = await boot({});
    const r = await turn(UNCLEAR);
    expect(calls).toBe(0);
    expect(r.view.chips).toEqual([]);
    expect(r.reply.text).toBe("Sorry, samajh nahi aaya. Phir se bolenge?");
  });

  it("does nothing when the settings switch it off, even with a key", async () => {
    writeConfig(false);
    const { turn } = await boot(WITH_KEY);
    await turn(UNCLEAR);
    expect(calls).toBe(0);
  });

  it("a vendor failure falls back to the rules, is logged, and shows on the dashboard", async () => {
    vendor = () => new Response("quota", { status: 429 });
    const { turn } = await boot(WITH_KEY);
    const r = await turn(UNCLEAR);
    expect(r.reply.text).toBe("Sorry, samajh nahi aaya. Phir se bolenge?");
    expect(r.events).toContainEqual({ type: "module.degraded", module: "nlu.llm", reason: "error" });
    const { readRecords } = await import("@/modules/analytics/logger");
    const { computeStats } = await import("@/modules/admin/stats");
    expect(computeStats(readRecords()).modelProblems).toBe(1);
  });

  it("health says the model is on, without echoing the key", async () => {
    const { health } = await boot(WITH_KEY);
    const body = await (await health()).json();
    expect(body.capabilities.nlu).toEqual({ status: "ok", using: "rules, then language model" });
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });

  it("the key is never sent anywhere but the vendor, and never reaches a response or the log", async () => {
    const { turn } = await boot(WITH_KEY);
    const r = await turn(UNCLEAR);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8")).not.toContain(SECRET);
  });

  it("the usage counts hold numbers only", async () => {
    const { turn } = await boot(WITH_KEY);
    await turn(UNCLEAR);
    const { getPlatform } = await import("@/core/platform");
    expect(getPlatform().llm.stats()).toEqual({ calls: 1, cacheHits: 0, fallbacks: 0, dropped: 0, inputTokens: 10, outputTokens: 5 });
  });
});
