import { beforeEach, expect, it } from "vitest";
import { BrowserSTT } from "@/modules/stt/browser";

/** Behaves like Chrome's recognizer: stop() ends the session later, asynchronously. */
const made: FakeRecognition[] = [];
class FakeRecognition {
  lang = "";
  interimResults = false;
  continuous = false;
  onresult: unknown = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = false;
  constructor() {
    made.push(this);
  }
  start() {}
  stop() {}
  abort() {
    this.aborted = true;
  }
}

beforeEach(() => {
  made.length = 0;
  (globalThis as unknown as { window: unknown }).window = { webkitSpeechRecognition: FakeRecognition };
});

const opts = { lang: "en" as const, onPartial() {}, onFinal() {} };

it("a late end from an old session does not drop the new one", () => {
  const stt = new BrowserSTT();
  let ended = 0;
  stt.onEnd = () => ended++;
  stt.start(opts);
  stt.start(opts);
  made[0].onend?.();
  expect(ended).toBe(0);
  stt.abort();
  expect(made[1].aborted).toBe(true);
});

it("errors from an old session are ignored", () => {
  const stt = new BrowserSTT();
  const errors: string[] = [];
  stt.onError = (f) => errors.push(f);
  stt.start(opts);
  stt.start(opts);
  made[0].onerror?.({ error: "no-speech" });
  expect(errors).toEqual([]);
  made[1].onerror?.({ error: "network" });
  expect(errors).toEqual(["network"]);
});
