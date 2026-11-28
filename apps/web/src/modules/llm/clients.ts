import { toGeminiSchema } from "./schema";

/**
 * One small interface over the model vendors, using plain `fetch` (no vendor SDK to install, so the
 * keyless Docker build is unchanged). Each client sends the system prompt, the customer's (masked)
 * sentence and the JSON schema, and returns the parsed JSON plus token usage.
 *
 * NOT YET VERIFIED against the live APIs: the request and response shapes follow each vendor's
 * documented JSON mode as I know it, and are tested here only against a fake `fetch`. Any mismatch fails
 * safe (the engine falls back to rules and reports `module.degraded`), but try one real key before relying on it.
 * Keys go in headers, never in a URL, so they cannot end up in a log.
 */
export interface LlmCall {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface LlmReply {
  json: unknown;
  usage?: { inputTokens: number; outputTokens: number };
}

export interface LlmClient {
  readonly provider: string;
  readonly model: string;
  complete(call: LlmCall): Promise<LlmReply>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

async function post(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  // The body is never put in the error: it may echo the customer's sentence.
  if (!res.ok) throw new Error(`llm_http_${res.status}`);
  return (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function anthropicClient(key: string, model: string, fetchImpl: FetchLike): LlmClient {
  return {
    provider: "anthropic",
    model,
    async complete({ system, user, schema, signal }) {
      const r = await post(
        fetchImpl,
        "https://api.anthropic.com/v1/messages",
        { "x-api-key": key, "anthropic-version": "2023-06-01" },
        {
          model,
          max_tokens: 300,
          temperature: 0,
          system,
          messages: [{ role: "user", content: user }],
          tools: [{ name: "extract", description: "Record what the customer said.", input_schema: schema }],
          tool_choice: { type: "tool", name: "extract" },
        },
        signal,
      );
      const block = (r.content as { type: string; input?: unknown }[] | undefined)?.find((c) => c.type === "tool_use");
      if (!block) throw new Error("llm_no_tool_use");
      return { json: block.input, usage: { inputTokens: r.usage?.input_tokens ?? 0, outputTokens: r.usage?.output_tokens ?? 0 } };
    },
  };
}

export function openaiClient(key: string, model: string, fetchImpl: FetchLike): LlmClient {
  return {
    provider: "openai",
    model,
    async complete({ system, user, schema, signal }) {
      const r = await post(
        fetchImpl,
        "https://api.openai.com/v1/chat/completions",
        { authorization: `Bearer ${key}` },
        {
          model,
          temperature: 0,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          response_format: { type: "json_schema", json_schema: { name: "extract", strict: true, schema } },
        },
        signal,
      );
      const text = r.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new Error("llm_no_content");
      return { json: JSON.parse(text), usage: { inputTokens: r.usage?.prompt_tokens ?? 0, outputTokens: r.usage?.completion_tokens ?? 0 } };
    },
  };
}

export function geminiClient(key: string, model: string, fetchImpl: FetchLike): LlmClient {
  return {
    provider: "gemini",
    model,
    async complete({ system, user, schema, signal }) {
      const r = await post(
        fetchImpl,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": key },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: toGeminiSchema(schema) },
        },
        signal,
      );
      const text = r.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text !== "string") throw new Error("llm_no_content");
      return { json: JSON.parse(text), usage: { inputTokens: r.usageMetadata?.promptTokenCount ?? 0, outputTokens: r.usageMetadata?.candidatesTokenCount ?? 0 } };
    },
  };
}

export interface LlmEnv {
  LLM_PROVIDER?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

/** Empty or whitespace counts as not set (Compose passes empty strings). Returns null when anything is missing. */
export function createClientFromEnv(env: LlmEnv, fetchImpl?: FetchLike): LlmClient | null {
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  const key = env.LLM_API_KEY?.trim();
  const model = env.LLM_MODEL?.trim();
  if (!provider || !key || !model) return null;
  const f = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (provider === "anthropic") return anthropicClient(key, model, f);
  if (provider === "openai") return openaiClient(key, model, f);
  if (provider === "gemini" || provider === "google") return geminiClient(key, model, f);
  return null;
}
