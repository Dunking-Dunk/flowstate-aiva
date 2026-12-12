import { z } from "zod";

/**
 * Who the assistant is for one shop: its name, how warm or formal it sounds, how fast it speaks and which voice. The voices are a short list the platform
 * checked by ear: a shop picks from it, never types a voice id (a wrong id would silence the counter). Pure: no files, no network.
 *
 * "" always means "the standard one", because a stored value cannot be removed by leaving it out (settings are merged).
 */

export interface VoiceChoice {
  id: string;
  label: string;
}

/** Sarvam bulbul:v3 speakers (they speak every language). The standard voice of each language is chosen in services/agent/voice.py; picking one here replaces it for the whole shop. */
export const SARVAM_VOICES: VoiceChoice[] = [
  { id: "ritu", label: "Ritu (woman, warm)" },
  { id: "priya", label: "Priya (woman)" },
  { id: "shubh", label: "Shubh (man)" },
  { id: "aditya", label: "Aditya (man)" },
  { id: "rahul", label: "Rahul (man)" },
];
/** Deepgram Aura 2, English only. */
export const DEEPGRAM_VOICES: VoiceChoice[] = [
  { id: "aura-2-thalia-en", label: "Thalia (woman)" },
  { id: "aura-2-andromeda-en", label: "Andromeda (woman)" },
  { id: "aura-2-helena-en", label: "Helena (woman)" },
  { id: "aura-2-apollo-en", label: "Apollo (man)" },
  { id: "aura-2-arcas-en", label: "Arcas (man)" },
];
/** Gemini voices, the backup for Hindi and Tamil. */
export const GEMINI_VOICES: VoiceChoice[] = [
  { id: "Kore", label: "Kore (woman)" },
  { id: "Aoede", label: "Aoede (woman)" },
  { id: "Leda", label: "Leda (woman)" },
  { id: "Charon", label: "Charon (man)" },
  { id: "Puck", label: "Puck (man)" },
  { id: "Orus", label: "Orus (man)" },
  { id: "Fenrir", label: "Fenrir (man)" },
];

export const PACES = { slow: 0.85, normal: 1, brisk: 1.15 } as const;
export const WARMTHS = ["friendly", "formal"] as const;
export const FACES = ["character", "photoreal", "drawn"] as const;
export type Face = (typeof FACES)[number];

const oneOf = (list: VoiceChoice[]) => z.union([z.literal(""), z.enum(list.map((v) => v.id) as [string, ...string[]])]);

export const PersonaSchema = z
  .strictObject({
    /** What the assistant calls itself. Letters, spaces and . ' - only, so it can sit in a prompt and a sentence safely. */
    name: z.union([z.literal(""), z.string().trim().min(2).max(30).regex(/^[\p{L}][\p{L}\p{M} .'-]*$/u, "a name has letters, spaces and . ' - only")]),
    warmth: z.union([z.literal(""), z.enum(WARMTHS)]),
    pace: z.union([z.literal(""), z.enum(["slow", "normal", "brisk"])]),
    voice: z.strictObject({ sarvam: oneOf(SARVAM_VOICES), deepgram: oneOf(DEEPGRAM_VOICES), gemini: oneOf(GEMINI_VOICES) }).partial(),
  })
  .partial();
export type Persona = z.infer<typeof PersonaSchema>;

/** The sentences added to the prompt for this persona. Wording only. */
export function personaLines(persona: Persona | undefined): string[] {
  const out: string[] = [];
  if (persona?.name) out.push(`Your name is ${persona.name}. Use it if the customer asks who you are; do not repeat it in every sentence.`);
  if (persona?.warmth === "formal") out.push("Be formal and polite: full sentences, no slang, no jokes.");
  if (persona?.warmth === "friendly") out.push("Be friendly and relaxed, like a helpful neighbour, but never pushy.");
  return out;
}

/** What the voice agent is sent: only the voice choices and the pace as a number. Empty when nothing was chosen. */
export interface AgentVoice {
  sarvam?: string;
  deepgram?: string;
  gemini?: string;
  pace?: number;
}
export function agentVoice(persona: Persona | undefined): AgentVoice {
  const out: AgentVoice = {};
  if (persona?.voice?.sarvam) out.sarvam = persona.voice.sarvam;
  if (persona?.voice?.deepgram) out.deepgram = persona.voice.deepgram;
  if (persona?.voice?.gemini) out.gemini = persona.voice.gemini;
  if (persona?.pace) out.pace = PACES[persona.pace];
  return out;
}
