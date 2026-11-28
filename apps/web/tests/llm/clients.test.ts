import { describe, expect, it } from "vitest";
import { anthropicClient, createClientFromEnv, geminiClient, openaiClient, type FetchLike } from "@/modules/llm";

const schema = { type: "object", additionalProperties: false, required: ["slots"], properties: { slots: { type: "object" } } };
const call = { system: "SYS", user: "USER", schema };

function fakeFetch(body: unknown, status = 200) {
  const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
  const f: FetchLike = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { f, seen };
}

describe("provider clients (shapes follow each vendor's JSON mode; not yet run against a live key)", () => {
  it("anthropic: forced tool use, key in a header, reads the tool input", async () => {
    const { f, seen } = fakeFetch({
      content: [{ type: "text", text: "..." }, { type: "tool_use", name: "extract", input: { slots: { a: 1 } } }],
      usage: { input_tokens: 11, output_tokens: 7 },
    });
    const r = await anthropicClient("sk-test", "m-1", f).complete(call);
    expect(r).toEqual({ json: { slots: { a: 1 } }, usage: { inputTokens: 11, outputTokens: 7 } });
    expect(seen[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(seen[0].headers["x-api-key"]).toBe("sk-test");
    expect(seen[0].url).not.toContain("sk-test");
    expect(seen[0].body).toMatchObject({
      model: "m-1", temperature: 0, system: "SYS",
      messages: [{ role: "user", content: "USER" }],
      tools: [{ name: "extract", input_schema: schema }],
      tool_choice: { type: "tool", name: "extract" },
    });
  });

  it("openai: strict JSON schema, bearer header, parses the message content", async () => {
    const { f, seen } = fakeFetch({
      choices: [{ message: { content: '{"slots":{"a":2}}' } }],
      usage: { prompt_tokens: 5, completion_tokens: 3 },
    });
    const r = await openaiClient("sk-test", "m-2", f).complete(call);
    expect(r).toEqual({ json: { slots: { a: 2 } }, usage: { inputTokens: 5, outputTokens: 3 } });
    expect(seen[0].url).toBe("https://api.openai.com/v1/chat/completions");
    expect(seen[0].headers.authorization).toBe("Bearer sk-test");
    expect(seen[0].body.response_format).toEqual({ type: "json_schema", json_schema: { name: "extract", strict: true, schema } });
    expect(seen[0].body.messages).toEqual([{ role: "system", content: "SYS" }, { role: "user", content: "USER" }]);
  });

  it("gemini: JSON mime type with its own schema dialect, key in a header", async () => {
    const { f, seen } = fakeFetch({
      candidates: [{ content: { parts: [{ text: '{"slots":{"a":3}}' }] } }],
      usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 },
    });
    const r = await geminiClient("g-key", "gem 1", f).complete(call);
    expect(r).toEqual({ json: { slots: { a: 3 } }, usage: { inputTokens: 9, outputTokens: 4 } });
    expect(seen[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gem%201:generateContent");
    expect(seen[0].url).not.toContain("g-key");
    expect(seen[0].headers["x-goog-api-key"]).toBe("g-key");
    expect(seen[0].body.generationConfig).toMatchObject({ temperature: 0, responseMimeType: "application/json" });
    expect(seen[0].body.generationConfig.responseSchema.type).toBe("OBJECT");
  });

  it("an HTTP error throws without echoing anything the vendor sent back", async () => {
    const { f } = fakeFetch({ error: "customer said: 9876543210" }, 429);
    await expect(openaiClient("k", "m", f).complete(call)).rejects.toThrow("llm_http_429");
  });

  it("a reply without the expected content throws (so the engine falls back to rules)", async () => {
    await expect(anthropicClient("k", "m", fakeFetch({ content: [] }).f).complete(call)).rejects.toThrow("llm_no_tool_use");
    await expect(openaiClient("k", "m", fakeFetch({ choices: [] }).f).complete(call)).rejects.toThrow("llm_no_content");
    await expect(geminiClient("k", "m", fakeFetch({}).f).complete(call)).rejects.toThrow("llm_no_content");
  });
});

describe("createClientFromEnv", () => {
  it("builds the client the env names", () => {
    expect(createClientFromEnv({ LLM_PROVIDER: "Anthropic", LLM_API_KEY: "k", LLM_MODEL: "m" })?.provider).toBe("anthropic");
    expect(createClientFromEnv({ LLM_PROVIDER: "openai", LLM_API_KEY: "k", LLM_MODEL: "m" })?.provider).toBe("openai");
    expect(createClientFromEnv({ LLM_PROVIDER: "gemini", LLM_API_KEY: "k", LLM_MODEL: "m" })?.provider).toBe("gemini");
    expect(createClientFromEnv({ LLM_PROVIDER: "google", LLM_API_KEY: "k", LLM_MODEL: "m" })?.provider).toBe("gemini");
  });

  it("is null (rules only) when anything is missing, empty or unknown: Compose passes empty strings", () => {
    expect(createClientFromEnv({})).toBeNull();
    expect(createClientFromEnv({ LLM_PROVIDER: "anthropic", LLM_API_KEY: "", LLM_MODEL: "m" })).toBeNull();
    expect(createClientFromEnv({ LLM_PROVIDER: "anthropic", LLM_API_KEY: "   ", LLM_MODEL: "m" })).toBeNull();
    expect(createClientFromEnv({ LLM_PROVIDER: "anthropic", LLM_API_KEY: "k" })).toBeNull();
    expect(createClientFromEnv({ LLM_PROVIDER: "mystery", LLM_API_KEY: "k", LLM_MODEL: "m" })).toBeNull();
  });
});
