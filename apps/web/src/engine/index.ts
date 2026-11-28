import type { TurnInput, TurnResult } from "@/core/types";

/**
 * PART 1 (Conversation Brain) replaces this stub.
 *
 * Contract: handleTurn(input) -> TurnResult. The real engine loads the session
 * from the session store by input.sessionId, runs the parser, fills slots,
 * advances the XState flow, and returns reply text + a view model + events.
 *
 * This stub returns a canned reply so Part 2 (screens) and Part 3 (platform)
 * can build against a working /api/turn from day one.
 */
export async function handleTurn(input: TurnInput): Promise<TurnResult> {
  const heard = input.text?.trim();
  return {
    sessionId: input.sessionId,
    reply: {
      text: heard
        ? `Stub engine heard: "${heard}". Part 1 will replace this.`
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
