import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Stuck after a while": Chrome can lose a speech utterance's end event (and the page can then believe the assistant is
 * speaking for ever), and a recogniser that never starts leaves the screen on "Listening". These fakes stand in for the browser.
 */
class FakeUtterance {
  voice: unknown;
  lang = "";
  rate = 1;
  pitch = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

let spoken: FakeUtterance[] = [];
let cancels = 0;

function installBrowser() {
  spoken = [];
  cancels = 0;
  const synth = {
    getVoices: () => [{ lang: "en-IN", name: "Heera" }],
    addEventListener: () => {},
    removeEventListener: () => {},
    speak: (u: FakeUtterance) => spoken.push(u),
    cancel: () => void cancels++,
  };
  const win = { speechSynthesis: synth, setTimeout, clearTimeout };
  Object.assign(globalThis, { window: win, SpeechSynthesisUtterance: FakeUtterance });
}

beforeEach(() => {
  vi.useFakeTimers();
  installBrowser();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
});

describe("the browser voice", () => {
  it("normally: on while speaking, off when it ends", async () => {
    const { BrowserTTS } = await import("@/modules/tts/browser");
    const tts = new BrowserTTS();
    const states: boolean[] = [];
    tts.onSpeaking = (on) => states.push(on);
    const done = tts.speak("Which station are you going to?", { lang: "en" });
    await vi.advanceTimersByTimeAsync(0);
    spoken[0].onstart?.();
    spoken[0].onend?.();
    await done;
    expect(states).toEqual([true, false]);
  });

  it("when the browser loses the end event, it still finishes (so the kiosk does not hang for ever)", async () => {
    const { BrowserTTS, speakingLimitMs } = await import("@/modules/tts/browser");
    const tts = new BrowserTTS();
    const states: boolean[] = [];
    tts.onSpeaking = (on) => states.push(on);
    const text = "Which station are you going to?";
    let resolved = false;
    const p = tts.speak(text, { lang: "en" }).then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(0);
    spoken[0].onstart?.(); // it started, and then Chrome never says it ended
    expect(states).toEqual([true]);
    await vi.advanceTimersByTimeAsync(speakingLimitMs(text) - 1);
    expect(resolved).toBe(false); // not before a reply could plausibly finish
    await vi.advanceTimersByTimeAsync(2);
    await p;
    expect(resolved).toBe(true);
    expect(states).toEqual([true, false]);
    expect(cancels).toBeGreaterThan(0); // it also tells the browser to stop
  });

  it("keeps the utterance referenced while it speaks, so Chrome cannot discard it", async () => {
    const { BrowserTTS } = await import("@/modules/tts/browser");
    const tts = new BrowserTTS();
    void tts.speak("Hello there", { lang: "en" });
    await vi.advanceTimersByTimeAsync(0);
    expect((tts as unknown as { current: unknown }).current).toBe(spoken[0]);
    spoken[0].onend?.();
    expect((tts as unknown as { current: unknown }).current).toBeNull(); // released when done
  });

  it("an end event arriving after the watchdog does not report twice", async () => {
    const { BrowserTTS, speakingLimitMs } = await import("@/modules/tts/browser");
    const tts = new BrowserTTS();
    const states: boolean[] = [];
    tts.onSpeaking = (on) => states.push(on);
    const p = tts.speak("Hi", { lang: "en" });
    await vi.advanceTimersByTimeAsync(0);
    spoken[0].onstart?.();
    await vi.advanceTimersByTimeAsync(speakingLimitMs("Hi") + 1);
    spoken[0].onend?.(); // late
    await p;
    expect(states).toEqual([true, false]);
  });

  it("stop() clears it and releases the utterance", async () => {
    const { BrowserTTS } = await import("@/modules/tts/browser");
    const tts = new BrowserTTS();
    const states: boolean[] = [];
    tts.onSpeaking = (on) => states.push(on);
    void tts.speak("Hello there", { lang: "en" });
    await vi.advanceTimersByTimeAsync(0);
    spoken[0].onstart?.();
    tts.stop();
    expect(states.at(-1)).toBe(false);
    expect((tts as unknown as { current: unknown }).current).toBeNull();
  });
});

describe("the browser's speech recognition", () => {
  class FakeRecognition {
    static started = 0;
    static throwOnStart = false;
    static neverStart = false;
    lang = "";
    interimResults = false;
    continuous = false;
    onresult: unknown = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    start() {
      FakeRecognition.started++;
      if (FakeRecognition.throwOnStart) throw new Error("InvalidStateError");
      if (!FakeRecognition.neverStart) queueMicrotask(() => this.onstart?.());
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onend?.();
    }
  }

  beforeEach(() => {
    FakeRecognition.started = 0;
    FakeRecognition.throwOnStart = false;
    FakeRecognition.neverStart = false;
    ((globalThis as unknown) as { window: Record<string, unknown> }).window.webkitSpeechRecognition = FakeRecognition;
  });

  const make = async () => {
    const { BrowserSTT } = await import("@/modules/stt/browser");
    const stt = new BrowserSTT();
    const log: string[] = [];
    stt.onError = (f) => log.push(`error:${f}`);
    stt.onEnd = () => log.push("end");
    return { stt, log };
  };

  it("a normal start reports nothing wrong", async () => {
    const { stt, log } = await make();
    stt.start({ lang: "en", onPartial: () => {}, onFinal: () => {} });
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toEqual([]);
  });

  it("start() throwing is reported at once, so the screen does not say Listening", async () => {
    FakeRecognition.throwOnStart = true;
    const { stt, log } = await make();
    stt.start({ lang: "en", onPartial: () => {}, onFinal: () => {} });
    expect(log).toEqual(["error:other", "end"]);
  });

  it("a recogniser that never starts is given up on after a few seconds", async () => {
    FakeRecognition.neverStart = true;
    const { stt, log } = await make();
    const { START_TIMEOUT_MS } = await import("@/modules/stt/browser");
    stt.start({ lang: "en", onPartial: () => {}, onFinal: () => {} });
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - 10);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(log).toEqual(["error:other", "end"]);
  });
});
