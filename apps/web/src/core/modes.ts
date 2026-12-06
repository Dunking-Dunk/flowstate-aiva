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

export type KeyState =
  | "set"
  | "missing" // needed for live voice (Tier 1)
  | "optional" // not set; something is lost without it
  | "not_needed"; // not set, and nothing is lost

export interface KeyStatus {
  id: "livekit" | "sarvam" | "gemini" | "deepgram";
  name: string;
  state: KeyState;
  note: string; // names the env variables, never their values
}

/** What the admin and the kiosk say about keys. */
export interface Setup {
  summary: string; // which tier, and why
  line: string; // the keys that are not set, in one line ("" when all are)
  attention: boolean; // worth showing: Tier 0, or a key that something depends on is not set
  keys: KeyStatus[];
}

export interface Modes {
  tier: 0 | 1;
  setup: Setup;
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

/** The agent calls the language model through OpenRouter (services/agent/llm.py) when LLM_ROUTER=openrouter and its key is set. */
const viaOpenRouter = (env: Env) => (env.LLM_ROUTER ?? "").trim().toLowerCase() === "openrouter" && isSet(env, "OPENROUTER_API_KEY");
/** A language model for the live conversation: Gemini directly, or any model through OpenRouter. */
const isGemini = (env: Env) => viaOpenRouter(env) || (hasAll(env, "llm") && ["gemini", "google"].includes((env.LLM_PROVIDER ?? "").trim().toLowerCase()));
const unset = (env: Env, group: keyof typeof KEYS) => KEYS[group].filter((k) => !isSet(env, k)).join(", ");

/** Everything Tier 1 needs: LiveKit, a speech provider and a Gemini key. */
export const hasLiveKeys = (env: Record<string, string | undefined>): boolean =>
  hasAll(env, "livekit") && (hasAll(env, "sarvam") || hasAll(env, "deepgram")) && isGemini(env);

/** Each key by name: set, needed, optional or not needed. */
export function keyReport(env: Env, speech: { hearing: string; voice: string } | undefined): KeyStatus[] {
  const lk = hasAll(env, "livekit");
  const sv = hasAll(env, "sarvam");
  const dg = hasAll(env, "deepgram");
  const gemini = isGemini(env);
  const wantsDeepgram = speech?.hearing === "deepgram" || speech?.voice === "deepgram";
  const key = (id: KeyStatus["id"], name: string, state: KeyState, note: string): KeyStatus => ({ id, name, state, note });
  return [
    lk
      ? key("livekit", "LiveKit", "set", "Carries the live voice session.")
      : key("livekit", "LiveKit", "missing", `Needed for live voice. Not set: ${unset(env, "livekit")}.`),
    sv
      ? key("sarvam", "Sarvam", "set", "Hears and speaks Indian languages.")
      : dg
        ? key("sarvam", "Sarvam", "optional", "Deepgram is used instead: no Hindi or Tamil voice and no Auto language. Add SARVAM_API_KEY for those.")
        : key("sarvam", "Sarvam", "missing", "Needed for live voice. Add SARVAM_API_KEY (or SARVAM_KEY)."),
    gemini
      ? viaOpenRouter(env)
        ? key("gemini", "OpenRouter", "set", "The language model for the live conversation, with fallback models.")
        : key("gemini", "Gemini", "set", "Makes the live conversation natural, and helps understand sentences.")
      : key(
          "gemini",
          "Gemini",
          "missing",
          hasAll(env, "llm")
            ? "Another language model is set. Live voice needs LLM_PROVIDER=gemini, or an OpenRouter key (LLM_ROUTER=openrouter and OPENROUTER_API_KEY)."
            : `Needed for live voice: without it the assistant answers by rules only, and the Chennai Metro guide depends on it. Not set: ${unset(env, "llm")} (provider gemini), or use OpenRouter: LLM_ROUTER=openrouter and OPENROUTER_API_KEY.`,
        ),
    dg
      ? key("deepgram", "Deepgram", "set", sv ? "Backup for Sarvam, or your choice in Speech providers." : "Hears the customer; speaks English only.")
      : !sv
        ? key("deepgram", "Deepgram", "not_needed", "Only an alternative to Sarvam. Add one of the two.")
        : wantsDeepgram
          ? key("deepgram", "Deepgram", "optional", "Speech providers ask for Deepgram, but DEEPGRAM_API_KEY is not set, so Sarvam is used.")
          : key("deepgram", "Deepgram", "not_needed", "Not needed: Sarvam covers speech."),
  ];
}

const KEY_WORDS: Record<Exclude<KeyState, "set">, string> = { missing: "key not set", optional: "not set (optional)", not_needed: "not needed" };

function describeSetup(env: Env, config: AppConfig, agent: CapabilityStatus): Setup {
  const keys = keyReport(env, config.speech);
  const needed = keys.filter((k) => k.state === "missing").map((k) => k.name);
  const list = needed.length > 1 ? `${needed.slice(0, -1).join(", ")} and ${needed.at(-1)} keys` : `the ${needed[0]} key`;
  // Live voice without Gemini runs, but only the rules answer: say so rather than call it done.
  const rulesOnly =
    toggle(config, "agent.gemini") === false
      ? " Open conversation (Gemini) is switched off in Settings, so it answers by rules only."
      : needed.includes("Gemini")
        ? " Without a Gemini key it answers by rules only."
        : "";
  const summary =
    agent === "ok"
      ? `Tier 1: live voice is on.${rulesOnly}`
      : toggle(config, "agent.livekit") === false
        ? "Tier 0: browser voice. Live voice is switched off in Settings."
        : needed.length
          ? `Tier 0: browser voice. Live voice needs ${list}.`
          : "Tier 0: browser voice. The keys are set, but the voice agent is not running (start it with docker compose --profile voice up --build).";
  const line = keys.flatMap((k) => (k.state === "set" ? [] : [`${k.name}: ${KEY_WORDS[k.state]}`])).join(" · ");
  return { summary, line, attention: agent !== "ok" || rulesOnly !== "" || keys.some((k) => k.state === "missing" || k.state === "optional"), keys };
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
  const geminiKey = isGemini(env);
  // The talking face from the agent needs no key, only the live agent and the switch (off until someone turns it on).
  const video = toggle(config, "avatar.video") === true && live;
  const character = toggle(config, "avatar.character") !== false; // on unless someone switches it off: no key, no server, no GPU
  const chat = status(toggle(config, "agent.gemini"), geminiKey, hasAny(env, "llm") || isSet(env, "OPENROUTER_API_KEY"), live && runtime.agentReachable);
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

  return { tier: live ? 1 : 0, setup: describeSetup(env, config, agent), avatarVideo: video, avatarCharacter: character, capabilities, notices };
}
