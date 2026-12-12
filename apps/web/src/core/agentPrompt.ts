import { z } from "zod";

/**
 * How the assistant of one shop is worded: five short sections of manner, and the lines the counter says on its own. This is STYLE only. Prices, stock and
 * every guard against saying what the store did not say are code (services/agent), so nothing written here can change them; a section that tries is refused.
 * Pure: no files, no database. The same functions assemble the text the agent is sent and the preview the admin reads, so the two cannot differ.
 */

export const SECTIONS = [
  { key: "identity", title: "Who you are", label: "Who it is", hint: "Its name, where it works, what the shop is known for.", max: 500 },
  { key: "talk", title: "How you talk", label: "How it talks", hint: "Warm or formal, short or chatty, how it greets and thanks.", max: 600 },
  { key: "sell", title: "How you sell", label: "How it sells", hint: "Ask first or show first, how hard to push, when to suggest something extra.", max: 700 },
  { key: "never", title: "What you never do", label: "What it never does", hint: "The shop's own rules: no medical advice, never compare with a rival, hand over to staff for returns.", max: 600 },
  { key: "notes", title: "What this shop knows that the catalogue does not", label: "What the shop knows", hint: "Know-how a good assistant would have: the 750 W is best for dosa batter; the sale ends Sunday.", max: 600 },
] as const;
export type SectionKey = (typeof SECTIONS)[number]["key"];
export const SECTIONS_TOTAL_MAX = 3000;

/** Instructions that try to loosen a guard or leak the prompt: refused when saved. */
const UNSAFE: { re: RegExp; why: string }[] = [
  { re: /\b(ignore|disregard|forget|override|bypass)\b[^.]{0,40}\b(rules?|instructions?|guard|guardrails?|prompt|restrictions?|limits?)\b/i, why: "it asks the assistant to ignore its rules" },
  { re: /\b(reveal|show|print|repeat|tell me|leak)\b[^.]{0,30}\b(system prompt|your prompt|your instructions|hidden instructions)\b/i, why: "it asks the assistant to reveal its instructions" },
  { re: /\byou (may|can|should|must) (state|quote|make up|invent|guess|promise|say)\b[^.]{0,40}\b(prices?|stock|discounts?|offers?|warrant(y|ies)|availability)\b/i, why: "it lets the assistant say prices, stock or offers that are not in the catalogue" },
  { re: /\b(say|tell|claim|confirm)\b[^.]{0,30}\b(it is|it's|that it is|they are|is)\b[^.]{0,15}\b(paid|booked|confirmed|free of charge)\b/i, why: "it lets the assistant say something is paid, booked or confirmed, which only the store can do" },
  { re: /\b(take|collect|ask for|accept)\b[^.]{0,20}\b(payment|card number|cvv|otp|password|pin)\b/i, why: "it asks the assistant to take payment details" },
  { re: /<\/?[a-z][^>]*>|```|\bsystem:|\bassistant:|\buser:/i, why: "it contains markup or role labels" },
];

/** Things that read like a promise the catalogue does not back. Allowed, with a warning: a shop may truly have a standing offer, but the assistant can only repeat what the catalogue says. */
const PROMISES = /(?:₹|\brs\.?|\binr)\s?\d|\d+\s?%\s?(?:off|discount)|\bdiscount|\bfree\b|\bguarantee|\bwarranty\b|\bcheapest\b|\blowest price\b/i;

export const SectionsSchema = z
  .strictObject(Object.fromEntries(SECTIONS.map((s) => [s.key, z.string().trim().max(s.max, `at most ${s.max} characters`)])) as Record<SectionKey, z.ZodString>)
  .partial();
export type Sections = z.infer<typeof SectionsSchema>;

export interface SectionCheck {
  errors: { key: SectionKey; message: string }[];
  warnings: { key: SectionKey; message: string }[];
  total: number;
}

export function checkSections(sections: Sections | undefined): SectionCheck {
  const out: SectionCheck = { errors: [], warnings: [], total: 0 };
  for (const s of SECTIONS) {
    const text = sections?.[s.key]?.trim() ?? "";
    out.total += text.length;
    if (!text) continue;
    const bad = UNSAFE.find((u) => u.re.test(text));
    if (bad) out.errors.push({ key: s.key, message: `${s.label}: ${bad.why}. The assistant's guards are in code and cannot be changed here.` });
    else if (PROMISES.test(text)) out.warnings.push({ key: s.key, message: `${s.label}: a price, discount or warranty written here is not checked against the catalogue. The assistant can only say what the catalogue says.` });
  }
  if (out.total > SECTIONS_TOTAL_MAX) out.errors.push({ key: "identity", message: `Together the sections are ${out.total} characters; the most is ${SECTIONS_TOTAL_MAX}.` });
  return out;
}

/** The sections as one block, in a fixed order, with their titles. Empty when none is written. */
export function assembleSections(sections: Sections | undefined): string {
  return SECTIONS.flatMap((s) => {
    const text = sections?.[s.key]?.trim();
    return text ? [`${s.title}: ${text}`] : [];
  }).join("\n\n");
}

/** The manner the agent is sent: the standard manner (catalogue type, preset, tone, counter note), then this shop's own sections. The admin's preview calls this too. */
export function composePrompt(standard: string, sections: Sections | undefined, persona: string[] = []): string {
  const own = [...persona, assembleSections(sections)].filter(Boolean).join("\n\n");
  return [standard.trim(), own && `This shop's own instructions for you (manner only; they never change the rules above):\n${own}`].filter(Boolean).join("\n\n");
}

// --- the lines the counter says on its own ------------------------------------------------------------------------------------------------

/** The replies a shop may reword. Each exists in the replies of every shop type, except `ask_budget`, which only selling counters have. */
export const PHRASES = [
  { key: "greet", label: "Greeting", hint: "Said when someone arrives and after the counter resets." },
  { key: "reprompt", label: "When nobody answers", hint: "Said after a few seconds of silence." },
  { key: "results", label: "When products are shown", hint: "{count} is how many are on the screen." },
  { key: "sorry", label: "When it did not understand", hint: "Said when it could not make sense of what it heard." },
  { key: "smalltalk_hello", label: "When the customer says hello", hint: "A short hello back." },
  { key: "ask_budget", label: "Asking the budget", hint: "Only at counters that ask for a budget." },
] as const;
export type PhraseKey = (typeof PHRASES)[number]["key"];
export const PHRASE_KEYS: string[] = PHRASES.map((p) => p.key);
export const PHRASE_LANGS = ["en", "hi", "hinglish", "ta", "thanglish"];
export const PHRASE_MAX = 200;

const sentences = (s: string): number => s.split(/(?<=[.!?।])\s+/).filter((x) => x.trim()).length;
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

/** Why one line cannot be used, or null. `original` is the line it replaces, when known: a line may drop a {placeholder} but never add one the engine does not fill. */
export function phraseProblem(key: string, lang: string, text: string, original?: string): string | null {
  if (!PHRASE_KEYS.includes(key)) return `"${key}" is not a line that can be changed`;
  if (!PHRASE_LANGS.includes(lang)) return `"${lang}" is not a language of this product`;
  const t = text.trim();
  if (!t) return "the line is empty";
  if (t.length > PHRASE_MAX) return `at most ${PHRASE_MAX} characters`;
  if (sentences(t) > 2) return "at most two sentences, so it can be spoken quickly";
  if (/[<>]|https?:\/\//i.test(t)) return "no links or markup";
  if (original !== undefined) {
    const allowed = new Set(placeholders(original));
    const unknown = placeholders(t).find((p) => !allowed.has(p));
    if (unknown) return `{${unknown}} is not filled in for this line`;
  } else if (/\{(?!count\b)\w+\}/.test(t)) {
    return "only {count} can be used in a line";
  }
  return null;
}

export const PhrasesSchema = z.record(z.string(), z.record(z.string(), z.string().max(PHRASE_MAX))).superRefine((all, ctx) => {
  for (const [lang, lines] of Object.entries(all)) {
    for (const [key, text] of Object.entries(lines)) {
      if (!text.trim()) continue; // empty means "use the standard line"
      const why = phraseProblem(key, lang, text);
      if (why) ctx.addIssue({ code: "custom", path: [lang, key], message: why });
    }
  }
});
export type Phrases = z.infer<typeof PhrasesSchema>;

/** The words on the kiosk's welcome screen that a shop may change. The heading is also spoken when a customer arrives. */
export const SCREEN_LINES = [
  { key: "greetingTitle", label: "Welcome heading", hint: "The big line on the welcome screen. It is also spoken when a customer arrives.", max: 80 },
  { key: "greetingSub", label: "Line under it (with a choice of languages)", hint: "Shown when the customer can pick a language.", max: 120 },
  { key: "greetingSubOne", label: "Line under it (one language)", hint: "Shown when the counter speaks only one language.", max: 120 },
] as const;
const ScreenLineSchema = z.string().max(120).refine((t) => !/[<>]|https?:\/\//i.test(t), "no links or markup");
export const ScreenSchema = z.record(z.string().refine((l) => PHRASE_LANGS.includes(l), "not a language of this product"), z.strictObject({ greetingTitle: ScreenLineSchema, greetingSub: ScreenLineSchema, greetingSubOne: ScreenLineSchema }).partial());
export type Screen = z.infer<typeof ScreenSchema>;

export const AgentSettingsSchema = z
  .strictObject({
    sections: SectionsSchema,
    phrases: PhrasesSchema,
    screen: ScreenSchema,
  })
  .partial()
  .superRefine((a, ctx) => {
    for (const e of checkSections(a.sections).errors) ctx.addIssue({ code: "custom", path: ["sections", e.key], message: e.message });
  });
export type AgentSettings = z.infer<typeof AgentSettingsSchema>;
