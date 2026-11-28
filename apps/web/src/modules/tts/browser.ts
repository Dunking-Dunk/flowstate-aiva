import type { LangCode } from "@/core/types";
import type { Availability, Prosody, TTSProvider } from "@/core/providers";

/** Browser speechSynthesis. Keyless default (Tier 0). Subtitles carry the reply if no voice fits. */

const VOICE_LANG: Record<LangCode, string> = {
  en: "en-IN",
  hi: "hi-IN",
  hinglish: "hi-IN", // a Hindi voice reads Latin-script Hinglish more naturally than an English one
  ta: "ta-IN",
  thanglish: "en-IN",
};

/** Latin-script languages an English voice can still read if the preferred voice is missing. */
const ENGLISH_FALLBACK: Partial<Record<LangCode, true>> = { en: true, hinglish: true, thanglish: true };

function pickVoice(voices: SpeechSynthesisVoice[], lang: LangCode): SpeechSynthesisVoice | null {
  const want = VOICE_LANG[lang].toLowerCase();
  const base = want.split("-")[0];
  const byLang = (l: string) => voices.find((v) => v.lang.toLowerCase() === l);
  const byBase = (b: string) => voices.find((v) => v.lang.toLowerCase().startsWith(b));
  return (
    byLang(want) ??
    byBase(base) ??
    (ENGLISH_FALLBACK[lang] ? (byLang("en-in") ?? byBase("en") ?? null) : null)
  );
}

/**
 * Chrome returns an empty voice list until `voiceschanged` fires, so the first reply could
 * find no voice. Wait for the list, but never longer than `timeoutMs`.
 */
function loadVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis;
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      synth.removeEventListener("voiceschanged", done);
      window.clearTimeout(timer);
      resolve(synth.getVoices());
    };
    const timer = window.setTimeout(done, timeoutMs);
    synth.addEventListener("voiceschanged", done);
  });
}

export class BrowserTTS implements TTSProvider {
  id = "tts.browser";
  /** Speaking on/off, for the avatar mouth and for keeping the mic closed while it talks. */
  onSpeaking: ((on: boolean) => void) | null = null;
  /** Bumped by stop(), so a reply still waiting for voices is dropped if the customer interrupts. */
  private generation = 0;

  async available(): Promise<Availability> {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  async speak(text: string, opts: { lang: LangCode; prosody?: Prosody }): Promise<{ audio?: Blob }> {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) return {};
    const gen = this.generation;
    const voices = await loadVoices();
    if (gen !== this.generation) return {};
    return new Promise((resolve) => {
      const voice = pickVoice(voices, opts.lang);
      if (!voice) {
        resolve({}); // no matching voice installed: subtitles only
        return;
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = opts.prosody?.rate ?? 1;
      u.pitch = opts.prosody?.pitch ?? 1;
      const done = () => {
        this.onSpeaking?.(false);
        resolve({});
      };
      u.onstart = () => this.onSpeaking?.(true);
      u.onend = done;
      u.onerror = done;
      window.speechSynthesis.speak(u);
    });
  }

  stop(): void {
    this.generation++;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    this.onSpeaking?.(false);
  }
}
