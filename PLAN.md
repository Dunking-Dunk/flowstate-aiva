# Flowstate AIVA: Round 2 plan, organised by tier

Team: Shivang Kher, Sowrerajan N, Hursun (collaborator invited, no part yet: Dharnish1134). Written 28 Nov 2026 (IST).
Repo: https://github.com/Dunking-Dunk/flowstate-aiva (private until submission).
Status: scaffold pushed (Next.js shell, shared contract, Docker files, stub engine). Everything else below is still to build.

Legend: **(verify)** = not confirmed against current vendor docs or sources. Part 1 = Conversation Brain (Hursun), Part 2 = Customer Experience (Shivang Kher), Part 3 = Platform and Business (Sowrerajan N).

## How to read this plan

| Chapter | What it holds |
|---|---|
| 1 | At a glance: product, decisions, glossary |
| 2 | Rules from the dashboard (the gate) |
| 3 | Product scope: flow, behavior rules, packs |
| 4 | Shared foundations: contract, modules, config reference, repo, Docker, tier matrix, mode resolution |
| **5** | **Tier 0: no keys** (graded start) |
| **6** | **Tier 1: Sarvam and LLM keys** (same container) |
| **7** | **Tier 2: LiveKit agent and avatar plugin** (stretch) |
| 8 | Admin dashboard: consolidated spec across tiers |
| 9 | Delivery: schedule, work split, cut order, working agreements |
| 10 | Submission: video, deck, evidence, field validation |
| 11 | Risks, open items, approval |

Each tier chapter covers the same eight things: goal, stack, **speech-to-speech**, **agent (brain)**, **LLM**, **avatar**, **admin and config**, work items and tests.

---

# 1. At a glance

**Product:** a voice-first **counter assistant** for people who can't or won't use an app. It speaks the customer's language, fills the details, shows options, confirms, takes a simulated payment, and hands off to staff on request. One engine, many packs.

**Phase 1 packs:** `ticketing` (metro/monument counter, hero for the video) and `tv-retail`. Restaurant/snacks (`qsr`), cinema and mall-wayfinding are roadmap items in the deck only.

**Theme:** Everyday access for all (alt: Public infrastructure and civic services).

## Decisions locked

| Decision | Choice |
|---|---|
| Stack | Next.js 15 + React 19 + TypeScript + Tailwind 3 + XState 5 + Zod 4, one web container |
| Default path | **Tier 0 keyless**: Chrome speech, browser voice, typed box, rule parser, drawn avatar |
| Keys the team has | Sarvam (STT/TTS), an LLM key, LiveKit Cloud |
| Tier 1 | Sarvam speech and an LLM, in the same container |
| Tier 2 | LiveKit agent worker and optional avatar plugin, separate service, Compose profile `voice` |
| Deadline | **30 Nov 11:59 pm**; submit target **30 Nov by 6 pm** |
| Languages | Must: English, Hinglish, Hindi. Tamil and Thanglish only with a reviewer. Roadmap: Bengali, Marathi |

## Glossary (so "agent" is unambiguous)

- **Agent / assistant:** what the customer experiences: a talking avatar that sells.
- **Brain (engine):** our flow engine plus parser (`apps/web/src/{nlu,flow,engine}`). Decides what happens next. Runs in every tier.
- **LLM:** an optional model used only to help *understand* an utterance when the rules are unsure. It never states prices, fares or specs.
- **LiveKit agent worker:** the Tier 2 Python service that carries real-time audio. It calls the brain; it is not a second brain.
- **Speech-to-speech (S2S):** customer speech in, spoken reply out, end to end.

---

# 2. Rules from the dashboard (the gate)

Read from the Build for Bharat dashboard on 28 Nov. Authoritative over earlier notes.

1. **No common problem statement.** Any idea fitting one of five themes. (Earlier team notes assumed a shared statement; that was wrong.)
2. Public GitHub repo; `docker-compose.yml`; app on a mapped port (`3000:3000`) showing **our app**, not a default page.
3. App must **start and show its main screen with no secret keys and no `.env`.** A feature needing a key may show "key not set."
4. `.env.example` lists every variable with placeholders. No real keys committed.
5. About 300+ lines of own code, written during the hackathon.
6. Video: YouTube only (public or unlisted), 3 minutes or less. Vimeo/Drive rejected.
7. Deck: PDF, at most 30 pages and 10 MB; **only text is read.** Cover problem and solution, addressable market, third-party dependencies with cost/availability risks, go-to-market.
8. Live link optional: public URL, same prototype as the repo, stays reachable during evaluation, we host it, no login.
9. Submit is **final**. Links and deck are checked within about a minute. Failures bounce to draft (email); once verified it can't change. An unsubmitted draft auto-submits at the deadline.
10. Repo public until Round 2 results (or Round 3 end if shortlisted).
11. Round 3 continues the same idea.
12. Wispr Flow encouraged, not required for Round 2.
13. **Judging criteria not on the page.** A "How builds are evaluated" button exists. **Open item: read it.**

---

# 3. Product scope

## 3.1 Users
- Customers aged 25-60, many preferring Hindi or regional languages, many code-mixing ("55 inch ka TV chahiye, budget pachas hazaar").
- Operators (store or station managers): see how it is doing, switch features on and off, change what the assistant says and shows, handle problems.

## 3.2 Flow (both packs)
`IDLE -> DISCOVER -> BROWSE -> COMPARE (optional) -> UPSELL -> CONFIRM -> PAY -> BILL -> END`
Global transitions from any state: `STAFF` (human handoff), `RESTART`, `RECOVERY`, `TIMEOUT`.

## 3.3 Behavior rules (never bend, every tier)
- Prices, fares and specs come **only** from the catalog. Nothing invents them, including an LLM.
- Replies: 2 sentences or fewer, in the customer's language, in the pack persona.
- At most 3 discovery questions; skip slots already filled.
- Price, quantity and phone are confirmed by voice **and** on screen.
- Low confidence (0.7, configurable), a missing or odd value, or an ambiguous slot: ask "did you mean...?". After 2 misses: tappable options.
- Reprompt after 8 s of silence; reset and wipe the session after 30 s.
- Staff handoff at every step. Subtitles always visible.

## 3.4 Pack: `ticketing` (hero)
- Fictional operator "Demo City Metro" and "Demo Heritage Fort". Stations, fares and names are **invented demo data**, labelled as such. Never present them as a real operator's fares.
- Slots: `destination` (or `entry_type`), `date_time` (now/today/tomorrow), `passengers` (count and type, critical).
- Catalog: about 15 stations or entry types with fares. Upsell (one, never repeated): return ticket, day pass or audio guide. Aliases for nicknames and mispronunciations.

## 3.5 Pack: `tv-retail`
- Slots: `size` (inches), `budget` (INR), `use_case`. Catalog: 15 invented demo TVs.
- Browse: every partial transcript re-runs `search_products()`; 3 cards re-render live. Compare: "pehle do compare karo" gives a table, a 2-sentence summary with a plain reason, and a cheaper option. Upsell: wall mount or soundbar.
- "Hold this TV and call a salesperson" counts as success.

## 3.6 Roadmap (deck only)
`qsr` (menu tiles, quantity, combos such as popcorn and a drink), `cinema` (movie, showtime, count, auto "best available" seats, snacks upsell), `mall-wayfinding` (information flow, no cart). Seat maps are out of scope.

---

# 4. Shared foundations

## 4.1 The tier rule
- **Tier 0 always works.** No keys, no extra services. Higher tiers only add.
- **Any keyed feature falls back one step down automatically** (no key, bad key, timeout, offline), never to an error screen.
- The UI always shows the active mode and **never** shows key values.
- `docker compose up` = Tier 0 (plus Tier 1 if keys are in `.env`). `docker compose --profile voice up` adds the Tier 2 agent.

## 4.2 Coverage matrix: what each capability does in each tier

| Capability | Tier 0: no keys | Tier 1: Sarvam and/or LLM | Tier 2: LiveKit agent | If the keyed part fails |
|---|---|---|---|---|
| Speech in | Chrome recognition, typed, tap | Sarvam STT via `/api/stt` | LiveKit pipeline (VAD, turn detection, Sarvam STT) | T2 -> T1 -> browser -> typed |
| Voice out | Browser voice + subtitles | Sarvam Bulbul via `/api/tts` | Agent speaks Sarvam TTS in the room | T2 -> T1 -> browser -> subtitles |
| Understanding | Rule parser | Rules, then LLM when unsure | Same brain | LLM error -> rules only |
| Reply wording | Pack templates | Same; optional LLM rephrase (off) | Same | Templates |
| Avatar | Drawn SVG, timer mouth | Drawn SVG, mouth from audio level | Vendor avatar plugin (optional) | Drawn avatar |
| Turn-taking, barge-in | Tap to talk, 8 s reprompt | Tap to talk, tap to interrupt | VAD, turn detection, interruption | Tap to talk |
| Catalog, prices | Catalog tools | Same | Agent calls same tools over HTTP | n/a |
| Flow engine | XState in web app | Same | Same (agent calls `/api/turn`) | n/a |
| Payment, bill, notify | Demo QR, printable, simulated | Same | Same | n/a |
| Admin | Overview, funnel, sessions, toggles | + provider status, config editor, unanswered list | + agent status, latency | n/a |
| Typed and tap input | Works | Works | Works, bypasses the agent | n/a |

## 4.3 Shared contract (`apps/web/src/core/types.ts`)
`TurnInput` (session, lang, source, text, confidence, tap, partial), `TurnResult` (reply of 2 sentences or fewer, `ViewModel`, events), `BusEvent`, `Session`, `SlotValue`, `ViewModel` (state, up to 3 cards, chips, cart, total, options, compare, banner, payment QR). `TurnInput.system` (`idle_8s`, `idle_30s`) carries the idle-timer events from the screen to the brain. **Ports** (`apps/web/src/core/ports.ts`): `CatalogPort`, `PaymentPort`, `NotifyPort`, `SessionStore`, what the brain needs from the platform; the brain receives them by injection and never imports platform code. **Changing any contract file needs a message to the other owners before merging.**

## 4.4 Provider interfaces (`src/core/providers.ts`), each with a keyless default
`STTProvider`, `TTSProvider`, `LLMProvider` (understanding only), `AvatarModule`, `PaymentModule` (demo only), `NotificationModule` (simulated). Each reports `available()` as `true`, `false` or `"key_not_set"`.

## 4.5 Modules and events
- Every module exports a manifest `{ id, version, type, configSchema (Zod), dependsOn }`. The registry validates at boot and loads the modules enabled in `tenant.config.json`.
- Events: `speech.partial`, `slot.filled`, `slot.corrected`, `cart.updated`, `recovery.options_shown`, `handoff.requested`, `order.created`, `payment.success`, `bill.sent` (simulated), `session.closed`; later `module.degraded`. Each carries `session_id`, `ts`, `pack`, `lang`. Subscribers: analytics, JSONL logger, UI.

## 4.6 Configuration reference: what can be controlled, by whom, when it applies

| Layer | Where | What it controls | Who changes it | Applies |
|---|---|---|---|---|
| Tenant config | `tenant.config.json` | Active pack, languages offered, thresholds (STT confidence 0.7, reprompt 8 s, reset 30 s, max 3 questions), module toggles | Developer (file), manager (admin, Tier 1+) | Next session |
| Module toggle | `modules.<id>.enabled` | `true` = require, `false` = force off, `"auto"` = on when its key is present (keyed modules default to `"auto"`) | Manager in admin | Next session |
| Vertical pack | `packs/vertical/<id>/` | `flow.json` (states, required and critical slots), catalog, `persona.json` (name, tone, greeting per language, max sentences), `upsell.json` (rules, never repeat), `visual.json` (template, card count up to 3, compare columns, labels, branding) | Developer; persona, upsell and visual editable in admin (Tier 1+) | Next session |
| Language pack | `packs/lang/<code>.json` | UI strings, reply templates, number lexicon, aliases, STT locale, TTS voice hints | Developer | On restart |
| Emotion mapping | `tenant.config.json` | Emotion to behavior (confused: simpler reply; frustrated: offer staff), TTS pace | Developer | Next session |
| Secrets | `.env` | API keys only | Operator, never committed | On restart |
| **Runtime overrides** | `data/config.override.json` | Edits made in the admin config editor, merged over the files above | Manager in admin | Next session |

Rules:
- A Zod schema (`apps/web/src/core/config.ts`) validates the whole configuration at startup and on every admin save, so a bad value fails loudly or is rejected.
- Admin edits **never write to the repo files**. They go to `data/config.override.json` (a mounted volume), so a clean clone is never changed and a reset is "delete the file".
- Subtitles are not configurable off (a safety net). Reply length is capped at 2 sentences in code.
- If `ADMIN_PIN` is set, admin writes require it. **On any public link `ADMIN_PIN` must be set.** With it unset, admin is read-write in local demo mode with a visible banner.

## 4.7 How the app picks a mode
- Keyed modules default to `"auto"`. An empty or whitespace key counts as **not set** (Compose passes empty strings).
- Per-capability status (`stt`, `tts`, `nlu`, `agent`): `ok`, `key_not_set` (required or half-configured but missing keys), `disabled`.
- Tier summary: 0 if nothing keyed is active, 1 if Sarvam or the LLM is active, 2 if the LiveKit agent is configured and reachable.
- `/api/health` returns the capabilities and **never** key values. The kiosk and admin show the mode and any `key_not_set` notice.
- Runtime failure of a keyed call falls back for that turn and is logged.

## 4.8 Env vars by tier

| Tier | Variables (all optional, all empty by default) |
|---|---|
| 0 | none (`ADMIN_PIN` optional) |
| 1 | `SARVAM_API_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` |
| 2 | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `ENGINE_URL` (agent only), avatar vendor key if used |

## 4.9 Repo layout (current)
```
docker-compose.yml  tenant.config.json  .env.example  README.md  PLAN.md   (root stays clean)
packs/lang/*.json   packs/vertical/{ticketing,tv-retail}/*                 data only
services/agent/     Tier 2 LiveKit agent worker (own Dockerfile, Compose profile "voice")
scripts/            clean-clone-test.ps1
data/               events.jsonl, config.override.json (git-ignored)
apps/web/           the Next.js app
  Dockerfile  package.json  next.config.mjs  tailwind.config.ts  tsconfig.json
  src/app/          kiosk (/), admin (/admin), api (/api/turn, /api/health, /api/stt, /api/tts, /api/livekit-token, /api/config)
  src/components/   kiosk UI (Part 2)
  src/engine/ src/nlu/ src/flow/   brain (Part 1)
  src/core/         types, providers, module manifest, event bus, paths, config
  src/modules/      stt, tts, llm, avatar, emotion, catalog, payment, billing, notify, analytics, admin
  tests/
```

## 4.10 Docker (the gate)
- `apps/web/Dockerfile`: multi-stage, pinned `node:22-alpine`, lockfile committed, standalone output, `HOSTNAME=0.0.0.0`, runtime paths via `PACKS_DIR`, `TENANT_CONFIG`, `DATA_DIR`.
- `docker-compose.yml` at the root builds with the repo root as context (so the image can copy `packs/` and `tenant.config.json`), maps `3000:3000`, mounts `./data`, passes keys as `${VAR:-}` (empty by default), has a healthcheck on `/api/health`.
- Tier 2 service (added under a profile so plain `docker compose up` never starts it):
```yaml
  agent:
    profiles: ["voice"]
    build: ./services/agent
    environment:
      ENGINE_URL: http://app:3000
      LIVEKIT_URL: ${LIVEKIT_URL:-}
      LIVEKIT_API_KEY: ${LIVEKIT_API_KEY:-}
      LIVEKIT_API_SECRET: ${LIVEKIT_API_SECRET:-}
      SARVAM_API_KEY: ${SARVAM_API_KEY:-}
```
- `.gitattributes` forces LF so Windows checkouts don't break the build.

---

# 5. TIER 0: no keys (graded start, never cut)

## 5.1 Goal and "works when"
A reviewer runs `docker compose up` on a clean clone with no `.env` and finishes a purchase by speaking in Chrome, or by typing and tapping if the mic or recognition is unavailable.

## 5.2 Stack
Next.js 15, React 19, TypeScript, Tailwind 3, XState 5, Zod 4, Vitest, `node:22-alpine`. Chrome Web Speech API, browser `speechSynthesis`, SVG avatar, in-memory sessions plus `data/events.jsonl`.

## 5.3 Speech-to-speech (browser, half-duplex)
1. Customer taps the mic (no face detection). Mic off while the assistant speaks; "tap to interrupt" is a should.
2. `webkitSpeechRecognition` with `lang` from the language button (`en-IN`, `hi-IN`, `ta-IN`), `interimResults = true`. Partials emit `speech.partial` and drive live BROWSE search. Test `hi-IN` vs `en-IN` for Hinglish in the first hour.
3. Final transcript (with confidence if the browser gives one) goes to `/api/turn`.
4. Brain returns reply text, view model and events.
5. Browser `speechSynthesis` speaks the reply in a matching voice; subtitles always show. If no matching voice is installed, subtitles only.
6. If the mic is denied, recognition is unsupported (for example Brave **(verify)**) or offline, the typed box and tap options take over automatically.
- Needs Chrome on `localhost` or HTTPS. Browser speech may send audio to the browser vendor, so it needs internet; typing and tapping do not.

## 5.4 Agent (the brain): understanding and behavior
**Pipeline per utterance:** normalise text -> aliases -> number words -> intent -> fill or correct slots -> confidence -> flow event -> reply from template.
- **Normaliser:** accepts Latin letters, Devanagari, Tamil script and native digits; per-language lexicon (units, tens, hundreds, thousand, lakh, "dedh", "dhai"); compound forms such as Tamil `ஐம்பதாயிரம்` (50,000), Hindi `pachas hazaar`, "50k". Test cases: `pachpan inch` -> 55; `पचास हज़ार` -> 50000; `dhai sau` -> 250; `55 inch ka TV, budget fifty thousand` -> size 55, budget 50000; `55 nahi, 50 inch` -> `slot.corrected` size 50. Grow the lexicon from the saved transcripts.
- **Intents:** `inform`, `affirm`, `deny`, `compare`, `choose`, `ask_price`, `staff`, `restart`, `repeat`, `unknown`. "Only a clear yes continues" at CONFIRM.
- **Confidence and recovery:** score = min(STT confidence if present, parser confidence); if the browser gives none or an odd value, rely on parser checks (in range, matches catalog, no contradiction). Below threshold or ambiguous -> "Did you mean X?" with yes/no; `misses >= 2` -> tappable options; critical slots always get explicit voice and on-screen confirmation.
- **Persona and replies:** pack templates per language, 2 sentences or fewer.
- **Emotion (light):** keywords, repetition and speech rate give `calm | confused | excited | frustrated`. Effects: avatar expression and simpler replies when confused; offer staff when frustrated.
- **LLM:** none in Tier 0.

## 5.5 Avatar
Drawn SVG face with moods (listening, speaking, sorry, happy). The mouth is driven by a timer while the browser speaks. Implements `AvatarModule`, so other avatars can plug in later.

## 5.6 Kiosk screens (Part 2)
Every screen follows the selected language and works on a tablet in landscape and portrait; touch targets at least 48 px.
1. Greeting: language buttons, big "Tap to speak", staff button, privacy line.
2. Speak and browse: subtitles, listening indicator, live transcript, 3 cards, editable chips, start over, typed box, sample-sentence chips.
3. Compare (`tv-retail`): table, plain reason, cheaper option, choose buttons.
4. Misheard: what was heard, tappable options, call staff.
5. Add-on and confirm: one add-on, remove it, total, yes or no, "hold and call staff."
6. Pay: **"DEMO: no money is taken"** QR, simulate success, back.
7. Bill: optional masked phone (voice or keypad, confirmed on screen), change, skip, print; sending shown as simulated.
8. Timers: 8 s reprompt banner; 30 s reset with a visible countdown near the end.

## 5.7 Checkout and data
- Payment: demo QR string that cannot take money; "simulate success" emits `payment.success`. Razorpay UPI QR works only in live mode **(verify)**, so it is out of scope.
- Receipt: printable HTML with sample GST fields. Notifications: simulated, and the UI says so.
- Storage: in-memory sessions plus `data/events.jsonl`; phone numbers masked (keep last 2 digits); the 30 s reset wipes the session object.

## 5.8 Admin and config in Tier 0
**Pages (Must):** Overview (sessions, conversion = orders / sessions, handoffs), Funnel (drop-off by flow state), Sessions (recent list with state, language, outcome).
**Controls (Should):** module toggles for keyless modules, applied on the next session; read-only view of the active configuration.
**Config:** edited as files by a developer (`tenant.config.json`, packs). No in-app editor yet.

## 5.9 Work items (Tier 0)
| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| 0.1 | Repo init, Next.js, Tailwind, TS, lockfile | 3 | 1 | Done (pushed) |
| 0.2 | Dockerfile, compose, `.env.example`, `.gitignore` | 3 | 1 | **Clean-clone `docker compose up` shows the real kiosk, no `.env`** |
| 0.3 | Shared types, events, provider interfaces | all | 1 | Done in scaffold; reviewed by all three |
| 0.4a | Brain first-hour tests: speak 10 phrases per language, save transcripts as fixtures | 1 | 1 | Fixtures committed |
| 0.4b | Voice first-hour tests: installed voices, mic permission, `hi-IN` vs `en-IN` for Hinglish | 2 | 1 | Findings noted in the README |
| 1.0 | In-memory mocks of every port (catalog, payment, notify, session store) and a typed-sentence test harness | 1 | 2 | Engine runs and is tested with no Part 3 code |
| 2.0 | Stub mode (`ENGINE_MODE=stub`) with one canned `TurnResult` fixture per flow state | 2 | 1 | The whole UI renders with no engine |
| 1.1 | Event bus, module registry, config loader and Zod schema, real `SessionStore`, JSONL logger | 3 | 3 | Bad config fails loudly |
| 1.1b | Seed-events script that writes a sample `events.jsonl` | 3 | 1 | Admin can be built with no engine |
| 1.2 | Normaliser and lexicon (en, hi, hinglish) | 1 | 3 | All cases in 5.4 pass |
| 1.3 | Aliases, intents, slot filler, corrections | 1 | 3 | "55 nahi, 50 inch" updates the slot |
| 1.4 | Flow builder from `flow.json` (XState), guards, max 3 questions | 1 | 3 | Flow tests walk IDLE -> END |
| 1.5 | Confidence, recovery, critical-slot confirmation | 1 | 2 | 2 misses give options |
| 1.6 | Idle handling: respond to the `idle_8s` and `idle_30s` system inputs (reprompt, reset) | 1 | 1 | Engine tests with system inputs |
| 1.7 | Catalog module, CSV import, search/compare/cart tools | 3 | 3 | Output only from the catalog |
| 2.1a | `ticketing` catalog data (stations, fares) behind the catalog port | 3 | 1 | Catalog tools return fares |
| 2.1b | `ticketing` flow, persona, upsell rules, aliases | 1 | 2 | Typed ticket purchase works (against the mock catalog until integration) |
| 2.2a | `tv-retail` catalog data (15 TVs) | 3 | 1 | Search and compare return TVs |
| 2.2b | `tv-retail` flow, persona, upsell rules, aliases | 1 | 2 | Typed TV purchase works |
| 2.3 | Kiosk screens (greeting, browse, cards, chips, cart) | 2 | 5 | Matches 5.6 |
| 2.4 | Compare, misheard, confirm, staff handoff screens | 2 | 3 | Safety paths demoable |
| 2.5 | Drawn avatar and moods | 2 | 2 | Mouth follows speaking state |
| 2.6 | Browser STT/TTS wrappers, mic-denied fallback | 2 | 3 | Voice works in Chrome; typed fallback works |
| 2.6b | Idle clock: 8 s and 30 s timers, countdown banner, sends `idle_8s` and `idle_30s` system turns | 2 | 1 | Reprompt and reset visible on screen |
| 2.7 | Payment, receipt data and notification modules (demo QR, receipt, simulated send) | 3 | 3 | Ports return a demo QR and a receipt |
| 2.7b | Pay and Bill screens (QR view, receipt view, phone entry) | 2 | 2 | Screens render from the view model |
| 2.8 | Admin: Overview, Funnel, Sessions (built against seeded events) | 3 | 3 | Reads `events.jsonl` |
| 2.9 | Language packs: hi and hinglish strings, templates | 1 | 3 | Screens follow the language |
| 3.1 | First full run, typed and voice, both packs | all | 2 | Acceptance tests (5.10) pass |
| 3.2 | Config switch between packs | 3 | 1 | One value flips the pack |
| 3.3 | Clean-clone Docker test on a second machine | 3 | 1 | Passes |
| 3.4 | Provider resolver, tri-state toggles, `/api/health` capabilities, mode unit tests | 3 | 3 | All combinations in 7.9 and 6.8 pass |

**Keyless freeze: 29 Nov about 8 pm.**

## 5.10 Acceptance tests (Tier 0)
**Ticketing (hero), under two minutes:**
1. Tap the mic; the avatar greets in the chosen language.
2. "Do ticket chahiye, central station tak" fills destination and passengers; fare options appear.
3. Only the missing detail is asked (at most 3 questions). A correction updates the cards.
4. One add-on offered once; "nahi" accepted.
5. Cart read back; only a clear yes continues; passengers and price confirmed on screen.
6. Demo payment, then receipt; phone optional and confirmed on screen.
7. Admin shows the session and drop-offs.
8. Config switch runs `tv-retail`.

**TV retail:** "55 inch ka TV chahiye, budget pachas hazaar", 3 cards while speaking; "cricket"; "55 nahi, 50 inch"; "pehle do compare karo"; add-on; confirm; pay; bill.

**Safety paths (both packs):** unclear input twice gives tappable options; "staff se baat karni hai" gives the human-call state; mic denied and typed path completes the purchase; 8 s reprompt; 30 s reset wipes data.

**Test sentences:**
| Style | Sentence |
|---|---|
| English | I want a 55 inch TV under fifty thousand |
| Hindi | मुझे 55 इंच का टीवी चाहिए, बजट पचास हज़ार |
| Hinglish | 55 inch ka TV chahiye, budget pachas hazaar |
| Tamil (if enabled) | 55 இன்ச் டிவி வேணும், பட்ஜெட் ஐம்பதாயிரம் |
| Thanglish (if enabled) | 55 inch TV venum, budget fifty thousand kulla |

**Tests:** unit (normaliser, aliases, intents, corrections, confidence, timers), flow (table-driven per pack), E2E typed path with Playwright, and `scripts/clean-clone-test.ps1` (clone, delete `.env`, `docker compose up --build`, check the kiosk markup on :3000, tear down).

---

# 6. TIER 1: Sarvam and LLM keys (same container)

## 6.1 Goal and "works when"
With keys in `.env`, speech in and out use Sarvam, and the LLM helps understand odd phrasing. **Without or with bad keys, everything silently falls back to Tier 0.** Used for the video and the live link.

## 6.2 Stack and services
No new containers. Services used: Sarvam speech-to-text, Sarvam text-to-speech, one LLM provider.
- Server routes in Next.js: `/api/stt`, `/api/tts`. Sarvam REST with the `api-subscription-key` header **(verify)**. STT model: Saaras v4 with `mode="transcribe"`; Saarika v2.5 is documented as deprecated **(verify)**.
- Browser: `MediaRecorder` (webm/opus) to capture audio **(verify Sarvam accepted formats, convert if needed)**; Web Audio `AnalyserNode` for lip-sync.
- LLM: provider SDK behind `LLMProvider`; model id from `LLM_MODEL`; JSON-schema constrained output.
- Cost: both are billed per use. Keys stay server-side; rate limit and daily cap on any public link.

## 6.3 Speech-to-speech (Sarvam, push-to-talk)
1. Tap to talk; `MediaRecorder` captures until tap-stop or a silence threshold (energy threshold configurable).
2. Audio posted to `/api/stt` -> Sarvam STT (language from the button; code-mixed handled by the model **(verify Hinglish quality)**) -> text and confidence.
3. Text to `/api/turn` -> brain -> reply.
4. Reply posted to `/api/tts` -> Sarvam Bulbul audio (voice and language from the language pack; `pace` from the emotion state, **verify parameters**).
5. Audio plays in the browser; lip-sync reads its amplitude; subtitles show.
6. Latency target: about 1.5 s from end of speech to first audio **(measure)**. Cache pre-rendered audio for greeting, reprompt and confirmations to save time.
7. **Fallback:** if `/api/stt` or `/api/tts` fails or exceeds about 3 s, that turn uses browser speech (and subtitles).
- Known limits: vendor-reported word error about 18% across 11 languages, about 8% English, about 12% Hindi on Sarvam's own benchmark, with no code-mixed figure found ([docs](https://docs.sarvam.ai/api-reference-docs/models/saarika)). Expect mishearing; keep confirmations.

## 6.4 LLM
- **Role:** understanding only. Called when the rule parser is unsure; input is the utterance, pack slot schema and current state; output is JSON-schema constrained `{ slots, confidence }`.
- **Never** produces prices, fares or specs. Post-check: any price-like value in LLM output that is not from the catalog is dropped.
- **Privacy:** no phone numbers or payment details are sent. In the phone-capture state the rules handle digits and the LLM is not called.
- Optional rephrase of replies behind a flag, **off by default**; replies stay template-driven and at most 2 sentences.
- Timeout about 3 s; on failure, rules only. Cache identical requests. Count calls and tokens for the admin usage panel.

## 6.5 Agent (the brain) changes in Tier 1
Same engine. Additions: LLM fallback in the slot filler; emotion state also sets TTS pace; Sarvam confidence feeds the same recovery logic; Tamil and Thanglish packs only with a reviewer.

## 6.6 Avatar
Same drawn avatar. The mouth is now driven by real audio amplitude from the Bulbul audio, and expression comes from the emotion state.

## 6.7 Admin and config in Tier 1 (adds to Tier 0)
- **Providers panel (Must):** live status per capability (stt, tts, nlu): which provider is active, `key_not_set` or `disabled`, last error, a "test connection" button. Never shows key values.
- **Toggles:** keyed modules `true` / `false` / `auto`, applied on the next session.
- **Config editor (Should):** form with Zod validation for persona (name, tone, greeting per language), thresholds, upsell on/off, visual template and card count, languages offered, active pack. Saves to `data/config.override.json`; "reset to defaults" deletes it.
- **Unanswered utterances (Should):** list of unrecognised or low-confidence phrases with language, so the team can add aliases and lexicon entries.
- **LLM usage (Later):** calls, tokens, fallbacks to rules.
- **Config access:** admin writes require `ADMIN_PIN` when it is set (mandatory on the public link).

## 6.8 Work items (Tier 1)
| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| 4.1 | `/api/tts`, `SarvamTTS`, lip-sync from audio level | 2 | 3 | Audio plays; no key gives browser voice |
| 4.2 | `/api/stt`, `SarvamSTT`, browser recorder (verify current model and formats) | 2 | 3 | Hinglish test sentence transcribed; fallback intact |
| 4.3 | `LlmNLU` (rules first, schema output, price post-check, PII-safe) | 1 | 2 | Never emits prices; falls back without a key |
| 4.4 | Tamil and Thanglish pack (**only with a reviewer**) | 1 | 3 | Reviewer signs off |
| 4.6 | Real-user test: 2 to 3 people finish unaided; collect one quote | all | 2 | Notes saved; fixes made |
| 4.7 | Admin providers panel and config editor with overrides | 3 | 4 | Edits persist in `config.override.json`; bad values rejected |
| 4.8 | Unanswered-utterances list | 3 | 1 | Low-confidence phrases listed |
| 4.9a | Voice runtime fallback (about 3 s) to browser speech | 2 | 1 | A bad Sarvam key never shows an error screen |
| 4.9b | LLM timeout and fallback to rules; emit `module.degraded` | 1 | 1 | A bad LLM key never changes the flow |

## 6.9 Acceptance tests (Tier 1)
Run the Tier 0 acceptance test in each mode: **M1** Sarvam only, **M2** LLM only, **M3** both, **M5** a bad or expired key (feature falls back, a notice shows, no error screen). Also confirm that prices come only from the catalog when the LLM is on.

---

# 7. TIER 2: LiveKit agent and avatar plugin (stretch, never on the default start)

## 7.1 Goal and "works when"
Full-duplex, low-latency speech-to-speech through a LiveKit room, optionally with a photoreal avatar. **Gated by a 2-hour spike.** If the spike fails, drop Tier 2 and keep Tiers 0 and 1. Plain `docker compose up` never starts it.

## 7.2 Services (each needs code or configuration)
1. **LiveKit server** (Cloud is fastest; self-host possible). Holds rooms and relays media.
2. **Token endpoint** `/api/livekit-token` in our Next.js app: signs a short-lived join token with `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (`livekit-server-sdk`). Returns "key not set" with no keys.
3. **Agent worker** `services/agent` (Python, LiveKit Agents): registers with the server, is dispatched to a room when a customer joins, runs the voice pipeline. Plugins: Silero VAD, a turn detector, Sarvam STT and TTS **(verify a Sarvam plugin exists and supports Hinglish and streaming; if not, write a thin plugin around the REST API, or keep the Tier 1 routes and let LiveKit carry only audio)**.
4. **Browser client:** `livekit-client` and `@livekit/components-react` to join, publish the mic, play the agent audio, show transcripts.
5. **Our engine over HTTP (one brain):** the agent calls `/api/turn` for each final transcript and speaks the returned reply; the brain does all catalog work, so the agent needs no tool endpoints. No flow or price logic is rewritten in Python **(verify the current LiveKit Agents hook for replacing the LLM step, such as overriding the LLM node or using a function tool)**.
6. **Optional avatar worker:** a vendor avatar plugin joins the room and publishes synced video **(verify vendors, pricing, latency; candidates include Simli, HeyGen, Tavus, Anam)**.

```
Browser (Chrome)             LiveKit server                 Agent worker (our container)
 livekit-client --WebRTC-->  room "aiva-<session>" <--WebRTC--> Python LiveKit Agent
 mic (publish on tap)         audio tracks, data channel        VAD -> Sarvam STT -> [our brain] -> Sarvam TTS
 plays agent audio                                               | HTTP
 transcript + view <--data/text stream-- view model             v
        | HTTP (typed/tap)                  Next.js app: /api/turn  /api/livekit-token
        +------------------------------------------------------^
Optional: avatar worker joins the same room with video
```

## 7.3 Speech-to-speech (full-duplex)
Tap to talk publishes the mic track -> VAD and turn detection find the end of speech -> Sarvam STT -> agent posts the transcript to `/api/turn` -> brain returns reply text, view model and events -> agent speaks the reply with Sarvam TTS and publishes the view model -> kiosk updates cards, subtitles and avatar. Barge-in: the customer can interrupt the agent. Typed and tap input skip the agent and go straight to `/api/turn`.
- Latency target about 1.5 s end of speech to first audio **(measure in the spike)**.
- **Transport fallback order:** LiveKit -> Sarvam routes (Tier 1) -> browser speech (Tier 0) -> typed. Fall back if the room does not connect within about 5 s.

## 7.4 Agent (the brain) in Tier 2
The same brain as Tiers 0 and 1. The LiveKit agent worker is only a voice transport and pipeline; it is not a second brain. Its LLM step is replaced by the call to `/api/turn`, so flow, catalog and recovery stay in one place.

## 7.5 LLM in Tier 2
Unchanged from Tier 1: used inside the brain for understanding only, never for prices. The agent does not call an LLM directly.

## 7.6 Avatar in Tier 2
Optional vendor avatar plugin behind `AvatarModule`. The drawn avatar remains the default and the fallback if the plugin fails to join or exceeds cost or latency limits.

## 7.7 Admin and config in Tier 2 (adds to Tier 1)
- **Agent status (Must for this tier):** configured or `key_not_set`, worker connected or not, rooms active, last error, connection test.
- **Toggles:** `agent.livekit` and the avatar plugin (`auto` / `true` / `false`).
- **Metrics (Should):** round-trip latency (end of speech to first audio), room join failures, fallbacks to Tier 1 or 0.

## 7.8 Work items (Tier 2)
Owner "4" is the optional Part 4 (unassigned; Dharnish1134 if the team agrees). Without a Part 4, Tier 2 is picked up after Tier 1 or dropped.

| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| T2.0 | **Spike (2 h cap):** hello agent, Sarvam plugin check, Hinglish round trip, latency | 4 | 2 | Works, or documented and dropped |
| T2.1 | `/api/livekit-token` | 4 | 1 | Token issued; "key not set" without keys |
| T2.3 | `services/agent`: worker, Dockerfile, requirements, config | 4 | 4 | Joins a room and speaks |
| T2.4 | Bridge: final transcript -> `/api/turn` -> reply to TTS | 4 | 2 | Reply text spoken |
| T2.5 | Forward the `TurnResult` view model to the room (data channel or text stream **(verify)**) | 4 | 2 | Cards and cart update |
| T2.6 | `RealtimeTransport` component: join, mic gating, audio, transcript, view updates | 4 | 4 | Works in Chrome on a tablet; standalone test route |
| T2.7 | Voice transport selector (LiveKit, Sarvam routes, browser) with fallback | 2 | 2 | Room failure drops to Tier 1 or 0 |
| T2.8 | Compose service `agent` under profile `voice` (pull request to the root compose file, reviewed by Part 3) | 4 | 1 | Plain `docker compose up` unaffected |
| T2.9 | Avatar plugin integration (optional; worker side and video track in the component) | 4 | 3 | Falls back to the drawn avatar |
| T2.10 | Admin agent status panel | 3 | 2 | Shows state and last error |
| T2.11 | Agent host for a live link (long-running container host, not serverless) | 4 | 2 | Live link voice works |
| 5.4 | Live link (Tier 0 or 1 on any Node host; Tier 2 needs the agent host) | 3 | 2 | HTTPS, keys server-side, rate limit, `ADMIN_PIN` set |

## 7.9 Acceptance tests (Tier 2)
**M4:** LiveKit and Sarvam (and the LLM) with the agent running: the ticket purchase finishes by voice through the room, and typed input still works. Kill the agent mid-session: the kiosk drops to Tier 1 or 0 without an error screen.

**Mode matrix (all tiers):**
| Mode | Keys | Expected |
|---|---|---|
| M0 | none (clean clone, no `.env`) | Tier 0; purchase by typing and by Chrome voice |
| M1 | Sarvam only | Sarvam speech in and out; rules |
| M2 | LLM only | Browser speech; rules then LLM; prices only from catalog |
| M3 | Sarvam and LLM | Tier 1 fully on |
| M4 | LiveKit, Sarvam (and LLM), agent running | Tier 2 voice; typed input still works |
| M5 | Bad or expired key | Feature falls back; notice shown; no error screen |
| M6 | Offline or no mic | Typed and tap path completes the purchase |
| M7 | Empty-string env vars (Compose defaults) | Treated as M0 |

Resolver unit tests cover every combination, including half-configured LiveKit and `false` / `true` toggles. The clean-clone Docker test covers M0. M1 to M5 are checked by hand before the video.

---

# 8. Admin dashboard: consolidated spec

The manager's needs: see how it is doing, switch features on and off, change what the assistant says and shows, see what it could not understand, and handle problems.

| Page or control | Tier | Priority | What it does |
|---|---|---|---|
| Overview | 0 | Must | Sessions, conversion (orders / sessions), handoffs, languages used |
| Funnel | 0 | Must | Drop-off by flow state (bars) |
| Sessions | 0 | Must | Recent sessions with state, language, outcome (phone masked) |
| Module toggles | 0 | Should | On or off for keyless modules, next session |
| Providers and status | 1 | Must | Active provider per capability, `key_not_set`, last error, test connection |
| Keyed toggles | 1 | Should | `true` / `false` / `auto` for Sarvam, LLM |
| Config editor | 1 | Should | Persona, thresholds, upsell, visual, languages, active pack; saved to `data/config.override.json` with validation; reset to defaults |
| Unanswered utterances | 1 | Should | Low-confidence phrases to turn into aliases and lexicon entries |
| LLM usage | 1 | Later | Calls, tokens, fallbacks |
| Catalog view and CSV import | 0/1 | Later | View items, import a CSV |
| Agent status | 2 | Must (Tier 2) | Worker connected, rooms, last error, connection test |
| Latency and fallbacks | 2 | Should (Tier 2) | End of speech to first audio, fallbacks |
| Admin protection | all | Must on public link | `ADMIN_PIN` required for writes when set |

Data: all metrics come from the event bus and `data/events.jsonl`; the dashboard never computes business logic itself. A demo admin without a PIN is read-write locally with a banner.

---

# 9. Delivery

## 9.1 Schedule (IST)
| Window | Plan |
|---|---|
| 28 Nov afternoon and evening | Approvals, first-hour tests, Docker gate on a second machine, review the contract |
| 29 Nov 9 am to 1 pm | Tier 0 engine and kiosk shell in parallel |
| 29 Nov 1 to 6 pm | Tier 0 packs, UI, voice, checkout, admin; first integration at 1 pm |
| 29 Nov 6 to 8 pm | Integration, clean-clone test; **Tier 0 freeze about 8 pm** |
| 30 Nov 9 am to 1 pm | Tier 1 adapters, resolver and admin panels, real-user test; Tier 2 spike (2 h cap) |
| 30 Nov 1 to 6 pm | Video (keyed build), deck, README, final clean-clone test, **submit by 6 pm** |
| 30 Nov 6 pm to 11:59 pm | Buffer only (bounce-back fixes) |

## 9.2 Work split: independent parts

**Principle:** each part can be built, run and tested **alone**, using the agreed contract and its own mocks. Nobody waits for anyone, and no task is shared between parts. The parts meet only at four seams, frozen at the end of the first evening (task 0.3):

1. **Wire contract:** `TurnInput` and `TurnResult` (with `ViewModel` and events) between the screen and the brain. `TurnInput.system` (`idle_8s`, `idle_30s`) carries the timer events so each side can be tested alone.
2. **Ports** (`apps/web/src/core/ports.ts`): `CatalogPort`, `PaymentPort`, `NotifyPort`, `SessionStore`, what the brain needs from the platform.
3. **Event bus** and `BusEvent` types: what the platform's admin reads.
4. **Provider interfaces** (`STTProvider`, `TTSProvider`, `AvatarModule`, `LLMProvider`): each one is implemented *and* used inside a single part (voice I/O and avatar in Part 2, the LLM in Part 1).

```
 PART 2: Customer Experience --- TurnInput / TurnResult over /api/turn ---> PART 1: Conversation Brain
  (screens, voice I/O, avatar)                                               (understand, decide, reply)
                                                                                    |  ports
                     PART 3: Platform and Business  <------------------------------+
        (catalog, payment, notify, session store, events, admin, Docker, shipping)

 PART 4 (optional): Realtime voice, Tier 2 --- HTTP to /api/turn only ---> Part 1's brain
```

**Rules that keep the parts independent**
- **File ownership:** edit only your own folders. A change in someone else's folder is a pull request that the owner reviews.
- **No imports across parts' internals.** The screen talks to the brain only through `/api/turn`; the brain reaches the platform only through ports.
- **Every part ships its own mock or fixture** so the others can start on day one (see "Starts with" below).
- **The contract files** (`types.ts`, `ports.ts`, `providers.ts`) change only by message to the other owners, then a pull request.
- **Integration happens once**, at 29 Nov 1 pm: each part swaps its mock for the real thing. Until then everyone works against mocks.

| Part | Starts with (no waiting) | Needs from others before integration |
|---|---|---|
| 1 Brain | In-memory mocks of every port, a typed-sentence test harness | Nothing |
| 2 Experience | Stub mode (`ENGINE_MODE=stub`) with canned `TurnResult` fixtures per state | Nothing |
| 3 Platform | The scaffold's stub `handleTurn`, a seed script that writes sample `events.jsonl` | Nothing |
| 4 Realtime (optional) | The stub engine over HTTP | Nothing |

### Part 1: Conversation Brain (owner: Hursun)
Understands what the customer said and decides what happens next.
- **Owns:** `apps/web/src/{nlu,flow,engine}`, `apps/web/src/modules/{llm,emotion}`, `packs/lang/`, and per pack the behavior files `flow.json`, `persona.json`, `upsell.json` and aliases (`packs/vertical/<id>/`).
- **Consumes:** the ports (catalog, payment, notify, session store) and the event bus, injected, never imported from Part 3.
- **Ships for others:** `engine/testing/` in-memory mocks for every port, contract tests that check engine output against the `TurnResult` schema.
- **Works alone because:** the engine runs and is tested against its own mocks and a tiny fixture catalog.
- **Tasks:** Tier 0: 0.4a, 1.0, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1b, 2.2b, 2.9. Tier 1: 4.3, 4.4, 4.9b.
- **Done when:** typing a sentence in the harness shows the right slots, state, reply and events; a typed purchase finishes in both packs; two misses give tappable options.

### Part 2: Customer Experience (owner: Shivang Kher)
Everything the customer sees and hears, including all voice input and output.
- **Owns:** `apps/web/src/components`, `apps/web/src/app/page.tsx`, `apps/web/src/modules/{avatar,tts,stt}`, `apps/web/src/app/api/{stt,tts}`, `packs/vertical/<id>/visual.json`, `apps/web/fixtures/turns/`.
- **Consumes:** only `/api/turn` (`TurnResult`) and `/api/health` for the mode banner.
- **Ships for others:** one canned `TurnResult` fixture per flow state, and a stub mode so anyone can see every screen without the engine.
- **Works alone because:** stub mode renders the whole flow from fixtures.
- **Tasks:** Tier 0: 0.4b, 2.0, 2.3, 2.4, 2.5, 2.6, 2.6b, 2.7b. Tier 1: 4.1, 4.2, 4.9a, video 5.1. Tier 2: T2.7.
- **Done when:** every screen follows the selected language; the typed path completes a purchase with no mic; subtitles always show; the idle clock sends `idle_8s` and `idle_30s`.

### Part 3: Platform and Business (owner: Sowrerajan N)
Running it, the data, the money, and shipping.
- **Owns:** repo root files, `apps/web/src/core`, `apps/web/src/app/api/{turn,health,config}`, `apps/web/src/modules/{catalog,payment,billing,notify,analytics,admin}`, `apps/web/src/app/admin`, `packs/vertical/<id>/catalog.json` and its schema, `scripts/`, `data/`, README, deck.
- **Consumes:** only the `handleTurn(input)` signature; the scaffold stub already works.
- **Ships for others:** real implementations of the ports, the composition root in `/api/turn`, the provider resolver and `/api/health`, the seed-events script.
- **Works alone because:** the stub engine plus seeded events are enough to build and test the admin, the catalog, payment and the Docker gate.
- **Tasks:** Tier 0: 0.2, 1.1, 1.1b, 1.7, 2.1a, 2.2a, 2.7, 2.8, 3.2, 3.3, 3.4. Tier 1: 4.7, 4.8. Tier 2: T2.10. Also 5.2 deck, 5.3 README, 5.4 live link, 5.5 submit, field interviews, switching the repo to public.
- **Done when:** a fresh clone with no `.env` shows the kiosk on `localhost:3000`; the admin reads real or seeded events; one config value flips the pack.

### Part 4 (optional): Realtime voice, Tier 2 (owner: not assigned)
Stretch only. Candidate: Dharnish1134, if the team agrees. If nobody takes it, the first person free after Tier 1 can pick it up, or it is dropped (see the cut order).
- **Owns:** `services/agent/`, `apps/web/src/app/api/livekit-token/`, `apps/web/src/components/realtime/`, `apps/web/src/modules/livekit/`.
- **Consumes:** `/api/turn` over HTTP only (the brain does all catalog work, so no tool endpoints are needed), plus LiveKit and Sarvam keys.
- **Ships for others:** a `RealtimeTransport` component with `connect()` / `disconnect()` and status events that Part 2's transport selector uses, and the `agent` Compose profile entry.
- **Works alone because:** the agent can talk to the stub engine, and a standalone test route renders the component.
- **Tasks:** T2.0, T2.1, T2.3, T2.4, T2.5, T2.6, T2.8, T2.9, T2.11.
- **Done when:** the ticket purchase finishes by voice through the room; killing the agent mid-session falls back to Tier 1 or Tier 0 without an error screen.

### Shared moments (not shared tasks)
Contract freeze (0.3), the single integration at 29 Nov 1 pm (3.1), the real-user test (4.6), and the final clean-clone test and submit (5.5).

## 9.3 Sync points
| When | Check |
|---|---|
| 28 Nov, end of evening | Docker gate green on a second machine; contract agreed; everyone can run the repo |
| 29 Nov, 1 pm | First integration: Part 2 switches from the stub to the real engine; typed ticket purchase works |
| 29 Nov, 6 pm | Clean-clone Docker test on a second machine |
| 29 Nov, 8 pm | **Tier 0 freeze.** Only bug fixes after |
| 30 Nov, 9 am | Tier 1 starts; confirm keys work |
| 30 Nov, 1 pm | Real-user notes in; video recording begins |
| 30 Nov, 5 pm | Final clean-clone test; submit by 6 pm |

## 9.4 Cut order (if behind), by tier
1. Tier 2 entirely (LiveKit, avatar plugin, agent host).
2. Tier 1 extras: LLM usage panel, catalog CSV import page, LLM rephrase, unanswered list.
3. Tier 1 LLM adapter, then Sarvam STT (keep Sarvam TTS if it works).
4. Tamil and Thanglish.
5. Config editor (keep providers panel and toggles).
6. Second pack extras (compare and upsell polish), avatar moods.

**Never cut:** the keyless Docker start, the typed and tap path completing a purchase, one complete voice flow in Chrome, staff handoff, the 8 s and 30 s timers.

## 9.5 Working agreements
- Small commits; `main` always passes the Docker gate. If a change breaks the clean-clone test, fix or revert first.
- Never commit keys or a real `.env`. Keys live server-side only.
- Changing a contract file (`types.ts`, `ports.ts`, `providers.ts`) needs a message to the other owners. Edit only your own folders; changes elsewhere are a pull request the owner reviews.
- Each person reviews one other part daily. If a part finishes early, help the next lane (Part 1 helps Part 2 with Sarvam audio; Part 2 helps Part 3 with README and video; Part 3 helps Part 1 with fixtures and tests).
- Stuck more than 45 minutes: say so and cut by the order above.

---

# 10. Submission

## 10.1 Repo checklist
- [ ] Public (switch from private before submitting); no keys or `.env` committed.
- [ ] `docker compose up` on a clean clone with no `.env` shows the real kiosk on `localhost:3000`.
- [ ] `.env.example` lists every variable with empty placeholders.
- [ ] README: how to start, Chrome required, demo sentences, what is simulated, which features need keys, what each tier does.
- [ ] A teammate starts it on a second laptop.
- [ ] Decide whether `PLAN.md` (which names teammates and includes research notes) stays in the public repo.

## 10.2 Video (3 minutes or less, YouTube)
| Time | Shows |
|---|---|
| 0:00 to 0:20 | The problem: counter queues, app-less and non-English users (one real quote) |
| 0:20 to 1:30 | Ticket purchase in Hinglish, voice end to end (keyed build) |
| 1:30 to 1:55 | A line in Hindi; misheard-input recovery; call for staff |
| 1:55 to 2:20 | Admin dashboard: status, toggles, funnel |
| 2:20 to 2:45 | Config switch to `tv-retail`; one TV purchase |
| 2:45 to 3:00 | Roadmap (qsr, cinema, LiveKit avatar), team |

Record on the keyed build. Label on screen anything that needs keys and anything simulated (payment, WhatsApp/email).

## 10.3 Deck outline (text-first, 30 pages or less, 10 MB or less)
1. **Problem and solution:** people who can't or won't use an app face queues and language friction at counters. Evidence below, labelled by confidence.
2. **Users and addressable market:** first-language speaker counts from Census 2011 (state which definition of "Hindi" is used; verify against official tables); offline TV share from IDC. Counter-ticketing volumes are **our estimates** unless sourced.
3. **Dependencies and risks (with the tiers):** browser speech (needs internet; audio may go to the browser vendor), Sarvam, an LLM and LiveKit (cost and availability). **Fallback:** rules, typing and touch still complete the flow with none of them.
4. **Go-to-market (proposed):** one pilot counter or showroom for two weeks, then a small multi-site pilot against comparable sites without it. Plans, not results.
5. **Likely objection:** "nobody pays Rs 50,000 at a kiosk." Holding the TV and calling a salesperson counts as success; tickets are low-value and familiar.
6. **Honesty:** what is simulated; targets are plans; vendor claims are unaudited.
7. **Roadmap:** `qsr`, `cinema`, `mall-wayfinding`, Bengali and Marathi, real payments, LiveKit avatar.

## 10.4 Evidence log (confidence in brackets)
- Language preference: Google/Kantar, 98% of local-language users prefer regional content [dated, online-focused] ([source](https://thinkwithgoogle.com/_qs/documents/13326/App_and_website_localization_for_Indian_users.pdf)); 76% of Diwali shoppers prefer local-language ads, 2022 [survey via Statista] ([source](https://www.statista.com/statistics/1426554/india-indian-language-preference-in-advertisement-consumption/)).
- Offline TV: IDC 2024, 12.1 M smart TVs, offline +20%, online share 34% [most credible] ([India TV News](https://www.indiatvnews.com/technology/news/smart-tv-shipments-in-india-jumped-8-6-per-cent-in-2024-samsung-lg-lead-the-market-2025-05-15-990408)). **Conflicts:** Statista 2020 says about 80% online ([source](https://statista.com/statistics/1229733/india-television-market-by-purchase-channel)); Mordor says 59% online for 2025 ([source](https://www.mordorintelligence.com/industry-reports/india-smart-tv-and-ott-market)). Cite IDC and note estimates vary.
- Store influence: NielsenIQ 2019, 52% of TV shoppers visited a store; 76% of online researchers bought in-store ([source](https://nielseniq.com/global/en/insights/commentary/2019/the-tv-consumer-journey-in-india/)) [dated].
- Staff churn: about 96% annual shop-floor attrition (2013) ([source](https://www.business-standard.com/article/companies/staffers-on-retail-floor-dash-towards-the-exit-113021200544_1.html)) [old]; 70-80% estimate ([source](https://www.hrkatha.com/people/dialogue/retail-needs-to-offer-its-employees-a-career-to-stop-losing-people-lalit-kar-head-hr-reliance-retail/)) [estimate].
- Transport pain: Chennai ATVM failures lengthen counter queues ([DT Next](https://www.dtnext.in/amp/story/news/chennai/out-of-order-ticket-machines-make-queues-longer-at-central-station-852653)); elderly rely on counters ([DT Next](https://www.dtnext.in/news/city/install-ticket-vending-machines-near-platforms-station-in-egmore-passengers-797894)); Pune paper tickets removed ([FPJ](https://www.freepressjournal.in/pune/digital-or-nothing-pune-metro-passengers-senior-citizens-struggle-as-paper-tickets-vanish)) [local news, anecdotal].
- Competition: IRCTC AskDISHA 2.0 voice booking in English, Hindi, Hinglish, Gujarati ([Business Today](https://www.businesstoday.in/personal-finance/news/story/irctc-askdisha-2-ai-assistant-train-ticket-booking-refund-cancellation-478255-2025-05-29)) [apps and web, not counters].
- Kiosk and avatar results abroad: Yamada Denki about 20% sales lift ([BytePlus](https://www.byteplus.com/en/case-study/yamada-denki)) [vendor claim, unaudited].
- Voice-ordering failure risk: McDonald's ended its IBM test; analysts cited accuracy in the low-to-mid 80% range ([NBC](https://www.nbcnews.com/business/business-news/mcdonalds-end-ai-drive-test-ibm-rcna157603)).
- Speech accuracy: Sarvam-reported WER ([docs](https://docs.sarvam.ai/api-reference-docs/models/saarika)) [vendor-reported].
- **Gap:** no independent evidence of in-store language barriers; close it with field interviews (10.5).

## 10.5 Field validation (do once, 30 minutes)
Ask 3 to 5 counter staff, showroom owners or regular users:
1. How often do customers leave without buying or get stuck because of language or app use?
2. What do they ask most (top 3 questions)?
3. Would they use a voice kiosk? What would make them stop?
4. What do you wish it did? What must it never do?
5. What is a fair price for something like this?
Record one usable quote for the video and deck.

## 10.6 First-hour tests (demo laptop)
- [ ] List installed voices in Chrome and Edge; play a Hindi and a Tamil line.
- [ ] Speak 10 phrases per language; save raw transcripts as fixtures. Compare `hi-IN` vs `en-IN` for Hinglish.
- [ ] Optional: dictate the same phrases with Wispr Flow; note the script it writes.
- [ ] Deny the mic and go offline; the typed path must still complete a purchase.
- [ ] Docker: build and start from a fresh folder; confirm the daemon is running.
- [ ] Sarvam: confirm the current STT model name and a one-sentence round trip. LLM: confirm a JSON-schema call.

---

# 11. Risks, open items, approval

## 11.1 Risks and fallbacks
| Risk | Fallback |
|---|---|
| Browser speech weak on code-mixed speech or noise | Aliases, confirmations, typed box, tap options |
| Reviewer has no mic or an unsupported browser (Brave recognition reportedly broken **(verify)**) | Typed box and sample sentences; Chrome documented |
| No Hindi or Tamil voice installed | Subtitles always on |
| Place and product names misheard | Alias lists; options after 2 misses |
| Mic needs HTTPS or localhost | Demo on localhost; live link only over HTTPS |
| Keys abused on a public link | Server-side only, rate limit, daily cap, `ADMIN_PIN` |
| Sarvam model or API differs from docs | Adapter behind the interface; fall back to browser speech |
| Sarvam LiveKit plugin missing or weak on Hinglish | Custom thin plugin, or LiveKit carries audio only with Tier 1 routes, or drop Tier 2 |
| Tamil compound number words and Thanglish | Table-driven tests; a Tamil speaker reviews |
| Docker fails on a clean machine | Clean-clone test at the end of each day |
| Three tiers in 2.5 days is too much | Cut order in 9.4 |
| Evidence gaps challenged | Label as estimates; show the field quote; stress the human-handoff design |

## 11.2 Open items
- [ ] Open "How builds are evaluated" on the dashboard and adjust effort to the criteria.
- [ ] Name a Tamil-speaking reviewer, or drop Tamil and Thanglish.
- [ ] Pick the LLM provider and model (`LLM_PROVIDER`, `LLM_MODEL`).
- [ ] Verify the items marked (verify) against current Sarvam and LiveKit docs before coding Tier 1 and Tier 2.
- [ ] Choose the avatar plugin vendor only if the Tier 2 spike goes ahead.
- [ ] Decide where the Tier 2 agent worker is hosted for a live link (long-running container host).
- [ ] Decide whether to host a live link at all, and where (HTTPS).
- [ ] Decide whether Dharnish1134 takes the optional Part 4 (realtime voice, Tier 2).
- [ ] Confirm whether a fourth collaborator is allowed given the registered team of three.

## 11.3 Team approval
- [ ] Shivang Kher   - [ ] Sowrerajan N   - [ ] Hursun
- Approving means agreeing to the three tiers, the stack, the schedule, the work split and the cut order.
