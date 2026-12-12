import { languageName } from "@/components/kiosk/i18n";
import type { KioskRow, ShopRow } from "@/modules/postgres/data.mjs";
import { SECTIONS } from "./agentPrompt";
import type { AppConfig } from "./config";
import { capturing, effectiveSave } from "./dataPolicy";
import { effectiveRole, readManifest } from "./packManifest";
import { presetOf, paymentFor } from "./presets";
import { composeConfig, verticalDefaults } from "./shops";
import { builtInWords } from "./toolNames";

/**
 * Every setting one counter runs on, in plain words, and where each came from (docs/AGENT-CONFIG-PLAN.md 5.2). Read-only. The same rows go to the voice
 * assistant's log at the start of a room, so they never carry a phone number, a mailbox or a key.
 */
export type From = "This counter" | "Shop" | "Selling style" | "Counter type" | "Standard";
export interface LiveRow {
  group: "Counter" | "How it talks" | "Persona" | "Tools" | "Data" | "Timings";
  label: string;
  value: string;
  from: From;
}

type Obj = Record<string, unknown>;
const has = (at: unknown, path: string): boolean => {
  for (const key of path.split(".")) {
    if (!at || typeof at !== "object" || !(key in (at as Obj))) return false;
    at = (at as Obj)[key];
  }
  return at !== "" && at !== undefined; // "" means "the standard one"
};

const yes = (v: unknown) => (v ? "Yes" : "No");
const short = (text: string | undefined, empty = "None") => (!text ? empty : text.length > 90 ? `${text.slice(0, 87)}...` : text);

export function liveRows(platform: AppConfig, shop: ShopRow, kiosk: KioskRow): LiveRow[] {
  const config = composeConfig(platform, shop, kiosk);
  const pack = kiosk.pack;
  const role = effectiveRole(pack, config);
  const preset = presetOf(config, pack);
  const defaults = verticalDefaults(pack);
  const from = (...paths: string[]): From => {
    if (paths.some((p) => has(kiosk.settings, p))) return "This counter";
    if (paths.some((p) => has(shop.settings, p))) return "Shop";
    if (preset && paths.some((p) => has(preset, p))) return "Selling style";
    if (paths.some((p) => has(defaults, p))) return "Counter type";
    return "Standard";
  };
  const rows: LiveRow[] = [];
  const row = (group: LiveRow["group"], label: string, value: string, ...paths: string[]) => rows.push({ group, label, value, from: from(...paths) });

  row("Counter", "Languages", config.languages.map((l) => languageName(l as never)).join(", "), "languages");
  row("Counter", "Listens without a tap", yes(config.handsFree), "handsFree");
  row("Counter", "Camera greets people", yes(config.camera), "camera");
  row("Counter", "Way of selling", preset?.name ?? "Standard", "preset");
  row("Counter", "Payment", paymentFor(config, pack) === "counter" ? "At the counter" : "On the screen", "payment");
  row("Counter", "Note about this counter", short(config.note), "note");

  row("How it talks", "Manner of this type", config.roles?.[pack]?.prompt ? short(config.roles[pack]!.prompt) : `${readManifest(pack).name}'s own`, `roles.${pack}.prompt`);
  for (const s of SECTIONS) row("How it talks", s.label, short(config.agent?.sections?.[s.key]), `agent.sections.${s.key}`);
  const count = (lines: Record<string, Obj> | undefined) => Object.values(lines ?? {}).flatMap((l) => Object.values(l)).filter(Boolean).length;
  // None reworded is the standard, even when a save left empty boxes behind.
  for (const [label, lines, path] of [["Counter lines reworded", config.agent?.phrases, "agent.phrases"], ["Welcome screen words changed", config.agent?.screen, "agent.screen"]] as const) {
    const n = count(lines as never);
    rows.push({ group: "How it talks", label, value: String(n), from: n ? from(path) : "Standard" });
  }

  row("Persona", "Name", config.persona?.name || "AIVA", "persona.name");
  row("Persona", "Manner", config.persona?.warmth === "formal" ? "Formal" : config.persona?.warmth === "friendly" ? "Friendly" : "Neither friendly nor formal", "persona.warmth");
  row("Persona", "Speaking pace", config.persona?.pace || "Standard", "persona.pace");
  for (const [key, label] of [["sarvam", "Voice (Sarvam)"], ["deepgram", "Voice (Deepgram)"], ["gemini", "Voice (Gemini)"]] as const)
    row("Persona", label, config.persona?.voice?.[key] || "Standard", `persona.voice.${key}`);
  const face = config.modules["avatar.video"]?.enabled === true ? "Photoreal video" : config.modules["avatar.character"]?.enabled === false ? "Simple drawn face" : "3D character";
  row("Persona", "Face", face, "modules.avatar.video", "modules.avatar.character");
  row("Persona", "Accent colour", config.brand?.accent || "Standard blue", "brand.accent");
  row("Persona", "Logo", config.brand?.logo ? "The shop's" : "AIVA", "brand.logo");

  row("Tools", "Built in", builtInWords(role.tools) || "None");
  row("Tools", "Web look-up", yes(role.web.enabled), "tools.off", `roles.${pack}.web`);
  row("Tools", "The shop's own tools", role.customTools.map((t) => t.name).join(", ") || "None", "tools.custom", "tools.list");

  const data = config.data;
  const save = effectiveSave(config.saveConversations, data);
  row("Data", "What is kept", save === "off" ? "Nothing" : save === "summary" ? "What happened, without the words" : "Everything said", "data.save", "saveConversations");
  row("Data", "Deleted after", data?.retentionDays ? `${data.retentionDays} days` : "Only by hand", "data.retentionDays");
  row("Data", "What the customer is told", short(data?.consentText, "Nothing"), "data.consentText");
  const asked = capturing(data);
  row("Data", "Asks the customer for", asked ? [asked.name !== "off" && `name (${asked.name})`, asked.phone !== "off" && `number (${asked.phone})`].filter(Boolean).join(", ") : "Nothing", "data.capture");
  const hook = data?.webhook;
  const to = hook?.enabled ? [hook.url && "web address", hook.whatsapp && "WhatsApp", hook.email && "email"].filter(Boolean).join(", ") : "";
  row("Data", "Orders are sent to", to ? `${to}, ${hook?.sendOn === "paid" ? "once paid" : "when placed"}` : "Nowhere", "data.webhook");

  row("Timings", "Asks again after", `${config.thresholds.repromptMs / 1000} s`, "thresholds.repromptMs");
  row("Timings", "Starts over after", `${config.thresholds.resetMs / 1000} s`, "thresholds.resetMs");
  row("Timings", "Questions before showing", String(config.thresholds.maxQuestions), "thresholds.maxQuestions");
  return rows;
}
