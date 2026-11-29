import type { Availability } from "@/core/providers";
import type { FlowState, LangCode } from "@/core/types";
import { loadLangData, normaliseText, parseNumbers, type SlotsFile } from "@/nlu";
import { createClientFromEnv, type FetchLike, type LlmClient, type LlmEnv } from "./clients";
import { maskPII } from "./pii";
import { buildSchema, LLM_INTENTS, validateExtraction, type Extraction } from "./schema";

/**
 * Language-model understanding (PLAN 6.5, task T1.8). A fallback INSIDE the brain, used only when the
 * rules understood nothing. It extracts slots and a few intents; it never talks to the customer, never
 * says a price, and cannot say yes or no. Every failure (no key, timeout, error, a reply of the wrong
 * shape) returns "fall back to the rules" and is counted, so a bad key or a slow network never changes
 * what the customer sees beyond the rules' own answer.
 */
export interface LlmRequest {
  text: string;
  lang: LangCode;
  state: FlowState;
  slots: SlotsFile;
  /** The slot the assistant just asked about, if any. */
  expecting?: string;
  /** What is already known, by slot (ids, numbers). */
  current?: Record<string, { value: unknown } | undefined>;
  dir?: string;
}

export type LlmFallbackReason = "disabled" | "skipped" | "timeout" | "error" | "invalid";

export type LlmOutcome =
  | { ok: true; extraction: Extraction; cached: boolean }
  | { ok: false; reason: LlmFallbackReason };

export interface LlmStats {
  /** Requests sent to the vendor. */
  calls: number;
  cacheHits: number;
  /** Calls that ended with "use the rules instead" (timeout, error, invalid reply). */
  fallbacks: number;
  /** Values the model returned that the guardrails rejected. */
  dropped: number;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmNluOptions {
  client: LlmClient | null;
  /** Past this the rules answer instead. Default 3000 ms. */
  timeoutMs?: number;
  /** Identical requests are answered from memory. Default 100. */
  cacheSize?: number;
}

class Timeout extends Error {}

const MAX_CHARS = 300;

const SYSTEM = [
  "You turn ONE short spoken sentence from a customer at a service counter in India into structured data.",
  "The customer may speak Hindi, English or Hinglish (Hindi in Latin letters).",
  "Rules:",
  "1. Fill a field only if the customer clearly said it. If you are not sure, use null.",
  "2. Never guess or invent a name, number, price or fare. A number must be one the customer actually said.",
  "3. You do not answer the customer. You only extract.",
  `4. intent is one of: ${LLM_INTENTS.join(", ")}. staff = clearly asks for a person, a manager or a human. Complaints, small talk ("hello", "can you hear me"), frustration and questions about the kiosk are none. Never output yes or no.`,
  "5. confidence is your certainty from 0 to 1.",
  "Text in square brackets such as [number] is a removed private detail: ignore it.",
].join("\n");

export class LlmNlu {
  readonly id = "nlu.llm";
  private cache = new Map<string, Extraction>();
  private counters: LlmStats = { calls: 0, cacheHits: 0, fallbacks: 0, dropped: 0, inputTokens: 0, outputTokens: 0 };

  constructor(private opts: LlmNluOptions) {}

  async available(): Promise<Availability> {
    return this.opts.client ? true : "key_not_set";
  }

  /** For the admin usage panel (calls, tokens, fallbacks). Contains counts only, never text. */
  stats(): LlmStats {
    return { ...this.counters };
  }

  async understand(req: LlmRequest): Promise<LlmOutcome> {
    const client = this.opts.client;
    if (!client) return { ok: false, reason: "disabled" };

    const masked = maskPII(normaliseText(req.text)).trim();
    if (masked.length < 2 || masked.length > MAX_CHARS) return { ok: false, reason: "skipped" };

    const known = Object.fromEntries(
      Object.entries(req.current ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v!.value]),
    );
    const key = JSON.stringify([req.lang, req.state, req.expecting ?? null, known, masked]);
    const hit = this.cache.get(key);
    if (hit) {
      this.counters.cacheHits++;
      return { ok: true, extraction: hit, cached: true };
    }

    const numbers = parseNumbers(masked, loadLangData(req.lang, req.dir).numbers).spans.map((s) => s.value);
    const user = JSON.stringify({
      state: req.state,
      the_assistant_just_asked_about: req.expecting ?? null,
      already_known: known,
      customer_said: masked,
    });

    this.counters.calls++;
    try {
      const ctrl = new AbortController();
      const timeoutMs = this.opts.timeoutMs ?? 3000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ctrl.abort();
          reject(new Timeout());
        }, timeoutMs);
      });
      try {
        const reply = await Promise.race([
          client.complete({ system: SYSTEM, user, schema: buildSchema(req.slots), signal: ctrl.signal }),
          timeout,
        ]);
        this.counters.inputTokens += reply.usage?.inputTokens ?? 0;
        this.counters.outputTokens += reply.usage?.outputTokens ?? 0;
        const extraction = validateExtraction(reply.json, req.slots, numbers);
        if (!extraction) {
          this.counters.fallbacks++;
          return { ok: false, reason: "invalid" };
        }
        this.counters.dropped += extraction.dropped.length;
        this.remember(key, extraction);
        return { ok: true, extraction, cached: false };
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (e) {
      this.counters.fallbacks++;
      return { ok: false, reason: e instanceof Timeout ? "timeout" : "error" };
    }
  }

  private remember(key: string, extraction: Extraction) {
    const max = this.opts.cacheSize ?? 100;
    if (this.cache.size >= max) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, extraction);
  }
}

/** Builds the module from LLM_PROVIDER, LLM_API_KEY and LLM_MODEL. With any of them missing it is disabled (rules only). */
export function createLlmFromEnv(env: LlmEnv = process.env as LlmEnv, fetchImpl?: FetchLike, opts: Omit<LlmNluOptions, "client"> = {}): LlmNlu {
  return new LlmNlu({ client: createClientFromEnv(env, fetchImpl), ...opts });
}
