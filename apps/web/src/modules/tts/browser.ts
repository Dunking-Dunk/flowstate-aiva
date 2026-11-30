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

/**
 * The assistant on screen is a woman, so her voice should be too. The browser does not say whether a voice is male or female,
 * so this goes by the names the common voices have (Windows, Chrome, Edge, macOS). A voice with neither kind of name
 * (Android names voices by locale) ranks between the two.
 */
const FEMALE = /female|google us english|google हिन्दी|\b(heera|neerja|zira|kalpana|swara|veena|lekha|vani|pallavi|samantha|karen|moira|tessa|hazel|susan|catherine|aria|jenny|sonia|natasha|ananya)\b/i;
const MALE = /\b(male|ravi|prabhat|david|mark|hemant|madhur|valluvar|rishi|daniel|george|james|guy|ryan)\b/i;

/** The voice for a language: a woman's first, even in another accent of that language; a man's only when there is nothing else. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: LangCode): SpeechSynthesisVoice | null {
  const want = VOICE_LANG[lang].toLowerCase();
  const code = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
  const byLang = (l: string) => voices.filter((v) => code(v) === l);
  const byBase = (b: string) => voices.filter((v) => code(v).startsWith(b));
  // Best language match first.
  const candidates = [
    ...byLang(want),
    ...byBase(want.split("-")[0]),
    ...(ENGLISH_FALLBACK[lang] ? [...byLang("en-in"), ...byBase("en")] : []),
  ];
  return (
    candidates.find((v) => FEMALE.test(v.name)) ??
    candidates.find((v) => !MALE.test(v.name)) ??
    candidates[0] ??
    null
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

/** The longest a reply of this length should take to say, with room to spare. */
export const speakingLimitMs = (text: string): number => 4000 + text.length * 120;

export class BrowserTTS implements TTSProvider {
  id = "tts.browser";
  /** Speaking on/off, for the avatar mouth and for keeping the mic closed while it talks. */
  onSpeaking: ((on: boolean) => void) | null = null;
  /** Bumped by stop(), so a reply still waiting for voices is dropped if the customer interrupts. */
  private generation = 0;
  /**
   * The utterance being spoken, kept so the browser cannot throw it away. Chrome has a long-standing bug: an
   * utterance nothing refers to can be garbage collected while it is speaking, and then its "end" event NEVER
   * fires. The kiosk would believe the assistant was still talking for ever, never listen again, and never time out.
   */
  private current: SpeechSynthesisUtterance | null = null;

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
      let finished = false;
      let watchdog: number | undefined;
      const done = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(watchdog);
        if (this.current === u) this.current = null;
        this.onSpeaking?.(false);
        resolve({});
      };
      u.onstart = () => this.onSpeaking?.(true);
      u.onend = done;
      u.onerror = done;
      this.current = u;
      // Even with the reference kept, a browser can lose the "end" event. A reply takes about 90 ms a character to say;
      // well past that, treat it as finished so the kiosk carries on.
      watchdog = window.setTimeout(() => {
        window.speechSynthesis.cancel();
        done();
      }, speakingLimitMs(text));
      window.speechSynthesis.speak(u);
    });
  }

  stop(): void {
    this.generation++;
    this.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    this.onSpeaking?.(false);
  }
}
