import type { LlmCall, LlmClient, LlmReply } from "@/modules/llm";

/** A fake model: records every call and answers from `respond`. Never touches the network. */
export function fakeClient(
  respond: (call: LlmCall) => unknown | Promise<unknown>,
  usage = { inputTokens: 100, outputTokens: 20 },
): LlmClient & { calls: LlmCall[] } {
  const calls: LlmCall[] = [];
  return {
    provider: "fake",
    model: "fake-1",
    calls,
    async complete(call): Promise<LlmReply> {
      calls.push(call);
      return { json: await respond(call), usage };
    },
  };
}

/** The shape a well-behaved model returns. */
export const reply = (slots: Record<string, string | number | null>, intent = "none", confidence = 0.9) => ({
  slots,
  intent,
  confidence,
});
