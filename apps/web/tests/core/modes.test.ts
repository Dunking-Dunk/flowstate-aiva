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
    expect(auto.map((m) => m.id).sort()).toEqual(["agent.livekit", "avatar.vendor", "nlu.llm"]);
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
