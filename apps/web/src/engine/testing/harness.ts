import type { LangCode, TurnInput, TurnResult } from "@/core/types";

/**
 * Typed-sentence test harness (PLAN task 1.0): drive the brain one turn at a time, with no UI.
 * Pass any function with the engine's shape, so it works with the stub today and the real
 * engine later:
 *
 *   const h = createHarness(engine.handleTurn, { lang: "hinglish" });
 *   await h.say("55 inch ka TV chahiye, budget pachas hazaar");
 *   h.last.view.state;       // "BROWSE"
 *   console.log(h.transcript());
 */
export type HandleTurn = (input: TurnInput) => Promise<TurnResult>;

export function createHarness(handle: HandleTurn, opts: { lang?: LangCode; sessionId?: string } = {}) {
  const sessionId = opts.sessionId ?? `h_${Math.random().toString(36).slice(2, 8)}`;
  let lang: LangCode = opts.lang ?? "hinglish";
  const log: TurnResult[] = [];

  const run = async (input: Omit<TurnInput, "sessionId" | "lang">): Promise<TurnResult> => {
    const result = await handle({ sessionId, lang, ...input });
    log.push(result);
    return result;
  };

  return {
    sessionId,
    log,
    /** Any turn input, for the fields the other helpers do not set (for example `noLlm`). */
    handle: (input: Omit<TurnInput, "sessionId" | "lang">) => run(input),
    setLang(next: LangCode) {
      lang = next;
    },
    /** A typed sentence. */
    say: (text: string) => run({ source: "typed", text }),
    /** What speech recognition would send: text plus a confidence (omit it to model a browser that reports none). */
    speak: (text: string, sttConfidence?: number) => run({ source: "voice", text, sttConfidence }),
    /** A live partial transcript, as sent while the customer is still talking. */
    partial: (text: string) => run({ source: "voice", text, partial: true }),
    tap: (kind: "option" | "chip" | "button", value: string) => run({ source: "tap", tap: { kind, value } }),
    idle: (which: "idle_8s" | "idle_30s" | "greet") => run({ source: "tap", system: which }),
    get last(): TurnResult {
      return log[log.length - 1];
    },
    /** One line per turn: the flow state and what the assistant said. */
    transcript(): string {
      return log.map((r, i) => `${i + 1}. [${r.view.state}] ${r.reply.text}`).join("\n");
    },
  };
}
