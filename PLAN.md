# Flowstate AIVA: Round 2 detailed build plan

Team: Shivang Kher, Sowrerajan N, Hursun. Written 28 Nov 2026 (IST).
Status: **approved direction, pending final go-ahead per section 20.** Nothing is built yet (the repo holds only this file).

Legend: **(verify)** = claim not independently confirmed. **[A] [B] [C]** = lane owner. Estimates are working hours.

---

## 1. One-paragraph summary

A voice-first **counter assistant** for people who can't or won't use an app. It speaks the customer's language, fills the details, shows options, confirms, takes a simulated payment, and hands off to staff on request. One engine, many packs. **Phase 1 ships two packs: `ticketing` (metro/monument counter) and `tv-retail`.** Restaurant/snacks, cinema and mall are roadmap items in the deck. The default build runs with **no keys**. Sarvam speech, an LLM, and LiveKit are optional layers behind the same interfaces.

## 2. Decisions locked

| Decision | Choice |
|---|---|
| Hackathon theme | Everyday access for all (alt: Public infrastructure and civic services) |
| Phase 1 packs | `ticketing` and `tv-retail` |
| Roadmap packs (deck only) | `qsr` (snacks/restaurant), `cinema`, `mall-wayfinding` (different flow, not promised) |
| Stack | Next.js + TypeScript + Tailwind + XState, one Docker service |
| Default path | Keyless: Chrome speech recognition, browser voice, typed box, rule parser, drawn avatar |
| Keys the team has | Sarvam (STT/TTS), an LLM key, LiveKit Cloud |
| Keyed layers | Tier 1 = Sarvam + LLM in the same service. Tier 2 = LiveKit under a Compose profile |
| Deadline | **30 Nov 11:59 pm**; submit target **30 Nov by 6 pm** |
| Languages | Must: English, Hinglish, Hindi. If a Tamil speaker reviews: Tamil, Thanglish. Roadmap: Bengali, Marathi |

## 3. Rules from the dashboard (the gate)

Read from the Build for Bharat dashboard on 28 Nov. Treat as authoritative over any earlier note.

1. **No common problem statement.** Any idea fitting one of five themes. (Earlier team notes assumed a shared statement; that was wrong.)
2. Public GitHub repo; `docker-compose.yml`; app on a mapped port (e.g. `3000:3000`) showing **our app**, not a default server page.
3. App must **start and show its main screen with no secret keys and no `.env`.** A feature needing a key may show "key not set."
4. `.env.example` lists every variable with placeholders. No real keys committed.
5. About 300+ lines of own code, written during the hackathon.
6. Video: YouTube only (public or unlisted), 3 minutes or less. Vimeo/Drive are rejected.
7. Deck: PDF, at most 30 pages and 10 MB; **only the text is read.** Must cover problem and solution, addressable market, third-party dependencies with cost/availability risks, go-to-market.
8. Live link optional: public URL, same prototype as the repo, stays reachable during evaluation, we host it. No login.
9. Submit is **final**. Links and deck are checked within about a minute. Failures bounce the submission to draft (email sent); once verified it can't change. An unsubmitted draft auto-submits at the deadline.
10. Repo stays public until Round 2 results (or Round 3 end if shortlisted).
11. Round 3 continues the same idea.
12. Wispr Flow is encouraged, not required for Round 2.
13. **Judging criteria were not on the page.** An intro overlay has a "How builds are evaluated" button. **Open item: read it.**

## 4. Product scope

### 4.1 Users
- Shoppers/passengers/visitors aged 25-60, many preferring Hindi/regional languages, many code-mixing ("55 inch ka TV chahiye, budget pachas hazaar").
- Operators (store/station managers): see sessions, conversion, drop-offs; toggle a few modules.

### 4.2 Flow (both packs)
`IDLE -> DISCOVER -> BROWSE -> COMPARE (optional) -> UPSELL -> CONFIRM -> PAY -> BILL -> END`

Global transitions from any state: `STAFF` (human handoff), `RESTART`, `RECOVERY` (low confidence), `TIMEOUT`.

### 4.3 Behavior rules (never bend)
- Prices, fares and specs come **only** from the catalog. Nothing is invented, including by an LLM.
- Replies: at most 2 sentences, in the customer's language, in the pack persona.
- At most 3 discovery questions; skip slots already filled.
- Price, quantity and phone are always confirmed by voice **and** on screen.
- Low confidence (default 0.7, configurable), a missing/odd value, or an ambiguous slot -> ask "did you mean...?". After 2 misses -> tappable options.
- Reprompt after 8 s of silence; reset the session and wipe its data after 30 s.
- Staff handoff available at every step ("staff se baat karni hai" or the button).
- Subtitles always visible (voices may be missing on the device).

### 4.4 Pack: `ticketing` (hero for the video)
- **Operator:** fictional "Demo City Metro" and "Demo Heritage Fort". All stations, fares and names are **invented demo data**, labelled as such in the UI and README. Do not present them as a real operator's fares.
- **Slots:** `destination` (or `entry_type`), `date_time` (now/today/tomorrow), `passengers` (count + type: adult/child/senior).
- **Catalog:** about 15 stations or entry types with fare tables.
- **Upsell (one, never repeated):** return ticket / day pass / audio guide.
- **Aliases:** nicknames and common mispronunciations per station (fictional set; the mechanism is what matters).
- **Compare:** optional ("single vs return") or skipped in this pack.

### 4.5 Pack: `tv-retail`
- **Slots:** `size` (inches), `budget` (INR), `use_case` (cricket, movies, gaming, general).
- **Catalog:** 15 seeded TVs (brand, model, size, price, panel, refresh rate, smart OS, stock). Demo data, not real SKUs/prices.
- **Browse:** every partial transcript re-runs `search_products()`; 3 cards re-render live.
- **Compare:** "pehle do compare karo" -> table + 2-sentence summary with a plain reason + "cheaper option".
- **Upsell (one):** wall mount or soundbar from config rules.
- **Safety path:** "hold this TV and call a salesperson" counts as a success state.

### 4.6 Roadmap (deck/README only, not built)
`qsr` (menu tiles, quantity, combo upsell such as popcorn + drink), `cinema` (movie, showtime, count, auto "best available" seats, snacks upsell), `mall-wayfinding` (information flow, no cart/payment). Seat maps are explicitly out of scope.

## 5. Architecture

### 5.1 Tiers
- **Tier 0 (keyless, graded start, built first, never cut):** everything in one Next.js service; all logic is rules; speech via Chrome; voice via the browser.
- **Tier 1 (keys, same service):** Sarvam STT/TTS via Next.js route handlers; LLM adapter used **only for understanding** (structured slot extraction when the rule parser is unsure) and optionally for rephrasing. Replies default to pack templates.
- **Tier 2 (stretch):** LiveKit agent (separate service, Python) + avatar plugin. Compose profile `voice` only.

### 5.2 Runtime picture
```
Browser (Chrome)                                   Docker: Next.js service :3000
 mic -> SpeechRecognition (lang by button) -text->  /api/turn   (or in-process engine)
 typed box / taps ------------events------------>  engine: parser -> slots -> XState flow
 speechSynthesis <------ reply + subtitles --------  catalog tools (only source of prices)
 avatar / cards / table / cart <------ events ------ event bus -> admin, JSONL log
```
Engine state lives server-side per `session_id` (in-memory map + JSON file snapshot). The browser holds only the view state.

### 5.3 Provider interfaces (all have a keyless default)
```ts
interface STTProvider {
  id: string; available(): Promise<boolean | "key_not_set">;
  start(opts: { lang: LangCode; onPartial(t: string): void; onFinal(r: SttResult): void }): void;
  stop(): void;
}
interface TTSProvider {
  id: string; available(): Promise<boolean | "key_not_set">;
  speak(text: string, opts: { lang: LangCode; prosody?: Prosody }): Promise<{ audio?: Blob }>;
}
interface LLMProvider {
  id: string; available(): Promise<boolean | "key_not_set">;
  extractSlots(input: { text: string; lang: LangCode; slots: SlotSchema[]; state: FlowState }):
    Promise<{ slots: Partial<Slots>; confidence: number }>; // JSON-schema constrained
}
interface AvatarModule { id: string; setExpression(e: Expression): void; setSpeaking(on: boolean, level?: number): void; }
interface PaymentModule { createQr(order: Order): Promise<DemoQr>; simulateSuccess(orderId: string): Promise<void>; }
interface NotificationModule { send(channel: "whatsapp" | "email", to: string, payload: Receipt): Promise<{ simulated: true }>; }
```
Defaults: `BrowserSTT`, `BrowserTTS`, `RulesNLU` (no LLM), `DrawnAvatar`, `DemoPayment`, `SimulatedNotify`. Keyed: `SarvamSTT`, `SarvamTTS`, `LlmNLU`. Each reports `available()`; the UI shows "key not set" instead of failing.

### 5.4 Module manifest
```ts
const manifest = { id: "tts.sarvam", version: "0.1.0", type: "tts",
  configSchema: z.object({ voice: z.string().default("default"), pace: z.number().min(0.5).max(2).default(1) }),
  dependsOn: [] } satisfies ModuleManifest;
```
`tenant.config.json` lists enabled module ids and their config; the registry validates with Zod at boot. Hot-toggle is a **should**: toggles apply on the next session.

### 5.5 Event bus (typed)
`speech.partial`, `slot.filled`, `slot.corrected`, `cart.updated`, `recovery.options_shown`, `handoff.requested`, `order.created`, `payment.success`, `bill.sent` (simulated), `session.closed`. Every event carries `session_id`, `ts`, `pack`, `lang`. Subscribers: admin analytics, the JSONL logger, the UI.

### 5.6 Shared types (agree in the first hour)
```ts
type LangCode = "en" | "hi" | "hinglish" | "ta" | "thanglish";
type FlowState = "IDLE"|"DISCOVER"|"BROWSE"|"COMPARE"|"UPSELL"|"CONFIRM"|"PAY"|"BILL"|"END";
interface SlotValue<T> { value: T; confidence: number; source: "voice"|"typed"|"tap"; confirmed: boolean }
interface Session { id: string; pack: string; lang: LangCode; state: FlowState; slots: Record<string, SlotValue<unknown>>;
  cart: CartLine[]; questionsAsked: number; misses: number; upsellShown: boolean; startedAt: number; lastActivity: number }
interface TurnResult { reply: { text: string; lang: LangCode }; view: ViewModel; events: BusEvent[] }
```

### 5.7 Pack format (`packs/vertical/<id>/`)
- `flow.json` (states, transitions, guards, required slots, max questions, tools allowed per state)
- `catalog.json` + `catalog.schema.json`
- `persona.json` (name, tone, greeting per language)
- `upsell.json` (rules, never repeat)
- `visual.json` (template: `grid` | `list`; table columns)
- Language packs live in `packs/lang/<code>.json`: UI strings, reply templates, number lexicon, aliases, STT locale (`en-IN`, `hi-IN`, `ta-IN`), TTS voice hints.

Sketch of `flow.json` (ticketing):
```json
{ "id": "ticketing", "initial": "IDLE", "maxQuestions": 3,
  "slots": { "destination": { "required": true }, "date_time": { "required": true, "default": "today" },
             "passengers": { "required": true, "critical": true } },
  "states": {
    "IDLE":     { "on": { "START": "DISCOVER" } },
    "DISCOVER": { "on": { "SLOTS_FULL": "BROWSE" } },
    "BROWSE":   { "on": { "CHOSEN": "UPSELL" } },
    "UPSELL":   { "on": { "DECIDED": "CONFIRM" } },
    "CONFIRM":  { "on": { "AFFIRM": "PAY", "DENY": "BROWSE" } },
    "PAY":      { "on": { "PAID": "BILL" } },
    "BILL":     { "on": { "DONE": "END" } } },
  "global": { "STAFF": "HANDOFF", "RESTART": "IDLE", "TIMEOUT_30S": "END" } }
```

## 5a. Tiers in detail: modes, stack, and what must be built

This section is the single reference for what runs in each tier, which services and libraries it uses, and what code each tier needs. Where it differs from section 7.4, **this section wins**. Anything marked **(verify)** must be checked against current vendor docs before coding.

### 5a.1 The rule

- **Tier 0 always works.** It needs no keys and no extra services. Each higher tier only adds to it.
- **Any keyed feature falls back one step down automatically:** no key, a bad key, a timeout, or no internet all end in the keyless path for that feature, never in an error screen.
- The UI always shows the active mode (for example "Tier 0: browser speech, rules") and **never** shows key values.
- `docker compose up` = Tier 0 (plus Tier 1 if keys are in `.env`). `docker compose --profile voice up` = adds the Tier 2 agent service.

### 5a.2 Coverage matrix: what each capability does in each mode

| Capability | Tier 0: no keys | Tier 1: Sarvam and/or LLM keys, same web container | Tier 2: LiveKit keys + agent service | If the keyed part fails |
|---|---|---|---|---|
| Speech in | Chrome speech recognition, typed box, tap | Sarvam speech-to-text via our `/api/stt` | LiveKit agent pipeline (VAD, turn detection, Sarvam STT plugin) | Tier 2 -> Tier 1 -> browser -> typed |
| Voice out | Browser voice, subtitles always | Sarvam Bulbul audio via `/api/tts` | Agent speaks Sarvam TTS into the room | Tier 2 -> Tier 1 -> browser voice -> subtitles |
| Understanding | Rule parser | Rules first; LLM extracts slots only when unsure | Same engine (one brain) | LLM error -> rules only |
| Reply wording | Pack templates (2 sentences or fewer) | Same; optional LLM rephrase, off by default | Same | Templates |
| Avatar | Drawn SVG, timer-driven mouth | Drawn SVG, mouth driven by real audio level | Optional vendor avatar plugin (separate worker) | Drawn avatar |
| Turn-taking and barge-in | Tap to talk, 8 s reprompt | Tap to talk, 8 s reprompt | LiveKit VAD, turn detection, interruption | Tap to talk |
| Catalog, prices, fares | Catalog tools in the web app | Same | Agent calls the same tools over HTTP | n/a (single source of truth) |
| Flow engine | XState in the web app | Same | Same (agent calls `/api/turn`) | n/a |
| Payment, bill, notify | Demo QR, printable, simulated | Same | Same | n/a |
| Admin and analytics | Works | Works | Works | n/a |
| Typed and tap input | Works | Works | Works (always bypasses the agent) | n/a |

### 5a.3 Tier 0 stack (no keys, one container)

- **Runtime:** Next.js 15, React 19, TypeScript, Tailwind 3, XState 5, Zod 4, Vitest, `node:22-alpine` Docker image.
- **Speech in:** browser `webkitSpeechRecognition` (Chrome), language set from the language button (`en-IN`, `hi-IN`, `ta-IN`).
- **Voice out:** browser `speechSynthesis`; subtitles always shown.
- **Understanding:** our own rule parser (`src/nlu`), no model, no network.
- **Avatar:** SVG with a CSS/timer-driven mouth.
- **Data:** in memory plus `data/events.jsonl`.
- **Needs:** Chrome on `localhost` or HTTPS. Browser speech may send audio to the browser vendor, so voice needs internet, while typing and tapping do not.

### 5a.4 Tier 1 stack (keys, still one container)

**Services used:** Sarvam speech-to-text, Sarvam text-to-speech, and one LLM provider. No new containers.

| What must be coded | Stack | Owner part |
|---|---|---|
| `/api/stt` route: accept recorded audio, call Sarvam speech-to-text, return text and confidence | Next.js route handler; Sarvam REST with the `api-subscription-key` header **(verify)**; current model is Saaras v4 with `mode="transcribe"`, and Saarika v2.5 is documented as deprecated **(verify)** | Part 1 |
| Browser recorder: capture mic audio and upload | `MediaRecorder` (webm/opus) **(verify Sarvam accepted formats, convert if needed)** | Part 2 |
| `/api/tts` route: text and language in, audio out | Next.js route handler; Sarvam Bulbul REST **(verify endpoint, voices, pace/pitch params)** | Part 2 |
| Lip-sync from real audio | Web Audio `AnalyserNode` amplitude drives the SVG mouth | Part 2 |
| LLM adapter: structured slot extraction only | Provider SDK behind `LLMProvider`; model id from `LLM_MODEL`; JSON-schema constrained output; **never prices, fares or specs** | Part 1 |
| Provider resolver and fallback | Reads `tenant.config.json` toggles and env keys, picks adapters, reports status in `/api/health` | Part 3 |
| Runtime fallback | Any keyed call that errors or exceeds about 3 s falls back to the keyless adapter for that turn | Part 1 and Part 2 |

**Env vars:** `SARVAM_API_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`.
**Cost and quota:** Sarvam and the LLM are billed per use. Server-side keys only; rate limit and a daily cap on any public link.

### 5a.5 Tier 2 stack (LiveKit: several services that must each be built)

Using LiveKit and Sarvam together means more than a plugin: there are several moving parts, each needing code or configuration.

```
Browser (Chrome)                 LiveKit server (Cloud, or self-hosted)       Agent worker (our container)
 livekit-client ---- WebRTC ---->  room "aiva-<session>"  <---- WebRTC ---->  Python LiveKit Agent
 mic track (publish on tap)         audio tracks, data channel                 VAD -> Sarvam STT -> [our brain] -> Sarvam TTS
 plays agent audio                                                              |
 shows transcript + view  <---- data/text stream ---- view model (cards, cart)  |  HTTP
        |                                                                       v
        | HTTP (typed/tap)                          Next.js app (ours):  /api/turn  /api/tools/*  /api/livekit-token
        +--------------------------------------------------------------------^
Optional: avatar worker (vendor plugin) joins the same room publishing video
```

**Services involved**
1. **LiveKit server** (Cloud is fastest; self-host is possible). Holds rooms and relays media.
2. **Token endpoint** in our Next.js app (`/api/livekit-token`): signs a short-lived join token with `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
3. **Agent worker** (`services/agent`, Python, LiveKit Agents): registers with the LiveKit server, is dispatched to a room when a customer joins, and runs the voice pipeline. Plugins: Silero VAD, a turn detector, Sarvam STT and TTS **(verify a Sarvam plugin exists and supports Hinglish and streaming; if not, write a thin custom plugin around the REST API, or use the Tier 1 routes and let LiveKit only carry audio)**.
4. **Browser client**: `livekit-client` and `@livekit/components-react` to join the room, publish the mic, play the agent's audio, and show transcripts.
5. **Our engine over HTTP**: the web app stays the single brain. The agent calls `/api/turn` for each final transcript and speaks the returned reply; catalog calls go to `/api/tools/*`. This avoids rewriting the flow and prices in Python **(verify the current LiveKit Agents hook for replacing the LLM step, for example overriding the LLM node, or using a function tool)**.
6. **Optional avatar worker**: a vendor avatar plugin that joins the room and publishes synced video **(verify vendor list, pricing, latency; candidates include Simli, HeyGen, Tavus, Anam)**. The drawn avatar remains the default and the fallback.

| What must be coded | Stack | Owner part |
|---|---|---|
| `/api/livekit-token` | `livekit-server-sdk` (Node) in a Next.js route; returns "key not set" with no keys | Part 3 |
| `/api/tools/*` (search, compare, cart) as HTTP endpoints over the catalog module | Next.js route handlers; same code the engine uses | Part 3 |
| `services/agent`: worker, Dockerfile, requirements, config | Python, LiveKit Agents, Silero VAD, Sarvam plugin, `ENGINE_URL=http://app:3000` | Part 1 (lead) with Part 2 |
| Bridge: final transcript -> `/api/turn` -> reply text to TTS | Python `httpx`; returns `TurnResult.reply.text` | Part 1 |
| Publish the view model (cards, table, cart, chips) to the room | LiveKit data channel or text stream with a topic such as `view` **(verify API)** | Part 1 |
| Room UI: join, mic gating, audio output, transcript, agent state, view updates | `@livekit/components-react` plus our kiosk components | Part 2 |
| Voice transport selector with automatic fallback | Order: LiveKit -> Sarvam routes -> browser speech -> typed; falls back if the room does not connect within about 5 s | Part 2 |
| Compose service `agent` under profile `voice` | `docker-compose.yml`; never started by plain `docker compose up` | Part 3 |
| Avatar plugin integration (optional) | Vendor plugin; behind `AvatarModule` | Part 2 |
| Deployment of the agent for a live link | Needs a long-running container host, not a serverless function **(decide host)** | Part 3 |

**One voice turn in Tier 2:** customer taps to talk (mic track published) -> VAD and turn detection find the end of speech -> Sarvam STT -> agent posts the transcript to `/api/turn` -> engine returns reply text, view model and events -> agent speaks the reply with Sarvam TTS and publishes the view model -> kiosk updates cards and subtitles. Typed and tap input skip the agent and go straight to `/api/turn`.

**Env vars:** `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `SARVAM_API_KEY`, plus the avatar vendor's key if used. The agent also needs `ENGINE_URL`.
**Target latency:** about 1.5 s from end of speech to first audio **(measure in the spike)**.
**Spike first:** 2 hours, capped. If a Sarvam plugin or the Hinglish round trip does not work, drop Tier 2 and keep Tiers 0 and 1.

### 5a.6 How the app picks a mode

- Each keyed module has a toggle in `tenant.config.json`: `true` (require it), `false` (force off), or `"auto"` (on when its key is present). Keyed modules default to `"auto"`.
- An empty or whitespace key counts as **not set**. Compose passes empty strings by default, so this is required.
- Status per capability (stt, tts, nlu, agent): `ok`, `key_not_set` (wanted or half-configured but missing keys), or `disabled`. `/api/health` returns it and **never** returns key values.
- Tier summary: 0 if no keyed module is active, 1 if Sarvam or the LLM is active, 2 if the LiveKit agent is configured and reachable.
- The kiosk shows the current mode and any `key_not_set` notices in plain words.
- Runtime failure of a keyed call falls back for that turn and is logged (a `module.degraded` event is added when this is built).

### 5a.7 Mode test matrix (every mode must pass the typed and the voice acceptance test)

| Mode | Keys set | Expected |
|---|---|---|
| M0 | none (clean clone, no `.env`) | Tier 0; kiosk loads; purchase finishes by typing and by Chrome voice |
| M1 | Sarvam only | Sarvam speech in and out; rules for understanding |
| M2 | LLM only | Browser speech; rules, then LLM when unsure; prices still only from catalog |
| M3 | Sarvam and LLM | Tier 1 fully on |
| M4 | LiveKit and Sarvam (and LLM) with the agent running | Tier 2 voice through the room; typed input still works |
| M5 | A bad or expired key | Falls back for that feature; no error screen; notice shown |
| M6 | Offline or no mic | Typed and tap path completes the purchase |
| M7 | Empty-string env vars (Compose defaults) | Treated as M0 |

Unit tests cover the resolver for every combination (including partial LiveKit and `false`/`true` toggles). The clean-clone Docker test covers M0. M1 to M5 are checked by hand before the video.

### 5a.8 Env vars by tier

| Tier | Variables |
|---|---|
| 0 | none |
| 1 | `SARVAM_API_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` |
| 2 | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `ENGINE_URL` (agent only), plus the avatar vendor key if used |

All are listed with empty placeholders in `.env.example`; none is required to start.

## 6. Understanding layer (rule parser)

Order of operations per utterance: normalise text -> apply aliases -> convert number words -> detect intent -> fill/correct slots -> score confidence -> (Tier 1 only, if unsure) LLM extraction -> flow event.

### 6.1 Normaliser
- Accepts Latin letters, Devanagari, Tamil script and native digits.
- Per-language lexicon in the pack: units, tens, hundreds, thousand, lakh, and fractions ("dedh", "dhai").
- Compound forms: Tamil `ஐம்பதாயிரம்` = 50,000 (one word). Hindi `pachas hazaar` = 50,000. Also "50k", "fifty thousand".
- Test cases (table-driven, expected value shown):
  - `pachpan inch` -> 55
  - `पचास हज़ार` -> 50000
  - `dhai sau` -> 250
  - `55 inch ka TV, budget fifty thousand` -> size 55, budget 50000
  - `55 nahi, 50 inch` -> correction: size 50 (event `slot.corrected`)
- The lexicon is grown from the saved transcripts in the first-hour test; add every real mishearing as a test.

### 6.2 Intents
`inform` (slot value), `affirm`, `deny`, `compare`, `choose`, `ask_price`, `staff`, `restart`, `repeat`, `unknown`. Keyword sets per language in the pack. "Only a clear yes continues" at CONFIRM: affirm must match an explicit set; ambiguous = ask again.

### 6.3 Confidence and recovery
- `score = min(stt_confidence?, parser_confidence)`; if the browser gives no/odd confidence, rely on parser checks (value in range, matches catalog, not contradicting slots).
- Below threshold or ambiguous -> "Did you mean X?" with Yes/No. Miss counter increments on each failed attempt.
- `misses >= 2` -> `recovery.options_shown`: tappable options for that slot; call-staff button always visible.
- Critical slots (price, quantity/passengers, phone) always get explicit confirmation, voice **and** on-screen.

### 6.4 Emotion (light)
Keywords + repetition + speech rate -> `calm | confused | excited | frustrated`. Effects: avatar expression, TTS rate (Tier 1), and flow hint (`confused` -> simpler 1-sentence reply; `frustrated` -> offer staff). Pitch analysis is out of scope.

## 7. Voice layer

### 7.1 Tier 0 (browser)
- `webkitSpeechRecognition` with `lang` set from the language button (`en-IN`, `hi-IN`, `ta-IN`), `interimResults = true`; partials emit `speech.partial` and trigger BROWSE search. Auto-restart on end while the mic is "on."
- Hinglish: test `hi-IN` vs `en-IN` first-hour and pick the better default per phrase set.
- `speechSynthesis` for replies; choose a voice matching the language, else show subtitles only.
- Mic is tap-to-talk (no face detection). Mic denied or no recognition support -> typed box and sample sentences take over automatically.
- Target Chrome on localhost. Brave's recognition is reportedly broken **(verify)**.

### 7.2 Tier 1 (Sarvam)
- Server routes `/api/stt` and `/api/tts` proxy to Sarvam so keys never reach the browser. No `SARVAM_API_KEY` -> route returns `{ status: "key_not_set" }` and the UI falls back to Tier 0.
- STT: batch/short-utterance transcription from `MediaRecorder` chunks (streaming partials only if time allows). **Use the current Sarvam model; Saarika v2.5 is documented as deprecated in favour of Saaras v4 (verify in docs before coding).**
- TTS: Bulbul audio returned to the client. With real audio we can drive **lip-sync via Web Audio amplitude** instead of a timer, and pass prosody (pace) from the emotion state.
- Vendor-reported error rates (not independent): about 18% average WER across 11 languages, about 8% English, about 12% Hindi on Sarvam's own benchmark. No code-mixed number found. Expect mishearing; keep confirmations.

### 7.3 Tier 1 (LLM)
- Used **only** when the rules are unsure. Input: utterance + pack slot schema + current state. Output: JSON-schema constrained `{ slots, confidence }`. Never produces prices, fares or specs; those come from the catalog tools.
- Optional rephrase of replies behind a flag, **off by default**. Replies remain template-driven and at most 2 sentences.
- No key -> `RulesNLU` only.

### 7.4 Tier 2 (LiveKit, stretch)
- `services/agent` (Python LiveKit Agent) + `/api/livekit-token`. Only started with `docker compose --profile voice up`. Without keys the token route returns "key not set."
- Avatar via a LiveKit avatar plugin (vendor TBD) as an optional face; the drawn avatar stays the default and the fallback.
- Treat as a spike first (2 hours): hello agent + Sarvam + LLM + Hinglish + round-trip latency target under 1.5 s end of speech to first audio.

## 8. Kiosk UI (Next.js + Tailwind)

Screens (every screen follows the selected language, and reflows for a tablet in landscape and portrait):
1. **Greeting:** language buttons (English, हिन्दी, Hinglish, தமிழ் if enabled), big "Tap to speak" button, staff button, privacy line.
2. **Speak and browse:** subtitles, listening indicator, live transcript, 3 cards, editable detail chips (tap to change a slot), start over, typed box, sample-sentence chips.
3. **Compare (tv-retail):** table, plain reason, cheaper option, choose buttons.
4. **Misheard:** what was heard, tappable options, call staff.
5. **Add-on and confirm:** one add-on, remove it, total, yes/no, "hold and call staff."
6. **Pay:** labelled **"DEMO: no money is taken"** QR, "simulate success", back.
7. **Bill/receipt:** optional masked phone (voice or keypad, confirmed on screen), change number, skip, print; "sending simulated."
8. **Avatar moods:** listening, speaking, sorry, happy (drawn SVG, mouth driven by speaking state).
9. **Timers:** 8 s reprompt banner; 30 s reset with a visible countdown near the end.

Accessibility: large touch targets (at least 48 px), high contrast, no reliance on audio alone.

## 9. Checkout and data

- **Payment:** demo QR generated client- or server-side (e.g. a static UPI-format string with a "DEMO" label). It cannot take money. "Simulate success" emits `payment.success`. Razorpay UPI QR works only in live mode **(verify)**, so it is out of scope.
- **Receipt:** HTML print view (GST fields shown as sample). PDF generation is a stretch.
- **Notifications:** "WhatsApp/email" are simulated; the UI says so.
- **Storage:** in-memory sessions + `data/events.jsonl` (volume-mounted in compose). Phone numbers masked in logs (keep last 2 digits). Wiping at the 30 s reset clears the session object (event log stores no PII beyond the mask).

## 10. Admin page (`/admin`)

Must: session count, conversion (orders/sessions), drop-off by flow state (bars), recent sessions list.
Should: module switches (applied next session), unanswered/unrecognised utterances list, non-English share.
Simple unauthenticated page is acceptable for the demo; note in README that production needs auth.

## 11. Repo layout

> **Update (28 Nov):** the Next.js app lives in `apps/web/` and every `src/...` path below is under it, so the repo root stays clean (compose, README, PLAN, `packs/`, `services/`, `scripts/`, `data/`). `README.md` has the current tree.

```
docker-compose.yml        Dockerfile        .env.example        tenant.config.json
README.md                 PLAN.md           scripts/clean-clone-test.ps1
packs/lang/*.json         packs/vertical/ticketing/*   packs/vertical/tv-retail/*
src/core/                 event bus, module registry, session store, config loader
src/flow/                 XState machine builder from flow.json
src/nlu/                  normaliser, aliases, intents, slots, confidence
src/modules/              stt, tts, llm, avatar, catalog, payment, billing, notify, emotion, analytics
src/app/                  kiosk page, /admin, /api/turn, /api/stt, /api/tts, /api/llm
tests/                    parser tests, flow tests, e2e (typed path)
services/agent/           (Tier 2 only) Python LiveKit agent
data/                     events.jsonl (gitignored), seed data
```

## 12. Docker (the gate)

> **Update (28 Nov):** the Dockerfile is `apps/web/Dockerfile`; `docker-compose.yml` at the root builds with the repo root as context so the image can copy `packs/` and `tenant.config.json`. Runtime paths come from `PACKS_DIR`, `TENANT_CONFIG` and `DATA_DIR`.

- `next.config.js`: `output: "standalone"`.
- `Dockerfile`: multi-stage, pinned `node:22-alpine`, lockfile committed, `ENV HOSTNAME=0.0.0.0 PORT=3000`.
- `docker-compose.yml` (no env required):
```yaml
services:
  app:
    build: .
    ports: ["3000:3000"]
    environment:
      HOSTNAME: 0.0.0.0
      SARVAM_API_KEY: ${SARVAM_API_KEY:-}
      LLM_PROVIDER: ${LLM_PROVIDER:-}
      LLM_API_KEY: ${LLM_API_KEY:-}
    volumes: ["./data:/app/data"]
  agent:                       # Tier 2 only
    profiles: ["voice"]
    build: ./services/agent
    environment: { LIVEKIT_URL: ${LIVEKIT_URL:-}, LIVEKIT_API_KEY: ${LIVEKIT_API_KEY:-}, LIVEKIT_API_SECRET: ${LIVEKIT_API_SECRET:-} }
```
- `.env.example` lists: `SARVAM_API_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `NEXT_PUBLIC_DEFAULT_PACK` (all placeholders).
- `.gitignore`: `.env`, `data/*.jsonl`, `node_modules`, `.next`.
- Note: Docker Compose v2.29 is installed locally; if an `env_file` is ever added, use `required: false`.

## 13. Task breakdown with owners, estimates and acceptance

### Phase 0: Gate and contracts (28 Nov evening, about 4 h total)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 0.1 | Repo init, Next.js + Tailwind + TS, lockfile | C | 1 | `npm run dev` shows the kiosk shell |
| 0.2 | Dockerfile + compose + `.env.example` + `.gitignore` | C | 1 | **Clean-clone `docker compose up` shows the real kiosk on :3000, no `.env`** |
| 0.3 | Shared types, events, provider interfaces | A+B+C | 1 | Types file reviewed by all three |
| 0.4 | First-hour tests (section 17) saved as fixtures | A+B | 1 | Transcript fixtures committed |

### Phase 1: Engine (29 Nov morning)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 1.1 | Event bus + module registry + config loader (Zod) | C | 2 | Unit tests; bad config fails loudly |
| 1.2 | Normaliser + lexicon (en, hi, hinglish) | A | 3 | All table cases in 6.1 pass |
| 1.3 | Aliases + intents + slot filler + corrections | A | 3 | "55 nahi, 50 inch" updates the slot |
| 1.4 | Flow builder from `flow.json` (XState) + guards + max-3-questions | A | 3 | Flow tests walk IDLE->END |
| 1.5 | Confidence + recovery + critical-slot confirmation | A | 2 | 2 misses -> options event |
| 1.6 | Timers (8 s reprompt, 30 s reset/wipe) | A | 1 | Fake-timer tests |
| 1.7 | Catalog module + CSV import + search/compare/cart tools | C | 3 | Tool outputs only from catalog |

### Phase 2: Packs and kiosk (29 Nov midday-afternoon)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 2.1 | `ticketing` pack data + persona + upsell + aliases | C | 2 | Typed purchase of a ticket works |
| 2.2 | `tv-retail` pack (15 TVs, compare, upsell) | C | 2 | Typed purchase of a TV works |
| 2.3 | Kiosk screens: greeting, browse, cards, chips, cart | B | 5 | Matches section 8 |
| 2.4 | Compare table, misheard screen, confirm, staff handoff | B | 3 | Safety paths demoable |
| 2.5 | Drawn avatar + moods | B | 2 | Mouth follows speaking state |
| 2.6 | Browser STT/TTS wrappers, mic permission fallback | B | 3 | Voice works in Chrome; typed fallback when denied |
| 2.7 | Pay (demo QR), receipt, simulated send | C | 3 | Full flow ends in a printable receipt |
| 2.8 | Admin page (sessions, conversion, drop-off) | C | 3 | Reads `events.jsonl` |
| 2.9 | Language packs: hi + hinglish strings, templates | A | 3 | Screens follow the selected language |

### Phase 3: Integrate and harden (29 Nov evening)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 3.1 | First full run, typed and voice, both packs | all | 2 | Acceptance tests in section 15 pass |
| 3.2 | Config switch between packs | C | 1 | One value flips the pack |
| 3.3 | Fresh-clone Docker test on a second machine | C | 1 | Passes |
| 3.4 | **Keyless feature freeze (about 8 pm)** | all | | |

### Phase 4: Keyed tier (30 Nov morning)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 4.1 | `/api/tts` + `SarvamTTS`; lip-sync from audio level | B | 3 | Audio plays; fallback to browser voice with no key |
| 4.2 | `/api/stt` + `SarvamSTT` (verify current model) | A | 3 | Hinglish test sentence transcribed; fallback intact |
| 4.3 | `LlmNLU` (structured extraction, rules-first) | A | 2 | Never emits prices; falls back without a key |
| 4.4 | Tamil/Thanglish pack (**only with a reviewer**) | A | 3 | Reviewer signs off the test sentences |
| 4.5 | LiveKit spike (stretch, 2 h cap) | B | 2 | Hello round trip, or documented and dropped |
| 4.6 | Real-user test: 2-3 people finish unaided; one quote | all | 2 | Notes saved; fixes made |

### Phase 5: Ship (30 Nov midday to 6 pm)
| ID | Task | Lane | h | Done when |
|---|---|---|---|---|
| 5.1 | Record video on the keyed build | B | 2 | 3 min or less, on YouTube |
| 5.2 | Deck (PDF, text) | C | 2 | Covers the four required topics |
| 5.3 | README (start, Chrome, sentences, simulated vs keyed) | C | 1 | A teammate follows it cold |
| 5.4 | Live link (optional) | B | 2 | HTTPS, keys server-side, rate limit |
| 5.5 | Final clean-clone test, then **submit by 6 pm** | all | 1 | Submission verified |

## 13a. Work split: three meaningful parts

The project is split into **three self-contained parts**. Each part has a clear purpose, one owner, a deliverable that can be demoed on its own, and one contract that plugs it into the others. **Names are a suggestion; swap freely, but keep one owner per part.** Task IDs refer to the table in section 13.

```
   PART 2: Customer Experience  <-- TurnResult (view + reply) -->  PART 1: Conversation Brain
        (screens, voice, avatar)                                      (understand + decide + speak text)
                      \                                                    /
                       \--------- /api/turn, events, packs ---------------/
                                   PART 3: Platform and Business
                          (Docker gate, data, packs, payment, admin, ship)
```

### Part 1: Conversation Brain (owner: Hursun)
**Purpose:** understand what the customer said and decide what happens next.
**Includes:** number-word normaliser and lexicon (1.2), aliases, intents, slot filling and corrections (1.3), the flow engine from JSON (1.4), confidence, recovery and critical-slot confirmation (1.5), timers (1.6), language packs and reply templates (2.9), Sarvam STT (4.2), LLM extraction (4.3), Tamil/Thanglish only with a reviewer (4.4).
**Owns files:** `src/nlu/`, `src/flow/`, `packs/lang/`, `src/modules/llm/`, `src/modules/stt/sarvam*`, `tests/nlu/`, `tests/flow/`.
**Deliverable:** `engine.handleTurn(session, input) -> TurnResult`.
**Demoable alone:** type a sentence in a test or CLI and see the right slots, state, reply text and events, with no UI.
**Done when:** all table cases in 6.1 pass; a typed purchase finishes in both packs; two misses always give tappable options.
**Contract it exposes:** the `TurnResult` and event types in 5.6.

### Part 2: Customer Experience (owner: Shivang Kher)
**Purpose:** everything the customer sees and hears.
**Includes:** greeting and language buttons, subtitles, transcript, cards, editable chips, compare table, misheard screen, confirm, staff handoff (2.3, 2.4); drawn avatar and moods (2.5); browser speech in and out with mic-denied fallback (2.6); Sarvam TTS with lip-sync from audio level (4.1); the video (5.1); live link (5.4); LiveKit spike, 2 h cap (4.5).
**Owns files:** `src/app/` kiosk page and components, `src/modules/avatar/`, `src/modules/tts/`, `src/modules/stt/browser*`, styling, the video.
**Deliverable:** the kiosk UI, working on tablet-size Chrome.
**Demoable alone:** run it against a **stub `/api/turn`** returning canned `TurnResult` fixtures and click through the whole flow, with voice and typed input.
**Done when:** every screen in section 8 follows the selected language; the typed path completes a purchase with no mic; subtitles always show.
**Contract it consumes:** `TurnResult`; it never contains business logic or prices.

### Part 3: Platform and Business (owner: Sowrerajan N)
**Purpose:** everything around the conversation: running it, the data, the money, and shipping.
**Includes:** repo, Docker gate and clean-clone script (0.1, 0.2, 3.3); event bus, module registry, config loader, session store (1.1); catalog, CSV import and tools (1.7); both pack datasets, personas and upsell rules (2.1, 2.2); `/api/turn` wiring; demo payment QR, receipt and simulated sending (2.7); admin page (2.8); pack config switch (3.2); field interviews, deck, README and the final test (5.2, 5.3, 5.5).
**Owns files:** repo root (`Dockerfile`, `docker-compose.yml`, `.env.example`, `.gitignore`, `tenant.config.json`), `src/core/`, `src/modules/{catalog,payment,billing,notify,analytics}/`, `packs/vertical/`, `src/app/admin/`, `src/app/api/`, `scripts/`, `README.md`, the deck.
**Deliverable:** a clean-clone `docker compose up` that shows the real kiosk with no `.env`.
**Demoable alone:** the admin page shows sessions, conversion and drop-off from real or seeded events; changing one config value flips the pack.
**Done when:** the Docker gate passes on a second machine; events flow to the admin page; no keys are in the repo.
**Contracts it provides:** the event bus, the catalog tools (the only source of prices), and `/api/turn`.

### The three plug points (agree in the first hour, task 0.3)
1. **Brain <-> Platform:** `engine.handleTurn(...)` and the catalog tool signatures.
2. **Brain/Platform <-> Experience:** `TurnResult` (reply text, language, view model, events) over `/api/turn`.
3. **Everyone -> Admin:** the typed event bus.

Any change to `src/core/types.ts` needs a message to the other two before merging.

### Rough schedule per part
| When | Part 1: Brain | Part 2: Experience | Part 3: Platform |
|---|---|---|---|
| 28 Nov evening | types, fixtures | types, voice-list and mic tests | repo, Docker gate, types |
| 29 Nov morning | normaliser, slots, flow | screens on the stub engine | event bus, catalog, `/api/turn` |
| 29 Nov afternoon | recovery, timers, language packs | compare, misheard, avatar, browser speech | both packs, payment, receipt, admin |
| 29 Nov evening | integration fixes | swap stub for real engine, tablet pass | config switch, clean-clone test, **freeze 8 pm** |
| 30 Nov morning | Sarvam STT, LLM | Sarvam TTS + lip-sync, LiveKit spike | field interviews, deck |
| 30 Nov midday | real-user fixes | video, live link | README, final clean-clone test, **submit by 6 pm** |

### Together (all three)
The shared types (0.3), the first-hour tests (0.4), the first full run (3.1), the real-user test (4.6), and the final clean-clone test and submit (5.5).

### Sync points
| When | Check |
|---|---|
| 28 Nov, end of evening | Docker gate green; types agreed; everyone can run the repo |
| 29 Nov, 1 pm | First integration: Part 2 switches from the stub to the real engine; a typed ticket purchase works |
| 29 Nov, 6 pm | Clean-clone Docker test on a second machine |
| 29 Nov, 8 pm | **Keyless freeze.** Only bug fixes after this |
| 30 Nov, 9 am | Keyed tier starts; confirm the keys work |
| 30 Nov, 1 pm | Real-user test notes in; video recording begins |
| 30 Nov, 5 pm | Final clean-clone test; submit by 6 pm |

### Working agreements
- Small commits; if a change breaks the clean-clone test, fix or revert first.
- Each person reviews one other part daily: Part 1 reviews Part 3's packs, Part 2 reviews Part 1's reply templates on screen, Part 3 reviews Part 2's docs and compose touches.
- If a part finishes early: Part 1 helps Part 2 with Sarvam audio; Part 2 helps Part 3 with README and video; Part 3 helps Part 1 with fixtures and tests.
- Stuck for more than 45 minutes: say so, and cut by the order in section 23 rather than letting one part block the others.

## 14. Timeline (IST)

| Window | Plan |
|---|---|
| 28 Nov afternoon-evening | Approvals, Phase 0, first-hour tests |
| 29 Nov 9 am-1 pm | Phase 1 engine; kiosk shell in parallel |
| 29 Nov 1-6 pm | Phase 2 packs, UI, voice, checkout, admin |
| 29 Nov 6-8 pm | Phase 3 integration; clean-clone test; **keyless freeze** |
| 30 Nov 9 am-1 pm | Phase 4 keyed tier + real-user test |
| 30 Nov 1-6 pm | Phase 5 video, deck, README, submit |
| 30 Nov 6 pm-11:59 pm | Buffer only (bounce-back fixes) |

## 15. Acceptance tests

**Ticketing (hero), under two minutes:**
1. Tap mic, avatar greets in the chosen language.
2. "Do ticket chahiye, central station tak" -> destination and passengers filled; fare options appear.
3. Only the missing detail is asked (at most 3 questions). A correction updates the cards.
4. One add-on offered once; "nahi" is accepted.
5. Cart read back; only a clear yes continues; passengers and price confirmed on screen.
6. Demo payment -> receipt; phone optional, confirmed on screen.
7. Admin page shows the session and drop-offs.
8. Config switch -> same app runs `tv-retail`.

**TV retail:** "55 inch ka TV chahiye, budget pachas hazaar" -> 3 cards while speaking; "cricket"; "55 nahi, 50 inch"; "pehle do compare karo"; add-on; confirm; pay; bill.

**Safety paths (must work in both packs):** unclear input twice -> tappable options; "staff se baat karni hai" -> human call state; mic denied -> typed path completes the purchase; 8 s reprompt; 30 s reset wipes data.

**Test sentences:**
| Style | Sentence |
|---|---|
| English | I want a 55 inch TV under fifty thousand |
| Hindi | मुझे 55 इंच का टीवी चाहिए, बजट पचास हज़ार |
| Hinglish | 55 inch ka TV chahiye, budget pachas hazaar |
| Tamil (if enabled) | 55 இன்ச் டிவி வேணும், பட்ஜெட் ஐம்பதாயிரம் |
| Thanglish (if enabled) | 55 inch TV venum, budget fifty thousand kulla |

## 16. Testing

- **Unit:** normaliser, aliases, intents, slot corrections, confidence, timers (fake timers).
- **Flow:** table-driven walk of every state and global transition per pack.
- **Contract:** each provider's keyless default and its "key not set" path.
- **E2E (Playwright, typed path):** complete a purchase in both packs without a mic.
- **Docker:** `scripts/clean-clone-test.ps1` clones to a temp folder, deletes any `.env`, runs `docker compose up --build`, checks `http://localhost:3000` returns the kiosk markup (not a default page), then tears down.
- **Manual:** real Android tablet in Chrome over localhost or an HTTPS tunnel.

## 17. First-hour tests (28 Nov, demo laptop)

- [ ] List installed voices in Chrome and Edge; play a Hindi and a Tamil line.
- [ ] Speak 10 phrases per language; save raw transcripts as fixtures. Compare `hi-IN` vs `en-IN` for Hinglish.
- [ ] Optional: dictate the same phrases with Wispr Flow; note the script it writes.
- [ ] Deny the mic and go offline; confirm the typed path will still be able to finish a purchase.
- [ ] Docker: build and start from a fresh folder; confirm the daemon is running.
- [ ] Sarvam: confirm the current STT model name and a one-sentence round trip. LLM: confirm a JSON-schema call.

## 18. Video (3 minutes or less, YouTube)

| Time | Shows |
|---|---|
| 0:00-0:20 | The problem: counter queues, app-less and non-English users (one real quote) |
| 0:20-1:30 | Ticket purchase in Hinglish, voice end to end |
| 1:30-1:55 | A line in Hindi; misheard-input recovery; call for staff |
| 1:55-2:20 | Admin page |
| 2:20-2:45 | Config switch to `tv-retail`; one TV purchase |
| 2:45-3:00 | Roadmap (qsr, cinema), team |

Record on the keyed build. Label on screen anything that needs keys, and anything simulated (payment, WhatsApp/email).

## 19. Deck outline (text-first, 30 pages or less)

1. **Problem and solution:** people who can't or won't use an app face queues and language friction at counters. Show evidence below, labelled by confidence.
2. **Users and addressable market:** first-language speaker counts from Census 2011 (state which definition of "Hindi" is used; verify against the official tables). Offline TV share from IDC. Counter-ticketing volumes are **our estimates** unless sourced; say so.
3. **Dependencies and risks:** browser speech (needs internet; audio may go to the browser vendor), Sarvam (cost/availability), LLM (cost/availability), LiveKit (optional). **Fallback:** rules, typing and touch still complete the flow without any of them.
4. **Go-to-market (proposed):** one pilot counter or showroom for two weeks, then a small multi-site pilot against comparable sites without it. Plans, not results.
5. **Likely objection:** "nobody pays Rs 50,000 at a kiosk" -> holding the TV and calling a salesperson counts as success; tickets are low-value and familiar.
6. **Honesty slide:** what is simulated; targets are plans, not results; vendor claims are unaudited.
7. **Roadmap:** `qsr` (snacks/popcorn combos), `cinema`, `mall-wayfinding`, Bengali/Marathi, real payments, LiveKit avatar.

### Evidence log (confidence in brackets)
- Language preference: Google/Kantar deck, 98% of local-language users prefer regional content [dated, online-focused] ([source](https://thinkwithgoogle.com/_qs/documents/13326/App_and_website_localization_for_Indian_users.pdf)); 76% of Diwali shoppers prefer local-language ads, 2022 [survey via Statista] ([source](https://www.statista.com/statistics/1426554/india-indian-language-preference-in-advertisement-consumption/)).
- Offline TV: IDC 2024, 12.1 M smart TVs, offline +20%, online share 34% [most credible] ([India TV News](https://www.indiatvnews.com/technology/news/smart-tv-shipments-in-india-jumped-8-6-per-cent-in-2024-samsung-lg-lead-the-market-2025-05-15-990408)). **Conflicts:** Statista 2020 says about 80% online ([source](https://statista.com/statistics/1229733/india-television-market-by-purchase-channel)); Mordor says 59% online for 2025 ([source](https://www.mordorintelligence.com/industry-reports/india-smart-tv-and-ott-market)). Cite IDC and note estimates vary.
- Store influence: NielsenIQ 2019, 52% of TV shoppers visited a store; 76% of online researchers bought in-store ([source](https://nielseniq.com/global/en/insights/commentary/2019/the-tv-consumer-journey-in-india/)) [dated].
- Staff churn: about 96% annual shop-floor attrition (2013) ([source](https://www.business-standard.com/article/companies/staffers-on-retail-floor-dash-towards-the-exit-113021200544_1.html)) [old]; 70-80% estimate ([source](https://www.hrkatha.com/people/dialogue/retail-needs-to-offer-its-employees-a-career-to-stop-losing-people-lalit-kar-head-hr-reliance-retail/)) [estimate].
- Transport pain: Chennai ATVM failures lengthen counter queues ([DT Next](https://www.dtnext.in/amp/story/news/chennai/out-of-order-ticket-machines-make-queues-longer-at-central-station-852653)); elderly rely on counters ([DT Next](https://www.dtnext.in/news/city/install-ticket-vending-machines-near-platforms-station-in-egmore-passengers-797894)); Pune paper tickets removed ([FPJ](https://www.freepressjournal.in/pune/digital-or-nothing-pune-metro-passengers-senior-citizens-struggle-as-paper-tickets-vanish)) [local news, anecdotal].
- Competition: IRCTC AskDISHA 2.0 voice booking in English, Hindi, Hinglish, Gujarati ([Business Today](https://www.businesstoday.in/personal-finance/news/story/irctc-askdisha-2-ai-assistant-train-ticket-booking-refund-cancellation-478255-2025-05-29)) [apps/web, not counters].
- Kiosk/avatar results abroad: Yamada Denki about 20% sales lift ([BytePlus](https://www.byteplus.com/en/case-study/yamada-denki)) [vendor claim, unaudited].
- Voice-ordering failure risk: McDonald's ended its IBM test; analysts cited accuracy in the low-to-mid 80% range ([NBC](https://www.nbcnews.com/business/business-news/mcdonalds-end-ai-drive-test-ibm-rcna157603)).
- Speech accuracy: Sarvam-reported WER (see 7.2) ([docs](https://docs.sarvam.ai/api-reference-docs/models/saarika)) [vendor-reported].
- **Gap:** no independent evidence of in-store language barriers; close it with field interviews (section 21).

## 20. Approval and working agreements

- [ ] Shivang Kher   - [ ] Sowrerajan N   - [ ] Hursun
- Approving = the scope, the three tiers, the schedule and the cut order.
- Small commits; main always passes the Docker gate. If a change breaks the clean-clone test, fix or revert before anything else.
- Dictating prompts with Wispr Flow is encouraged, not required.

## 21. Field validation (do once, 30 minutes)

Ask 3-5 counter staff, showroom owners or regular users:
1. How often do customers leave without buying or get stuck because of language or app use?
2. What do they ask most (the top 3 questions)?
3. Would they use a voice kiosk? What would make them stop?
4. What do you wish it did? What must it never do?
5. What is a fair price for something like this?
Record one usable quote for the video and deck.

## 22. Risks and fallbacks

| Risk | Fallback |
|---|---|
| Browser speech weak on code-mixed speech or noise | Aliases, confirmations, typed box, tap options |
| Reviewer has no mic or an unsupported browser | Typed box + sample sentences; Chrome documented |
| No Hindi/Tamil voice installed | Subtitles always on |
| Place/product names misheard | Alias lists; options on 2 misses |
| Mic needs HTTPS or localhost | Demo on localhost; live link only over HTTPS |
| Keys abused on a public link | Server-side only, rate limit, daily cap |
| Sarvam model/API differs from docs | Adapter behind interface; fall back to browser speech |
| Docker fails on a clean machine | Clean-clone test at end of each day |
| Two packs plus keyed tier is too much | Cut order below |
| Evidence gaps challenged | Label as estimates; show field quote; stress the human-handoff design |

## 23. Cut order (if behind)

1. LiveKit tier
2. Pack extras (compare/upsell polish in the second pack)
3. LLM adapter
4. Tamil and Thanglish
5. Admin toggles and unanswered-questions list
6. Avatar moods, Sarvam STT (keep Sarvam TTS if it is working)

**Never cut:** keyless Docker start, the typed/tap path completing a purchase, one complete voice flow in Chrome, staff handoff, the 8 s/30 s timers.

## 24. Open items

- [ ] Open "How builds are evaluated" on the dashboard and adjust effort to the criteria.
- [ ] Confirm lane owners (A brain, B screen + speech, C data/checkout/ship).
- [ ] Name a Tamil-speaking reviewer, or drop Tamil/Thanglish.
- [ ] Confirm the current Sarvam STT model and the LLM provider/model to use.
- [ ] Decide whether to host a live link (and where, with HTTPS).
- [ ] Choose the avatar plugin vendor only if the LiveKit spike goes ahead.
- [ ] Pick the LLM provider and model (`LLM_PROVIDER`, `LLM_MODEL`).
- [ ] Verify the items marked (verify) in section 5a against current Sarvam and LiveKit docs before coding Tier 1 and Tier 2.
- [ ] Decide where the Tier 2 agent worker is hosted for a live link (needs a long-running container host).
- [ ] Add the provider resolver, config schema and mode tests (section 5a.6 and 5a.7) as Part 3 tasks.
