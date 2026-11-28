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

function pickVoice(lang: LangCode): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const want = VOICE_LANG[lang].toLowerCase();
  const base = want.split("-")[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === want) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ??
    (base !== "en" ? null : voices.find((v) => v.lang.toLowerCase().startsWith("en")) ?? null)
  );
}

export class BrowserTTS implements TTSProvider {
  id = "tts.browser";
  /** Speaking on/off, for the avatar mouth and for keeping the mic closed while it talks. */
  onSpeaking: ((on: boolean) => void) | null = null;

  async available(): Promise<Availability> {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  speak(text: string, opts: { lang: LangCode; prosody?: Prosody }): Promise<{ audio?: Blob }> {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
        resolve({});
        return;
      }
      const voice = pickVoice(opts.lang);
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
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    this.onSpeaking?.(false);
  }
}
