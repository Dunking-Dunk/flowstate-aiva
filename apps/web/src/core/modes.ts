import type { AppConfig } from "./config";

/**
 * Provider resolver (PLAN 4.7, task 3.4): which tier is active and the state of each keyed
 * feature, from the keys that are set and the module toggles. Pure, and it never returns a
 * key value. Server-side only.
 */

export type CapabilityStatus =
  | "ok" // keys set and the feature can run
  | "key_not_set" // asked for, or half configured, but keys are missing
  | "disabled" // switched off, or not asked for
  | "unavailable"; // keys set, but the feature is not built or not reachable

export type CapabilityName = "agent" | "stt" | "tts" | "nlu" | "avatar" | "chat";

export interface Capability {
  status: CapabilityStatus;
  using: string; // what actually serves the customer right now
}

export type Provider = "deepgram" | "sarvam" | null;

/**
 * Who hears and who speaks, from the setting and the keys. Mirrors services/agent/voice.py (stt_provider, tts_chain): keep them equal.
 * Indic = Hindi, Hinglish, Tamil, Thanglish and Auto-detect. Deepgram has no Hindi or Tamil voice, so it can only speak English.
 */
export function speechProviders(env: Env, speech: { hearing: string; voice: string } | undefined) {
  const dg = hasAll(env, "deepgram");
  const sv = hasAll(env, "sarvam");
  const hearing = speech?.hearing ?? "sarvam"; // Sarvam for both unless the admin chose otherwise
  const voice = speech?.voice ?? "sarvam";
  const pick = (first: "deepgram" | "sarvam"): Provider => {
    const order: ("deepgram" | "sarvam")[] = first === "deepgram" ? ["deepgram", "sarvam"] : ["sarvam", "deepgram"];
    return order.find((p) => (p === "deepgram" ? dg : sv)) ?? null;
  };
  return {
    hearingEnglish: pick(hearing === "sarvam" ? "sarvam" : "deepgram"),
    hearingIndic: pick(hearing === "deepgram" ? "deepgram" : "sarvam"),
    voiceEnglish: pick(voice === "sarvam" ? "sarvam" : "deepgram"),
    voiceIndic: voice === "deepgram" ? null : sv ? ("sarvam" as const) : null,
  };
}

const NAME: Record<string, string> = { deepgram: "Deepgram", sarvam: "Sarvam" };

export function describeSpeech(env: Env, speech: { hearing: string; voice: string } | undefined, gemini: boolean) {
  const s = speechProviders(env, speech);
  const hear =
    s.hearingEnglish && s.hearingEnglish === s.hearingIndic
      ? `${NAME[s.hearingEnglish]} (all languages${s.hearingEnglish === "sarvam" ? ", detects the language itself" : ""})`
      : [s.hearingEnglish && `${NAME[s.hearingEnglish]} (English)`, s.hearingIndic && `${NAME[s.hearingIndic]} (Hindi, Tamil, Auto)`].filter(Boolean).join(", ");
  const say = [
    s.voiceEnglish && `${NAME[s.voiceEnglish]} (English${s.voiceEnglish === "sarvam" && s.voiceIndic ? ", Hindi, Tamil" : ""})`,
    s.voiceIndic && s.voiceEnglish !== "sarvam" && `Sarvam (Hindi, Tamil)`,
    !s.voiceIndic && gemini && "Gemini (Hindi, Tamil)",
    s.voiceIndic && gemini && "Gemini as backup",
  ].filter(Boolean);
  return { hearing: hear || "browser speech", voice: say.length ? say.join(", ") : "browser voice" };
}

export interface Modes {
  tier: 0 | 1;
  /** The agent draws a talking face and publishes it as video (switch "avatar.video"). */
  avatarVideo: boolean;
  /** The 3D assistant, drawn in the browser (switch "avatar.character", on unless switched off). The default face in both tiers. */
  avatarCharacter: boolean;
  capabilities: Record<CapabilityName, Capability>;
  notices: string[];
}

/** What this build can really do. Flip each as the feature is wired in. */
export interface Runtime {
  agentReachable: boolean; // LiveKit voice agent (Part 4)
  llmWired: boolean; // language-model understanding (T1.8)
  avatarWired: boolean; // vendor avatar (Part 4)
}

export const RUNTIME: Runtime = { agentReachable: false, llmWired: true, avatarWired: false };

type Env = Record<string, string | undefined>;
type Toggle = boolean | "auto";

const KEYS = {
  livekit: ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"],
  sarvam: ["SARVAM_API_KEY"],
  deepgram: ["DEEPGRAM_API_KEY"],
  llm: ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL"],
  avatar: ["AVATAR_PROVIDER", "AVATAR_API_KEY"],
};

const NAMES: Record<CapabilityName, string> = {
  agent: "Live voice",
  stt: "Speech in",
  tts: "Voice out",
  nlu: "Language model",
  avatar: "Avatar video",
  chat: "Open conversation",
};

// Compose passes empty strings for unset keys, so blank counts as not set.
const isSet = (env: Env, name: string) => Boolean(env[name]?.trim());
export const hasAll = (env: Env, group: keyof typeof KEYS) => KEYS[group].every((k) => isSet(env, k));
const hasAny = (env: Env, group: keyof typeof KEYS) => KEYS[group].some((k) => isSet(env, k));

const toggle = (config: AppConfig, id: string): Toggle => config.modules[id]?.enabled ?? "auto";

function status(mode: Toggle, complete: boolean, partial: boolean, runs: boolean): CapabilityStatus {
  if (mode === false) return "disabled";
  if (!complete) return mode === true || partial ? "key_not_set" : "disabled";
  return runs ? "ok" : "unavailable";
}

export function resolveModes(env: Env, config: AppConfig, runtime: Runtime = RUNTIME): Modes {
  // Live voice needs LiveKit and one speech provider. Deepgram is what we use; Sarvam is the other option.
  const voice = hasAll(env, "deepgram") ? "Deepgram" : hasAll(env, "sarvam") ? "Sarvam" : null;
  const agent = status(
    toggle(config, "agent.livekit"),
    hasAll(env, "livekit") && voice !== null,
    hasAny(env, "livekit") || hasAny(env, "sarvam") || hasAny(env, "deepgram"),
    runtime.agentReachable,
  );
  const live = agent === "ok";
  // Open conversation: Gemini answers what the rules do not understand (small talk, questions about the place), under guardrails,
  // and gives Hindi and Tamil a voice. Needs the live agent, a Gemini key, and the switch on (it is off until someone turns it on).
  const geminiKey = hasAll(env, "llm") && ["gemini", "google"].includes((env.LLM_PROVIDER ?? "").trim().toLowerCase());
  // The talking face from the agent needs no key, only the live agent and the switch (off until someone turns it on).
  const video = toggle(config, "avatar.video") === true && live;
  const character = toggle(config, "avatar.character") !== false; // on unless someone switches it off: no key, no server, no GPU
  const chat = status(toggle(config, "agent.gemini"), geminiKey, hasAny(env, "llm"), live && runtime.agentReachable);
  const nlu = status(toggle(config, "nlu.llm"), hasAll(env, "llm"), hasAny(env, "llm"), runtime.llmWired);
  // The vendor avatar rides on the live voice session, so it cannot run without it.
  const avatar = status(
    toggle(config, "avatar.vendor"),
    hasAll(env, "avatar"),
    hasAny(env, "avatar"),
    live && runtime.avatarWired,
  );

  const capabilities: Record<CapabilityName, Capability> = {
    agent: { status: agent, using: live ? "LiveKit agent" : "browser voice session" },
    stt: { status: agent, using: live ? describeSpeech(env, config.speech, false).hearing : "browser speech" },
    tts: { status: agent, using: live ? describeSpeech(env, config.speech, false).voice : "browser voice" },
    nlu: { status: nlu, using: nlu === "ok" ? "rules, then language model" : "rules" },
    // `status` is about the keyed vendor avatar (it drives the notices); the 3D assistant needs nothing, so it only changes the description.
    avatar: video
      ? { status: "ok", using: "photoreal face from the GPU renderer" }
      : avatar === "ok"
        ? { status: avatar, using: "vendor avatar" }
        : { status: avatar, using: character ? "3D assistant (drawn in the browser)" : "drawn avatar" },
    chat: { status: chat, using: chat === "ok" ? "Gemini talks, the brain answers" : "the brain only" },
  };
  // Who speaks Hindi and Tamil: Sarvam when its key is set (Gemini then stands behind it), otherwise Gemini in open conversation.
  if (live) capabilities.tts.using = describeSpeech(env, config.speech, chat === "ok").voice;

  // Speech in and out follow the agent, so one notice covers all three.
  const notices = (["agent", "nlu", "avatar", "chat"] as const).flatMap((name) => {
    const c = capabilities[name];
    if (c.status === "key_not_set") return [`${NAMES[name]}: key not set. Using ${c.using}.`];
    if (c.status === "unavailable") return [`${NAMES[name]}: keys set but not available. Using ${c.using}.`];
    return [];
  });

  return { tier: live ? 1 : 0, avatarVideo: video, avatarCharacter: character, capabilities, notices };
}
