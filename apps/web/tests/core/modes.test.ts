import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry } from "@/core/builtins";
import { loadConfig, type AppConfig } from "@/core/config";
import { describeSpeech, resolveModes, speechProviders, type Runtime } from "@/core/modes";

const base = loadConfig(path.resolve(__dirname, "../../../../tenant.config.json"), "no-override");
const withToggle = (id: string, enabled: boolean | "auto"): AppConfig => ({
  ...base,
  modules: { ...base.modules, [id]: { enabled } },
});

const livekit = { LIVEKIT_URL: "wss://x", LIVEKIT_API_KEY: "k-secret", LIVEKIT_API_SECRET: "s-secret" };
const sarvam = { SARVAM_API_KEY: "sv-secret" };
const llm = { LLM_PROVIDER: "anthropic", LLM_API_KEY: "llm-secret", LLM_MODEL: "m" };
const deepgram = { DEEPGRAM_API_KEY: "dg-secret" };
const avatar = { AVATAR_PROVIDER: "simli", AVATAR_API_KEY: "av-secret" };
const everything: Runtime = { agentReachable: true, llmWired: true, avatarWired: true };

const statuses = (env: Record<string, string>, config = base, runtime = everything) => {
  const m = resolveModes(env, config, runtime);
  const c = m.capabilities;
  return { tier: m.tier, agent: c.agent.status, nlu: c.nlu.status, avatar: c.avatar.status };
};

// The mode matrix in PLAN 6.9. M5 and M6 are failures while running, not something keys can show.
describe("mode matrix", () => {
  it("M0 no keys: tier 0, nothing asked for, no notices", () => {
    expect(statuses({})).toEqual({ tier: 0, agent: "disabled", nlu: "disabled", avatar: "disabled" });
    expect(resolveModes({}, base).notices).toEqual([]);
  });

  it("M1 to M3: live voice, then the model, then the vendor avatar", () => {
    expect(statuses({ ...livekit, ...sarvam })).toEqual({ tier: 1, agent: "ok", nlu: "disabled", avatar: "disabled" });
    expect(statuses({ ...livekit, ...sarvam, ...llm })).toMatchObject({ tier: 1, nlu: "ok" });
    expect(statuses({ ...livekit, ...sarvam, ...llm, ...avatar })).toMatchObject({ tier: 1, avatar: "ok" });
  });

  it("Deepgram is a speech provider too: LiveKit and Deepgram give tier 1, and the voice out is English only", () => {
    expect(statuses({ ...livekit, ...deepgram })).toEqual({ tier: 1, agent: "ok", nlu: "disabled", avatar: "disabled" });
    const m = resolveModes({ ...livekit, ...deepgram }, base, everything).capabilities;
    expect(m.stt.using).toBe("Deepgram (all languages)"); // no Sarvam key: Deepgram hears every language
    expect(m.tts.using).toMatch(/English/);
    expect(JSON.stringify(m)).not.toContain("dg-secret");
    expect(statuses(deepgram)).toMatchObject({ tier: 0, agent: "key_not_set" }); // Deepgram alone cannot run a room
  });

  it("M4 LiveKit without Sarvam: tier 0 with a key-not-set notice", () => {
    expect(statuses(livekit)).toMatchObject({ tier: 0, agent: "key_not_set" });
    expect(resolveModes(livekit, base, everything).notices[0]).toMatch(/Live voice: key not set/);
  });

  it("M7 empty strings are the same as no keys", () => {
    const blank = Object.fromEntries(Object.keys({ ...livekit, ...sarvam, ...llm, ...avatar }).map((k) => [k, "  "]));
    expect(statuses(blank)).toEqual(statuses({}));
  });

  it("M8 a model key alone: tier 0 with the model on", () => {
    expect(statuses(llm)).toEqual({ tier: 0, agent: "disabled", nlu: "ok", avatar: "disabled" });
    expect(statuses({ LLM_API_KEY: "x" })).toMatchObject({ nlu: "key_not_set" });
  });

  it("follows the toggles: off wins over keys, required without keys is reported", () => {
    expect(statuses({ ...livekit, ...sarvam }, withToggle("agent.livekit", false))).toMatchObject({ tier: 0, agent: "disabled" });
    expect(statuses(llm, withToggle("nlu.llm", false))).toMatchObject({ nlu: "disabled" });
    expect(statuses({}, withToggle("nlu.llm", true))).toMatchObject({ nlu: "key_not_set" });
  });

  it("does not claim features this build does not have, and never echoes a key", () => {
    const env = { ...livekit, ...sarvam, ...llm, ...avatar };
    const modes = resolveModes(env, base);
    expect(modes.tier).toBe(0);
    expect(modes.capabilities.agent.status).toBe("unavailable");
    expect(modes.capabilities.nlu.status).toBe("ok"); // the model is wired into the brain
    expect(modes.capabilities.avatar.status).toBe("unavailable");
    expect(JSON.stringify(modes)).not.toMatch(/secret|wss:/);
  });

  it("has a registered module for every toggle in the committed config", () => {
    const { auto } = createRegistry().resolve(base);
    expect(auto.map((m) => m.id).sort()).toEqual(["agent.gemini", "agent.livekit", "avatar.vendor", "nlu.llm", "stt.sarvam", "tts.sarvam"]);
  });
});

describe("which keys are not set, by name, for the admin and the kiosk", () => {
  const setup = (env: Record<string, string>, config = base, runtime = everything) => resolveModes(env, config, runtime).setup;
  const states = (env: Record<string, string>) => Object.fromEntries(setup(env).keys.map((k) => [k.id, k.state]));
  const gemini = { LLM_PROVIDER: "gemini", LLM_API_KEY: "g-secret", LLM_MODEL: "m" };

  it("no keys: Tier 0, and LiveKit and Sarvam are named as needed", () => {
    expect(states({})).toEqual({ livekit: "missing", sarvam: "missing", gemini: "missing", deepgram: "not_needed" });
    const s = setup({});
    expect(s.attention).toBe(true);
    expect(s.summary).toBe("Tier 0: browser voice. Live voice needs LiveKit, Sarvam and Gemini keys.");
    expect(s.line).toBe("LiveKit: key not set · Sarvam: key not set · Gemini: key not set · Deepgram: not needed");
  });

  it("everything needed is set: Tier 1, Deepgram not needed, nothing to show", () => {
    const s = setup({ ...livekit, ...sarvam, ...gemini });
    expect(states({ ...livekit, ...sarvam, ...gemini }).deepgram).toBe("not_needed");
    expect(s.summary).toBe("Tier 1: live voice is on.");
    expect(s.attention).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(/secret|wss:/);
  });

  it("Deepgram instead of Sarvam still gives Tier 1, and says what is lost", () => {
    expect(states({ ...livekit, ...deepgram })).toMatchObject({ sarvam: "optional", deepgram: "set" });
    expect(setup({ ...livekit, ...deepgram }).summary).toMatch(/^Tier 1/);
  });

  it("Gemini is needed for live voice: without it, or with it switched off, the rules answer and it says so", () => {
    const env = { ...livekit, ...sarvam };
    expect(states(env).gemini).toBe("missing");
    expect(setup(env).summary).toBe("Tier 1: live voice is on. Without a Gemini key it answers by rules only.");
    expect(setup(env, base, { ...everything, agentReachable: false }).summary).toBe("Tier 0: browser voice. Live voice needs the Gemini key.");
    const off = setup({ ...env, ...gemini }, withToggle("agent.gemini", false));
    expect(off.summary).toMatch(/switched off in Settings, so it answers by rules only/);
    expect(off.attention).toBe(true);
  });

  it("an OpenRouter key counts as the language model, and the pop-up names it", () => {
    const env = { ...livekit, ...sarvam, LLM_ROUTER: "openrouter", OPENROUTER_API_KEY: "or-secret" };
    expect(states(env).gemini).toBe("set");
    expect(setup(env).keys.find((k) => k.id === "gemini")?.name).toBe("OpenRouter");
    expect(setup(env).summary).toBe("Tier 1: live voice is on.");
    expect(JSON.stringify(setup(env))).not.toContain("or-secret");
    expect(resolveModes(env, base, everything).capabilities.chat.status).toBe("ok");
    // a key without the switch is not enough: the agent would still call Google, and fail
    expect(states({ ...livekit, ...sarvam, OPENROUTER_API_KEY: "or-secret" }).gemini).toBe("missing");
  });

  it("open conversation comes on by itself with a Gemini key", () => {
    expect(resolveModes({ ...livekit, ...sarvam, ...gemini }, base, everything).capabilities.chat.status).toBe("ok");
  });

  it("says why it is Tier 0 when the keys are there", () => {
    const env = { ...livekit, ...sarvam, ...gemini };
    expect(setup(env, base, { ...everything, agentReachable: false }).summary).toMatch(/voice agent is not running/);
    expect(setup(env, withToggle("agent.livekit", false)).summary).toMatch(/switched off in Settings/);
  });

  it("names only the LiveKit variables that are missing", () => {
    const note = setup({ LIVEKIT_URL: "wss://x" }).keys[0].note;
    expect(note).toBe("Needed for live voice. Not set: LIVEKIT_API_KEY, LIVEKIT_API_SECRET.");
  });
});

describe("the face: 3D assistant by default, photoreal as the GPU option", () => {
  const modesOf = (config: AppConfig, env: Record<string, string> = {}, runtime: Runtime = everything) => resolveModes(env, config, runtime);

  it("shows the 3D assistant in both tiers with no key, no server and no setting", () => {
    const tier0 = modesOf(base);
    expect(tier0.avatarCharacter).toBe(true);
    expect(tier0.avatarVideo).toBe(false);
    expect(tier0.capabilities.avatar.using).toBe("3D assistant (drawn in the browser)");
    const tier1 = modesOf(base, { ...livekit, ...deepgram });
    expect(tier1.avatarCharacter).toBe(true);
    expect(tier1.capabilities.avatar.using).toBe("3D assistant (drawn in the browser)");
  });

  it("can be switched off, which brings back the plain drawn face", () => {
    const m = modesOf(withToggle("avatar.character", false));
    expect(m.avatarCharacter).toBe(false);
    expect(m.capabilities.avatar.using).toBe("drawn avatar");
  });

  it("the photoreal face is its own switch, needs the live agent, and replaces the 3D assistant while on", () => {
    expect(modesOf(withToggle("avatar.video", true)).avatarVideo).toBe(false); // no live agent: stays off
    const on = modesOf(withToggle("avatar.video", true), { ...livekit, ...deepgram });
    expect(on.avatarVideo).toBe(true);
    expect(on.capabilities.avatar.using).toBe("photoreal face from the GPU renderer");
  });
});

describe("who hears and who speaks (the admin's speech settings)", () => {
  const both = { ...deepgram, ...sarvam };
  const pr = (env: Record<string, string>, hearing = "auto", voice = "auto") => speechProviders(env, { hearing, voice });

  it("auto: Deepgram for English and Sarvam for Hindi and Tamil, with both keys", () => {
    expect(pr(both)).toEqual({ hearingEnglish: "deepgram", hearingIndic: "sarvam", voiceEnglish: "deepgram", voiceIndic: "sarvam" });
  });

  it("each choice is honoured, and a missing key falls back to the other provider", () => {
    expect(pr(both, "sarvam", "sarvam")).toEqual({ hearingEnglish: "sarvam", hearingIndic: "sarvam", voiceEnglish: "sarvam", voiceIndic: "sarvam" });
    expect(pr(both, "deepgram", "deepgram")).toEqual({ hearingEnglish: "deepgram", hearingIndic: "deepgram", voiceEnglish: "deepgram", voiceIndic: null }); // Deepgram cannot speak Hindi or Tamil
    expect(pr(deepgram, "sarvam", "sarvam")).toEqual({ hearingEnglish: "deepgram", hearingIndic: "deepgram", voiceEnglish: "deepgram", voiceIndic: null });
    expect(pr(sarvam)).toEqual({ hearingEnglish: "sarvam", hearingIndic: "sarvam", voiceEnglish: "sarvam", voiceIndic: "sarvam" });
    expect(pr({})).toEqual({ hearingEnglish: null, hearingIndic: null, voiceEnglish: null, voiceIndic: null });
  });

  it("the status line says it plainly", () => {
    expect(describeSpeech(both, { hearing: "auto", voice: "auto" }, true)).toEqual({
      hearing: "Deepgram (English), Sarvam (Hindi, Tamil, Auto)",
      voice: "Deepgram (English), Sarvam (Hindi, Tamil), Gemini as backup",
    });
    expect(describeSpeech(both, { hearing: "sarvam", voice: "sarvam" }, false)).toEqual({
      hearing: "Sarvam (all languages, detects the language itself)",
      voice: "Sarvam (English, Hindi, Tamil)",
    });
    expect(describeSpeech(deepgram, { hearing: "auto", voice: "auto" }, true).voice).toBe("Deepgram (English), Gemini (Hindi, Tamil)");
  });
});

describe("Sarvam is the default for hearing and speaking", () => {
  it("the shipped config asks for Sarvam both ways, and the status line says so", () => {
    expect(base.speech).toEqual({ hearing: "sarvam", voice: "sarvam" });
    const m = resolveModes({ ...livekit, ...deepgram, ...sarvam }, base, everything);
    expect(m.capabilities.stt.using).toBe("Sarvam (all languages, detects the language itself)");
    expect(m.capabilities.tts.using).toBe("Sarvam (English, Hindi, Tamil)");
  });

  it("without a Sarvam key it falls back to Deepgram for what Deepgram can do, and says so", () => {
    const m = resolveModes({ ...livekit, ...deepgram }, base, everything);
    expect(m.capabilities.stt.using).toBe("Deepgram (all languages)");
    expect(m.capabilities.tts.using).toBe("Deepgram (English)");
  });
});
