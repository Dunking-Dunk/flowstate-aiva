import { languageName } from "@/components/kiosk/i18n";
import { PHRASES, SCREEN_LINES, SECTIONS } from "./agentPrompt";

/**
 * What changed between two sets of a shop's or counter's settings, in words, for the version list and the draft bar (docs/AGENT-CONFIG-PLAN.md 5.4).
 * Never prints a shop's phone number, mailbox or address. Pure.
 */
type Settings = Record<string, unknown>;

const PLAIN: Record<string, string> = {
  languages: "Languages", handsFree: "Hands-free", camera: "Camera", saveConversations: "Saving conversations", preset: "How it sells", payment: "How customers pay",
  tone: "Tone", note: "Note about the counter", alsoSells: "Second service", kioskStation: "Where the counter stands", turnMode: "How turns are taken",
  "brand.accent": "Accent colour", "brand.logo": "Logo",
  "persona.name": "Assistant's name", "persona.warmth": "Manner", "persona.pace": "Speaking pace", "persona.voice.sarvam": "Voice (Sarvam)", "persona.voice.deepgram": "Voice (Deepgram)", "persona.voice.gemini": "Voice (Gemini)",
  "data.save": "What is kept", "data.retentionDays": "When conversations are deleted", "data.consentText": "What the customer is told",
  "data.capture.name": "Asking for the name", "data.capture.phone": "Asking for the mobile number",
  "data.webhook.enabled": "Sending orders", "data.webhook.url": "Orders: web address", "data.webhook.whatsapp": "Orders: the shop's WhatsApp", "data.webhook.email": "Orders: the shop's email",
  "tools.custom": "The shop's own tools switch", "tools.off": "Web look-up switch",
};
/** Values short and harmless enough to show after the label. */
const SHOW_VALUE = new Set(["persona.name", "persona.warmth", "persona.pace", "data.save", "data.retentionDays", "data.capture.name", "data.capture.phone", "data.webhook.enabled", "tools.custom", "payment", "preset", "brand.accent"]);

function flat(value: unknown, path: string, out: Map<string, unknown>): Map<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) for (const [k, v] of Object.entries(value)) flat(v, path ? `${path}.${k}` : k, out);
  else out.set(path, value);
  return out;
}

function words(path: string): string {
  if (PLAIN[path]) return PLAIN[path];
  const [top, second, third, fourth] = path.split(".");
  if (top === "agent" && second === "sections") return `Instructions "${SECTIONS.find((s) => s.key === third)?.label ?? third}"`;
  if (top === "agent" && second === "phrases") return `Counter line "${PHRASES.find((p) => p.key === fourth)?.label ?? fourth}" (${languageName(third as never)})`;
  if (top === "agent" && second === "screen") return `Welcome screen "${SCREEN_LINES.find((l) => l.key === fourth)?.label ?? fourth}" (${languageName(third as never)})`;
  if (top === "data") return "Orders: how they are sent";
  if (top === "modules") return second?.startsWith("avatar") ? "Face" : "Modules";
  if (top === "roles") return `Manner for ${second}`;
  if (top === "thresholds") return "Timings";
  if (top === "selling" || top === "stages" || top === "notes") return "How it sells";
  if (top === "speech") return "Speech";
  return path;
}

export function describeChanges(before: Settings, after: Settings): string[] {
  const was = flat(before, "", new Map());
  const now = flat(after, "", new Map());
  const out = new Set<string>();
  // The shop's tools are a list: compared by name, so the change says which tool.
  const tools = (s: Settings) => new Map((((s.tools as Settings | undefined)?.list as { name: string }[] | undefined) ?? []).map((t) => [t.name, JSON.stringify(t)]));
  const [oldTools, newTools] = [tools(before), tools(after)];
  for (const [name, t] of newTools) if (oldTools.get(name) !== t) out.add(`Tool ${oldTools.has(name) ? "changed" : "added"}: ${name}`);
  for (const name of oldTools.keys()) if (!newTools.has(name)) out.add(`Tool removed: ${name}`);

  for (const path of new Set([...was.keys(), ...now.keys()])) {
    if (path === "tools.list") continue;
    const [a, b] = [was.get(path), now.get(path)];
    // For wording, "not there" and "" both mean the standard one, so a box that was saved empty is not a change.
    const blank = (v: unknown) => (v === "" || (Array.isArray(v) && v.length === 0) ? undefined : v);
    const same = path.startsWith("agent.") || path.startsWith("brand.") || path.startsWith("tools.") ? JSON.stringify(blank(a)) === JSON.stringify(blank(b)) : JSON.stringify(a) === JSON.stringify(b);
    if (same) continue;
    const shown = SHOW_VALUE.has(path) ? `: ${b === undefined || b === "" ? "standard" : b === true ? "on" : b === false ? "off" : String(b)}` : "";
    out.add(words(path) + shown);
  }
  return [...out];
}
