import type { TurnInput, TurnResult } from "@/core/types";

export { createEngine } from "./engine";
export type { Engine, EngineOptions } from "./engine";
export { loadPack } from "./pack";
export type { PackBundle } from "./pack";

/**
 * Placeholder entry point kept until Part 3 wires `/api/turn` to `createEngine(...)` with the real
 * ports (PLAN 9.7 step 5). It returns a canned reply so the platform and the screens can build
 * against a working route in the meantime. The real brain is `createEngine` in ./engine.ts.
 */
export async function handleTurn(input: TurnInput): Promise<TurnResult> {
  const heard = input.text?.trim();
  return {
    sessionId: input.sessionId,
    reply: {
      text: heard
        ? `Stub engine heard: "${heard}". The real brain is createEngine().`
        : "Hello! Tell me where you want to go, or type below.",
      lang: input.lang,
    },
    view: {
      state: heard ? "DISCOVER" : "IDLE",
      cards: [],
      chips: [],
      cart: [],
      total: 0,
    },
    events: heard ? [{ type: "speech.partial", text: heard }] : [],
  };
}
