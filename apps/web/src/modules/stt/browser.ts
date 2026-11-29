import type { LangCode } from "@/core/types";
import type { Availability, STTProvider, SttResult } from "@/core/providers";

/** Chrome's Web Speech recognition. Keyless default (Tier 0). */

// Minimal typings: the DOM lib does not ship SpeechRecognition.
interface RecognitionAlternative { transcript: string; confidence: number }
interface RecognitionResult { isFinal: boolean; 0: RecognitionAlternative }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

/** Which recognition locale each language uses. Hinglish: en-IN keeps Latin script (verify in 0.4b). */
export const STT_LOCALE: Record<LangCode, string> = {
  en: "en-IN",
  hi: "hi-IN",
  hinglish: "en-IN",
  ta: "ta-IN",
  thanglish: "en-IN",
};

function ctor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** How long to wait for the browser to say recognition has started before giving up. */
export const START_TIMEOUT_MS = 4000;

export type SttFailure = "not-allowed" | "unsupported" | "network" | "no-speech" | "other";

export class BrowserSTT implements STTProvider {
  id = "stt.browser";
  private rec: Recognition | null = null;
  /** Called when recognition ends for any reason (final result, silence, error). */
  onEnd: (() => void) | null = null;
  onError: ((f: SttFailure) => void) | null = null;

  async available(): Promise<Availability> {
    return ctor() !== null;
  }

  start(opts: { lang: LangCode; onPartial(text: string): void; onFinal(r: SttResult): void }): void {
    const Ctor = ctor();
    if (!Ctor) {
      this.onError?.("unsupported");
      return;
    }
    this.stop();
    const rec = new Ctor();
    rec.lang = STT_LOCALE[opts.lang];
    rec.interimResults = true;
    rec.continuous = false; // tap to talk: one utterance per tap
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const c = r[0].confidence;
          // Chrome sometimes reports 0 for a good result; treat that as "unknown".
          opts.onFinal({ text: r[0].transcript.trim(), confidence: c > 0 ? c : undefined });
        } else {
          interim += r[0].transcript;
        }
      }
      if (interim) opts.onPartial(interim.trim());
    };
    rec.onerror = (e) => {
      const map: Record<string, SttFailure> = {
        "not-allowed": "not-allowed",
        "service-not-allowed": "not-allowed",
        network: "network",
        "no-speech": "no-speech",
      };
      if (this.rec === rec) this.onError?.(map[e.error] ?? "other");
    };
    rec.onend = () => {
      // An older session can end after a newer one started; it must not touch the new one.
      if (this.rec !== rec) return;
      this.rec = null;
      this.onEnd?.();
    };
    this.rec = rec;
    // If it never starts (the microphone is busy, or the browser refuses), say so: the kiosk must not sit on "Listening"
    // with nothing listening. Chrome can also throw from start().
    const failed = () => {
      if (this.rec !== rec) return;
      this.rec = null;
      try {
        rec.abort();
      } catch {
        // already gone
      }
      this.onError?.("other");
      this.onEnd?.();
    };
    const startTimer = setTimeout(failed, START_TIMEOUT_MS);
    rec.onstart = () => clearTimeout(startTimer);
    const originalEnd = rec.onend;
    rec.onend = () => {
      clearTimeout(startTimer);
      originalEnd?.();
    };
    try {
      rec.start();
    } catch {
      clearTimeout(startTimer);
      failed();
    }
  }

  stop(): void {
    this.rec?.stop();
  }

  /** Stop and throw away anything heard so far (stop() may still deliver a final result). */
  abort(): void {
    if (!this.rec) return;
    this.rec.onresult = null;
    this.rec.abort();
  }
}
