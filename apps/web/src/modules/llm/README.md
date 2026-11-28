# src/modules/llm (Part 1: Conversation Brain, task T1.8)

Optional language-model understanding, **inside the brain**. Spec: PLAN.md 6.5. Server-side only.

## What it is for
A fallback for when the rules understood **nothing**: "vo bade wale station pe jaana hai jahan plane aate hain"
becomes `destination = airport`. It extracts slots (and a few intents); it never talks to the customer, never
states a price, and cannot say yes or no. Every reply the customer hears is still a pack template.

## Using it
```ts
import { createLlmFromEnv } from "@/modules/llm";
const llm = createLlmFromEnv(process.env);            // LLM_PROVIDER, LLM_API_KEY, LLM_MODEL
const engine = createEngine({ ports, defaultPack, llm });   // omit `llm` (or pass null) for rules only
await llm.available();   // true, or "key_not_set"  -> admin providers panel
llm.stats();             // { calls, cacheHits, fallbacks, dropped, inputTokens, outputTokens } -> admin usage panel (counts only, no text)
```
With any of the three env vars missing, empty or unknown, the client is null and the engine behaves exactly as without
it. `LLM_PROVIDER` is `anthropic`, `openai` or `gemini` (`google` also works); `LLM_MODEL` has no default.

## Guardrails (each tested)
- **Rules first.** Called only when the rules found no slot and no intent; never for taps, timers, live partials,
  a staff handoff, an open yes/no question, or from PAY on (the phone step stays with the rules).
- **Nothing personal leaves the server.** Emails and any run of 7+ digits are masked before sending.
- **The model only extracts.** The reply must match a JSON schema built from the pack's `slots.json`: slot names and
  the names allowed for each. An unknown name or slot is dropped. A number is kept only if the customer actually said it
  (so an invented price or count never gets in) and is possible for that slot. "yes" and "no" are not allowed intents:
  such a reply is invalid and falls back, because only a clear yes heard by the rules may pay.
- **Same rules as the rules.** Its confidence is capped at 0.85 (below the 0.9 critical bar), so a quantity or price it
  reads from speech is still confirmed with a yes/no question; low confidence asks "did you mean?"; an unusual size
  offers the nearest real ones.
- **Fails safe.** 3 s timeout (configurable), vendor error, or a reply of the wrong shape: the rules' own answer is
  used and the turn carries a `module.degraded` event. Failures are never cached; successes are (identical requests).
- **Keys** travel in request headers, never in a URL; an HTTP error message never includes the vendor's body.

## Not verified
`clients.ts` builds the Anthropic (forced tool use), OpenAI (strict JSON schema) and Gemini (JSON mime type) requests
as each vendor documents them, and is tested only against a fake `fetch`. **Try one real key** (and pick the model)
before relying on it; a mismatch fails safe but would make the model useless. No vendor SDK is installed, so the
keyless Docker build is unchanged.

## Contract note
`LLMProvider` in `core/providers.ts` only passes slot names, which cannot carry the allowed values. This module
therefore exposes `understand()` (a richer request) next to `id` and `available()`; the engine uses `LlmNlu` directly.
`module.degraded` was added to `BusEvent` (core/types.ts): that is a contract change, flagged in the PR.
