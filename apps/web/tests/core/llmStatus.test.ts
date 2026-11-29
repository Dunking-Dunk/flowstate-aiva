import { afterEach, describe, expect, it, vi } from "vitest";
import { llmLimitedAt, recordLlmLimit } from "@/core/agentLink";

afterEach(() => vi.unstubAllEnvs());

describe("the model's quota, as the agent reports it", () => {
  it("is remembered for half an hour, then forgotten", () => {
    const t = 1_000_000;
    recordLlmLimit(t);
    expect(llmLimitedAt(t + 60_000)).toBe(t);
    expect(llmLimitedAt(t + 31 * 60_000)).toBeUndefined();
  });

  it("is only accepted from the agent, and only a 429 counts", async () => {
    vi.stubEnv("LIVEKIT_API_SECRET", "s3cret");
    const { POST } = await import("@/app/api/agent/llm-status/route");
    const post = (auth: string | null, body: unknown) =>
      POST(new Request("http://x/api/agent/llm-status", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) }));
    expect((await post(null, { status: 429 })).status).toBe(401);
    expect((await post("Bearer wrong", { status: 429 })).status).toBe(401);
    recordLlmLimit(0); // long ago
    expect((await post("Bearer s3cret", { status: 500 })).status).toBe(200);
    expect(llmLimitedAt()).toBeUndefined(); // a 500 is not a quota problem
    expect((await post("Bearer s3cret", { status: 429 })).status).toBe(200);
    expect(llmLimitedAt()).toBeDefined();
  });
});
