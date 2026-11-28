# Flowstate AIVA: Round 2 plan, organised by tier

Team: Shivang Kher, Sowrerajan N, Hursun (collaborator invited, no part yet: Dharnish1134). Written 28 Nov 2026 (IST).
Repo: https://github.com/Dunking-Dunk/flowstate-aiva (private until submission).
Status: scaffold pushed (Next.js shell, shared contract with ports, Docker files, stub engine). Everything else below is still to build.

Legend: **(verify)** = not confirmed against current vendor docs or sources. Part 1 = Conversation Brain (Hursun), Part 2 = Customer Experience (Shivang Kher), Part 3 = Platform and Business (Sowrerajan N), Part 4 = Voice agent (unassigned).

## How to read this plan

There are **two tiers**:
- **Tier 0: no keys.** Browser speech, rule parser, drawn avatar. The graded start.
- **Tier 1: with keys.** One unit built on the **LiveKit Agents pipeline**: Sarvam speech in and out, turn-taking and interruptions, our brain, an optional LLM for understanding, and an avatar vendor. The pieces are separate LiveKit components (chapter 7 maps them), but they ship together.

| Chapter | What it holds |
|---|---|
| 1 | At a glance: product, decisions, glossary |
| 2 | Rules from the dashboard (the gate) |
| 3 | Product scope: flow, behavior rules, packs |
| 4 | Shared foundations: contract, modules, config reference, repo, Docker, tier matrix, mode resolution |
| **5** | **Tier 0: no keys** (graded start) |
| **6** | **Tier 1: with keys** (LiveKit voice agent with Sarvam, LLM, avatar vendor) |
| **7** | **Tier 1 reference:** how our design maps to LiveKit's documentation, component by component |
| 8 | Admin dashboard: consolidated spec |
| 9 | Delivery: schedule, **work split (9.2)**, shipping tasks and load check (9.6), **how the split happens step by step (9.7)**, cut order, working agreements |
| 10 | Submission: video, deck, evidence, field validation |
| 11 | Risks, open items, approval |

Each tier chapter covers the same things: goal, stack, **speech-to-speech**, **agent (brain)**, **LLM**, **avatar**, **admin and config**, work items and tests.

---

# 1. At a glance

**Product:** a voice-first **counter assistant** for people who can't or won't use an app. It speaks the customer's language, fills the details, shows options, confirms, takes a simulated payment, and hands off to staff on request. One engine, many packs.

**Phase 1 packs:** `ticketing` (metro/monument counter, hero for the video) and `tv-retail`. Restaurant/snacks (`qsr`), cinema and mall-wayfinding are roadmap items in the deck only.

**Theme:** Everyday access for all (alt: Public infrastructure and civic services).

## Decisions locked

| Decision | Choice |
|---|---|
| Stack | Next.js 15 + React 19 + TypeScript + Tailwind 3 + XState 5 + Zod 4, one web container; Python for the Tier 1 agent |
| Tiers | Two: **Tier 0** (no keys) and **Tier 1** (with keys, LiveKit pipeline) |
| Tier 0 | Chrome speech, browser voice, typed box, rule parser, drawn avatar |
| Tier 1 | LiveKit Agents (Python) with Sarvam STT and TTS, our brain over HTTP, optional LLM for understanding, avatar vendor; separate service, Compose profile `voice` |
| Keys the team has | Sarvam (STT/TTS), an LLM key, LiveKit Cloud. An avatar vendor key is still needed. |
| Deadline | **30 Nov 11:59 pm**; submit target **30 Nov by 6 pm** |
| Languages | Must: English, Hinglish, Hindi. Tamil and Thanglish only with a reviewer. Roadmap: Bengali, Marathi |

## Glossary

- **Agent / assistant:** what the customer experiences: a talking avatar that sells.
- **Brain (engine):** our flow engine plus parser (`apps/web/src/{nlu,flow,engine}`). Decides what happens next. Runs in both tiers.
- **LLM:** an optional model used only to help *understand* an utterance when the rules are unsure. It never states prices, fares or specs.
- **LiveKit agent worker:** the Tier 1 Python service that carries real-time audio (STT, turn-taking, TTS, avatar). It calls the brain; it is not a second brain.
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
- **Tier 0 always works.** No keys, no extra services. Tier 1 only adds to it.
- **Any keyed feature falls back automatically** (no key, bad key, timeout, offline). A failed Tier 1 voice session drops to Tier 0 browser speech or the typed box, never to an error screen.
- The UI always shows the active mode and **never** shows key values.
- `docker compose up` = Tier 0. `docker compose --profile voice up` adds the Tier 1 agent worker. (The LLM understanding add-on needs only its keys; it lives in the brain, not the agent.)

## 4.2 Coverage matrix: what each capability does in each tier

| Capability | Tier 0: no keys | Tier 1: with keys (LiveKit agent) | If the keyed part fails |
|---|---|---|---|
| Speech in | Chrome recognition, typed, tap | Sarvam realtime STT in the agent | Tier 0 browser speech, then typed |
| Voice out | Browser voice + subtitles | Sarvam Bulbul TTS in the agent, word-synced transcript | Browser voice, then subtitles |
| Turn-taking, barge-in | Tap to talk, 8 s reprompt | Manual (tap) or STT-based turn detection, interruption options, false-interruption resume | Tap to talk |
| Understanding | Rule parser | Rules, then LLM when unsure (inside the brain) | LLM error -> rules only |
| Reply wording | Pack templates (2 sentences or fewer) | Same templates; optional LLM rephrase (off) | Templates |
| Avatar | Drawn SVG, timer mouth | Avatar vendor worker (video track), drawn avatar as fallback | Drawn avatar |
| Catalog, prices | Catalog tools | Same, via `/api/turn` | n/a |
| Flow engine | XState in the web app | Same (the agent calls `/api/turn`) | n/a |
| Payment, bill, notify | Demo QR, printable, simulated | Same | n/a |
| Admin | Overview, funnel, sessions, toggles | + provider and agent status, config editor, unanswered list, latency | n/a |
| Typed and tap input | Works | Works, goes straight to `/api/turn` | n/a |

## 4.3 Shared contract (`apps/web/src/core/types.ts`)
`TurnInput` (session, lang, source, text, confidence, tap, partial, `system`), `TurnResult` (reply of 2 sentences or fewer, `ViewModel`, events), `BusEvent`, `Session`, `SlotValue`, `ViewModel` (state, up to 3 cards, chips, cart, total, options, compare, banner, payment QR). `TurnInput.system` (`idle_8s`, `idle_30s`) carries idle-timer events. **Ports** (`apps/web/src/core/ports.ts`): `CatalogPort`, `PaymentPort`, `NotifyPort`, `SessionStore`, what the brain needs from the platform; the brain receives them by injection. **Changing any contract file needs a message to the other owners before merging.**

## 4.4 Provider interfaces (`src/core/providers.ts`), each with a keyless default
`STTProvider`, `TTSProvider` (browser adapters used in Tier 0), `LLMProvider` (understanding only, inside the brain), `AvatarModule`, `PaymentModule` (demo only), `NotificationModule` (simulated). Each reports `available()` as `true`, `false` or `"key_not_set"`. In Tier 1, speech runs inside the LiveKit agent, so there is no browser-side Sarvam adapter.

## 4.5 Modules and events
- Every module exports a manifest `{ id, version, type, configSchema (Zod), dependsOn }`. The registry validates at boot and loads the modules enabled in `tenant.config.json`.
- Events: `speech.partial`, `slot.filled`, `slot.corrected`, `cart.updated`, `recovery.options_shown`, `handoff.requested`, `order.created`, `payment.success`, `bill.sent` (simulated), `session.closed`; later `module.degraded`. Each carries `session_id`, `ts`, `pack`, `lang`. Subscribers: analytics, JSONL logger, UI.

## 4.6 Configuration reference: what can be controlled, by whom, when it applies

| Layer | Where | What it controls | Who changes it | Applies |
|---|---|---|---|---|
| Tenant config | `tenant.config.json` | Active pack, languages offered, thresholds (STT confidence 0.7, reprompt 8 s, reset 30 s, max 3 questions), turn-taking mode (`manual` or `stt`), module toggles | Developer (file), manager (admin, Tier 1) | Next session |
| Module toggle | `modules.<id>.enabled` | `true` = require, `false` = force off, `"auto"` = on when its key is present (keyed modules `agent.livekit`, `nlu.llm`, `avatar.vendor` default to `"auto"`) | Manager in admin | Next session |
| Vertical pack | `packs/vertical/<id>/` | `flow.json` (states, required and critical slots), `slots.json` (how each slot is read from speech), `replies.json` (every spoken line, per language), catalog, `persona.json` (name, tone, greeting per language, max sentences), `upsell.json` (rules, never repeat), `visual.json` (template, card count up to 3, compare columns, labels, branding) | Developer; persona, upsell and visual editable in admin (Tier 1) | Next session |
| Language pack | `packs/lang/<code>.json` | UI strings, reply templates, number lexicon, aliases, STT locale, TTS voice hints | Developer | On restart |
| Emotion mapping | `tenant.config.json` | Emotion to behavior (confused: simpler reply; frustrated: offer staff), TTS pace | Developer | Next session |
| Secrets | `.env` | API keys only | Operator, never committed | On restart |
| **Runtime overrides** | `data/config.override.json` | Edits made in the admin config editor, merged over the files above | Manager in admin | Next session |

Rules:
- A Zod schema (`apps/web/src/core/config.ts`) validates the whole configuration at startup and on every admin save.
- Admin edits **never write to the repo files**. They go to `data/config.override.json` (a mounted volume); "reset to defaults" deletes it.
- Subtitles are not configurable off (a safety net). Reply length is capped at 2 sentences in code.
- If `ADMIN_PIN` is set, admin writes require it. **On any public link `ADMIN_PIN` must be set.** With it unset, admin is read-write in local demo mode with a visible banner.

## 4.7 How the app picks a mode
- Keyed modules default to `"auto"`. An empty or whitespace key counts as **not set** (Compose passes empty strings).
- **Tier 1 is active only when LiveKit (`LIVEKIT_URL`, key, secret) and `SARVAM_API_KEY` are set and the agent is reachable.** `LLM_*` and `AVATAR_*` are add-ons: without them Tier 1 still runs with rules only and the drawn avatar. LLM understanding also works in Tier 0 if its keys are set, since it lives in the brain.
- Per-capability status (`agent`, `stt`, `tts`, `nlu`, `avatar`): `ok`, `key_not_set` (required or half-configured but missing keys), `disabled`.
- `/api/health` returns the capabilities and **never** key values. The kiosk and admin show the mode and any `key_not_set` notice.
- Runtime failure of a keyed call falls back for that turn and is logged.

## 4.8 Env vars by tier

| Tier | Variables (all optional, all empty by default) |
|---|---|
| 0 | none (`ADMIN_PIN` optional) |
| 1 | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `SARVAM_API_KEY` (agent); `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` (brain); `AVATAR_PROVIDER`, `AVATAR_API_KEY` (agent); `ENGINE_URL` (agent only) |

## 4.9 Repo layout (current)
```
docker-compose.yml  tenant.config.json  .env.example  README.md  PLAN.md   (root stays clean)
packs/lang/*.json   packs/vertical/{ticketing,tv-retail}/*                 data only
services/agent/     Tier 1 LiveKit agent worker (own Dockerfile, Compose profile "voice")
scripts/            clean-clone-test.ps1
data/               events.jsonl, config.override.json (git-ignored)
apps/web/           the Next.js app
  Dockerfile  package.json  next.config.mjs  tailwind.config.ts  tsconfig.json
  src/app/          kiosk (/), admin (/admin), api (/api/turn, /api/health, /api/livekit-token, /api/config)
  src/components/   kiosk UI (Part 2); components/realtime = Tier 1 room client (Part 4)
  src/engine/ src/nlu/ src/flow/   brain (Part 1)
  src/core/         types, ports, providers, module manifest, event bus, paths, config
  src/modules/      stt, tts, llm, avatar, emotion, catalog, payment, billing, notify, analytics, admin
  tests/
```

## 4.10 Docker (the gate)
- `apps/web/Dockerfile`: multi-stage, pinned `node:22-alpine`, lockfile committed, standalone output, `HOSTNAME=0.0.0.0`, runtime paths via `PACKS_DIR`, `TENANT_CONFIG`, `DATA_DIR`.
- `docker-compose.yml` at the root builds with the repo root as context (so the image can copy `packs/` and `tenant.config.json`), maps `3000:3000`, mounts `./data`, passes keys as `${VAR:-}` (empty by default), has a healthcheck on `/api/health`.
- Tier 1 service (added under a profile so plain `docker compose up` never starts it):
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
      AVATAR_PROVIDER: ${AVATAR_PROVIDER:-}
      AVATAR_API_KEY: ${AVATAR_API_KEY:-}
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
- The kiosk runs the 8 s and 30 s idle clock and sends `idle_8s` / `idle_30s` system turns.

## 5.4 Agent (the brain): understanding and behavior
**Pipeline per utterance:** normalise text -> aliases -> number words -> intent -> fill or correct slots -> confidence -> flow event -> reply from template.
- **Normaliser:** accepts Latin letters, Devanagari, Tamil script and native digits; per-language lexicon (units, tens, hundreds, thousand, lakh, "dedh", "dhai"); compound forms such as Tamil `ஐம்பதாயிரம்` (50,000), Hindi `pachas hazaar`, "50k". Test cases: `pachpan inch` -> 55; `पचास हज़ार` -> 50000; `dhai sau` -> 250; `55 inch ka TV, budget fifty thousand` -> size 55, budget 50000; `55 nahi, 50 inch` -> `slot.corrected` size 50. Grow the lexicon from the saved transcripts.
- **Intents:** `inform`, `affirm`, `deny`, `compare`, `choose`, `ask_price`, `staff`, `restart`, `repeat`, `unknown`. "Only a clear yes continues" at CONFIRM.
- **Confidence and recovery:** score = min(STT confidence if present, parser confidence); if the browser gives none or an odd value, rely on parser checks (in range, matches catalog, no contradiction). Below threshold or ambiguous -> "Did you mean X?" with yes/no; `misses >= 2` -> tappable options; critical slots always get explicit voice and on-screen confirmation.
- **Persona and replies:** pack templates per language, 2 sentences or fewer.
- **Emotion (light):** keywords, repetition and speech rate give `calm | confused | excited | frustrated`. Effects: avatar expression and simpler replies when confused; offer staff when frustrated.
- **LLM:** none required in Tier 0 (the optional understanding add-on may run here if its keys are set).

## 5.5 Avatar
Drawn SVG face with moods (listening, speaking, sorry, happy). The mouth is driven by a timer while the browser speaks. Implements `AvatarModule`, so other avatars can plug in.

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
**Config:** edited as files by a developer. No in-app editor yet.

## 5.9 Work items (Tier 0)
| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| 0.1 | Repo init, Next.js, Tailwind, TS, lockfile | 3 | 1 | Done (pushed) |
| 0.2 | Dockerfile, compose, `.env.example`, `.gitignore` | 3 | 1 | **Clean-clone `docker compose up` shows the real kiosk, no `.env`** |
| 0.3 | Shared types, ports, events, provider interfaces | all | 1 | Done in scaffold; reviewed by all three |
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
| 3.4 | Provider resolver, tri-state toggles, `/api/health` capabilities, mode unit tests | 3 | 3 | All combinations in the 6.9 mode matrix pass |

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

**Tests:** unit (normaliser, aliases, intents, corrections, confidence, idle handling), flow (table-driven per pack), E2E typed path with Playwright, and `scripts/clean-clone-test.ps1` (clone, delete `.env`, `docker compose up --build`, check the kiosk markup on :3000, tear down).

---

# 6. TIER 1: with keys (LiveKit voice agent: Sarvam, LLM, avatar vendor)

## 6.1 Goal and "works when"
With LiveKit and Sarvam keys set and the agent running, the customer talks to the assistant in real time: streaming Sarvam speech in and out, proper turn-taking and interruptions, a vendor avatar, and (with LLM keys) better understanding of odd phrasing. **If the agent, any key, or the network fails, the kiosk drops to Tier 0 (browser speech, then typed) without an error screen.** Tier 1 is used for the video and the live link.
- **Required keys for Tier 1:** LiveKit (URL, key, secret) and Sarvam.
- **Add-ons:** LLM keys (understanding), avatar vendor key (video avatar; drawn avatar otherwise).
- **Gated by a 2-hour spike (T1.0).** If the spike fails, see Plan B in chapter 7.

## 6.2 Stack and services (each needs code or configuration)
```
Browser (Chrome)             LiveKit server                  Agent worker (our container)
 livekit-client --WebRTC-->  room "aiva-<session>" <--WebRTC--> Python LiveKit Agent (AgentSession)
 mic track (tap to talk)      audio tracks, text streams        Sarvam STT -> [our brain] -> Sarvam TTS
 plays agent audio                                              | HTTP        avatar vendor worker joins the room
 transcript + view <--text stream/RPC-- view model              v
        | HTTP (typed/tap)                 Next.js app: /api/turn  /api/livekit-token  (LLM runs in the brain)
        +----------------------------------------------------^
```
1. **LiveKit server** (Cloud, or self-hosted): rooms and media relay.
2. **Token endpoint** `/api/livekit-token` in our Next.js app (`livekit-server-sdk`): signs a short-lived join token. Returns "key not set" with no keys.
3. **Agent worker** `services/agent` (Python, LiveKit Agents) with the **official Sarvam plugin** (`livekit-agents[sarvam]`): registers with the server and joins a room when a customer joins.
4. **Browser client:** `livekit-client` and `@livekit/components-react`: join, publish the mic, play agent audio, show transcripts and the avatar video.
5. **Our brain over HTTP:** the agent calls `/api/turn` for each final transcript and speaks the reply. One brain; no flow or price logic in Python.
6. **Avatar vendor worker:** a separate participant that publishes synced video. Provider from `AVATAR_PROVIDER`, key in `AVATAR_API_KEY`.
7. **LLM (optional):** runs inside the brain (TypeScript) for understanding only; the agent does not call an LLM.

## 6.3 Speech-to-speech
1. **Tap to talk** (default; manual turn detection) or hands-free (`stt` turn detection, config switch). The browser publishes the mic track (browser noise suppression on).
2. **Sarvam realtime STT** streams interim and final transcripts in the agent. Interim transcripts can be posted to `/api/turn` with `partial: true` to drive live BROWSE search **(verify the interim-transcript event)**.
3. At turn end the agent posts the final transcript to `/api/turn`; the brain returns reply text, view model and events.
4. **Sarvam TTS** speaks the reply into the room (voice and language from the language pack, pace from emotion **(verify parameters)**). Agent speech text is synced word by word to the transcript stream, which feeds the subtitles.
5. The agent publishes the view model to the room so cards, chips and cart update; the avatar worker lip-syncs to the same audio.
6. Customer can interrupt: barge-in is enabled with a minimum-words guard, false interruptions resume, and a "stop" tap calls `session.interrupt()`.
7. Typed and tap input skip the agent and go straight to `/api/turn`; the reply is spoken by the agent if the session is connected, otherwise shown as subtitles.
8. **Latency target:** about 1.5 s from end of speech to first audio **(measure in the spike)**.
9. **Fallback order:** LiveKit room -> Tier 0 browser speech -> typed. Fall back if the room does not connect within about 5 s or drops mid-session.
- Known limits: Sarvam's vendor-reported word error is about 18% across 11 languages, about 8% English and about 12% Hindi on its own benchmark ([docs](https://docs.sarvam.ai/api-reference-docs/models/saarika)); no code-mixed figure found. Keep the confirmations.

## 6.4 Agent (the brain) in Tier 1
The same brain as Tier 0. The LiveKit agent is only a voice pipeline: its LLM step is replaced by the call to `/api/turn`, so flow, catalog, recovery and replies stay in one place. Additions: LLM understanding fallback (6.5), emotion also sets TTS pace, the agent owns the idle clock during a live session (see 7.2).

## 6.5 LLM
- **Role:** understanding only, inside the brain. Called when the rule parser is unsure; input is the utterance, pack slot schema and current state; output is JSON-schema constrained `{ slots, confidence }`.
- **Never** produces prices, fares or specs. Post-check: any price-like value in LLM output that is not from the catalog is dropped.
- **Privacy:** no phone numbers or payment details are sent. In the phone-capture state the rules handle digits and the LLM is not called.
- Optional rephrase of replies behind a flag, **off by default**; replies stay template-driven and at most 2 sentences.
- Timeout about 3 s; on failure, rules only. Cache identical requests. Count calls, tokens and fallbacks for the admin usage panel.
- The same adapter works in Tier 0 when LLM keys are set.

## 6.6 Avatar
An avatar vendor plugin joins the room as a separate participant, receives the agent's audio and publishes synced video; the kiosk renders that track and identifies it through the `lk.publish_on_behalf` attribute. Expression and mood come from the emotion state where the vendor supports it **(verify)**. The drawn avatar is the fallback if the vendor fails to join or exceeds cost or latency limits.

## 6.7 Admin and config in Tier 1 (adds to Tier 0)
- **Providers and agent panel (Must):** live status per capability (agent, stt, tts, nlu, avatar): which provider is active, `key_not_set` or `disabled`, worker connected, rooms active, last error, a connection test. Never shows key values.
- **Toggles:** `agent.livekit`, `nlu.llm`, `avatar.vendor` as `true` / `false` / `auto`, applied on the next session.
- **Config editor (Should):** persona (name, tone, greeting per language), thresholds, turn-taking mode, upsell on/off, visual template and card count, languages offered, active pack. Zod-validated; saved to `data/config.override.json`; "reset to defaults" deletes it.
- **Unanswered utterances (Should):** low-confidence or unrecognised phrases with language, to turn into aliases and lexicon entries.
- **Metrics (Should):** end-of-speech to first-audio latency, room join failures, fallbacks to Tier 0, LLM usage (calls, tokens, fallbacks).
- **Access:** admin writes require `ADMIN_PIN` when it is set (mandatory on the public link).

## 6.8 Work items (Tier 1)
Owner "4" is Part 4, the voice agent (unassigned; see 9.2). Tier 1 cannot exist without an owner for it.

| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| T1.0 | **Spike (2 h cap):** hello agent with Sarvam realtime STT and TTS, Hinglish round trip, manual turn detection, latency; settle the (verify) items in chapter 7 | 4 | 2 | Works, or Plan B chosen |
| T1.1 | `/api/livekit-token` | 4 | 1 | Token issued; "key not set" without keys |
| T1.2 | `services/agent`: worker, Dockerfile, requirements, session config (Sarvam STT and TTS, turn detection, interruption options) | 4 | 4 | Joins a room and speaks |
| T1.3 | Brain bridge: final transcript -> `/api/turn` -> reply text to TTS (custom LLM-node override) | 4 | 2 | Reply spoken; no LLM call in the agent |
| T1.4 | Forward the `TurnResult` view model to the room (text stream or RPC) and accept typed input | 4 | 2 | Cards and cart update |
| T1.5 | `RealtimeTransport` component: join, mic gating and manual turns, audio, transcript, view updates, avatar video track | 4 | 4 | Works in Chrome on a tablet; standalone test route |
| T1.6 | Avatar vendor integration (worker side and video track in the component) | 4 | 3 | Falls back to the drawn avatar |
| T1.7 | Voice transport selector (LiveKit, browser speech, typed) with automatic fallback | 2 | 2 | Room failure drops to Tier 0 |
| T1.8 | `LlmNLU` in the brain: rules first, schema output, price post-check, PII-safe, timeout fallback, `module.degraded` event | 1 | 3 | Never emits prices; falls back without a key |
| T1.9 | Compose service `agent` under profile `voice` (pull request to the root compose file, reviewed by Part 3); LiveKit Cloud agent deploy config | 4 | 2 | Plain `docker compose up` unaffected |
| T1.10 | Admin: providers and agent panel, keyed toggles, config editor with overrides, unanswered list, latency and LLM metrics | 3 | 6 | Edits persist in `config.override.json`; bad values rejected |
| T1.11 | Tamil and Thanglish pack (**only with a reviewer**) | 1 | 3 | Reviewer signs off |
| T1.12 | Real-user test: 2 to 3 people finish unaided; collect one quote | all | 2 | Notes saved; fixes made |
| 5.4 | Live link: web app on any Node host over HTTPS; agent on LiveKit Cloud agent hosting (or a container host); keys server-side, rate limit, `ADMIN_PIN` set | 3 | 3 | Live link voice works |

## 6.9 Acceptance tests and mode matrix (Tier 1)

| Mode | Keys | Expected |
|---|---|---|
| M0 | none (clean clone, no `.env`) | Tier 0; purchase by typing and by Chrome voice |
| M1 | LiveKit + Sarvam | Tier 1 voice through the room; rules for understanding; drawn avatar |
| M2 | M1 + LLM | Same, plus LLM understanding when rules are unsure; prices only from the catalog |
| M3 | M2 + avatar vendor | Full Tier 1: vendor avatar video, drawn avatar if it fails |
| M4 | LiveKit keys but no Sarvam key | Tier 0 with a "key not set" notice (the agent cannot do speech) |
| M5 | A bad or expired key anywhere | That feature falls back; notice shown; no error screen |
| M6 | Agent killed mid-session, offline, or no mic | Drops to Tier 0 or typed; purchase still completes |
| M7 | Empty-string env vars (Compose defaults) | Treated as M0 |
| M8 | LLM key only (no LiveKit) | Tier 0 voice, with LLM understanding on |

The ticket purchase must finish by voice in M1 to M3. Resolver unit tests cover every combination, including half-configured LiveKit and `false` / `true` toggles. The clean-clone Docker test covers M0; M1 to M6 are checked by hand before the video.

---

# 7. TIER 1 reference: how our design maps to LiveKit's documentation

LiveKit's docs split an agent into components. This table maps each one to our choice, so the Part 4 owner can build in the docs' own order. Sources: [Agents overview](https://docs.livekit.io/agents/), [turns](https://docs.livekit.io/agents/build/turns/), [nodes](https://docs.livekit.io/agents/build/nodes/), [text and transcriptions](https://docs.livekit.io/agents/build/text/), [avatars](https://docs.livekit.io/agents/models/avatar/), [deployment](https://docs.livekit.io/agents/ops/deployment.md), [Sarvam LiveKit guide](https://docs.sarvam.ai/api/integration/build-voice-agent-with-live-kit), [Sarvam plugin on PyPI](https://pypi.org/project/livekit-plugins-sarvam/).

## 7.1 Component map

| LiveKit component | What the docs say | Our choice |
|---|---|---|
| **Session, rooms, dispatch** | An agent server registers with LiveKit; dispatch is automatic when a user joins a room or explicit by agent name; each job runs in its own process | One room per customer session (`aiva-<session>`); automatic dispatch; agent name set for explicit dispatch if needed |
| **STT** | Sarvam plugin: realtime `STTRealtime` (Python; needs a plan with realtime streaming) and a legacy STT (the only one in Node) | Python agent with Sarvam realtime STT; language from the pack |
| **TTS** | Sarvam Bulbul via the same plugin (v1.8.6 or later for Bulbul v4-flash per Sarvam's guide) | Sarvam TTS; voice and pace from the language pack and emotion |
| **LLM step** | Models can be plugins or LiveKit Inference; `llm_node` can be overridden, and "implement a custom LLM provider without a plugin" is a listed use case | **Override `llm_node` to call our brain's `/api/turn`** and yield the reply text. The docs show no HTTP-call recipe, so this is our reading **(verify in the spike)** |
| **Function tools** | `@function_tool()` methods; HTTP via `utils.http_context.http_session()`; `ToolError`; `disallow_interruptions()` for write calls | Not used by default (the brain does tool work). Optional later: expose catalog tools for an LLM-driven mode |
| **Turn detection** | Modes: default turn-detector model, `vad`, `stt`, realtime, `manual` (push-to-talk with `session.interrupt()`, `clear_user_turn()`, `commit_user_turn()`). The multimodal turn detector lists 14 languages including Hindi. Sarvam recommends `stt` turn detection with `vad=None` because its STT detects speech on the server | **Default: `manual` for the tap-to-talk kiosk. Option: `stt` per Sarvam for hands-free.** Test the default turn detector as a third option. Bengali and Marathi coverage not confirmed **(verify)** |
| **Interruptions** | `turn_handling.interruption`: `enabled`, `mode` (`adaptive` or `vad`), `min_duration`, `min_words`, `discard_audio_if_uninterruptible`; `false_interruption_timeout` and `resume_false_interruption`; `allow_interruptions=False` per call | Barge-in on with a minimum-words guard (noisy showroom); false-interruption resume on; no-interrupt on the confirmation read-back of price, quantity and phone |
| **Preemptive generation** | Covered on a separate tuning page, not confirmed | Leave off; evaluate in the spike if latency is above target **(verify)** |
| **Silence reprompt** | Docs expose an `away` user state and turn limits, but no silence-reprompt timeout was found | The **agent owns the 8 s and 30 s clocks during a live session** (using the `away` state or its own timer) and posts `idle_8s` / `idle_30s` to `/api/turn`; the kiosk clock runs in Tier 0 and shows the countdown **(verify)** |
| **Noise** | Enhanced noise cancellation is a LiveKit Cloud feature; self-hosted availability not stated | Browser `noiseSuppression` always on; enable Cloud noise cancellation if we are on LiveKit Cloud **(verify)** |
| **Transcripts and text** | Transcriptions use the `lk.transcription` text stream; agent speech is synced word by word; frontend uses `registerTextStreamHandler`; text input arrives on `lk.chat` | Subtitles and live transcript read `lk.transcription`; typed input may use `lk.chat` or go to `/api/turn` directly |
| **Structured data to the UI** | The pages read do not document a JSON view-model API; text streams and RPC exist | Publish the `TurnResult` view model on a custom text-stream topic (for example `aiva.view`) or use RPC **(verify)** |
| **Avatars** | A separate avatar worker participant publishes synced audio and video; the frontend finds it via `lk.publish_on_behalf`. Providers listed: Anam, Avatario, AvatarTalk, Beyond Presence, bitHuman, D-ID, Keyframe, LemonSlice, LiveAvatar, Protoface, Runway, Simli, Spatius, Synthesia, Tavus, TruGen; Python and Node support varies by provider | Pick one in the spike by Python support, Hinglish lip-sync, cost and latency; the drawn avatar stays as fallback |
| **Deployment** | LiveKit Cloud hosts agents with one CLI deploy (secrets, builds, logs); self-hosting is a Dockerfile on any container platform with outbound WebSocket only, a long shutdown grace period, and about 4 cores and 8 GB per server for 10 to 25 jobs | Local: `docker compose --profile voice up`. Live link: LiveKit Cloud agent hosting (simplest) or a container host |
| **Testing and observability** | Agent Console and observability are mentioned; the testing section was not read | Use Agent Console in the spike; add latency metrics to the admin **(verify)** |

## 7.2 Why the agent owns the idle clock in Tier 1
The agent controls speech, so it knows when the assistant has finished talking and when the customer has been silent for 8 s. Having the kiosk send idle events while the agent is mid-sentence would cause overlap. The kiosk keeps its own clock only for Tier 0 and for the countdown banner.

## 7.3 Plan B if the spike fails (not built by default)
If the Sarvam plugin or our plan's realtime access does not work, or Hinglish quality or latency fails the spike, build the lightweight path: Next.js routes `/api/stt` and `/api/tts` that proxy to Sarvam, a browser recorder (`MediaRecorder`), and lip-sync from audio level. It runs in the same container with no LiveKit. This is a contingency only and is **not** scheduled unless T1.0 fails.

## 7.4 Things to verify in the spike (T1.0)
- Our Sarvam account has **realtime streaming** STT, and which model names it accepts (the docs conflict between saarika v2.5, saaras v3 and v4).
- The plugin version (1.8.6 or later for Bulbul v4-flash) installs cleanly in our Docker image.
- Hinglish and Hindi quality on our own phrases; whether the default turn detector or `stt` mode ends turns more reliably than `manual`.
- Overriding `llm_node` to call `/api/turn` works and streams the reply.
- The interim-transcript event for live BROWSE search.
- The custom text-stream or RPC route for the view model.
- Round-trip latency against the 1.5 s target, with and without the avatar vendor.
- Avatar vendor choice, cost and latency; Cloud noise cancellation availability.

---

# 8. Admin dashboard: consolidated spec

The manager's needs: see how it is doing, switch features on and off, change what the assistant says and shows, see what it could not understand, and handle problems.

| Page or control | Tier | Priority | What it does |
|---|---|---|---|
| Overview | 0 | Must | Sessions, conversion (orders / sessions), handoffs, languages used |
| Funnel | 0 | Must | Drop-off by flow state (bars) |
| Sessions | 0 | Must | Recent sessions with state, language, outcome (phone masked) |
| Module toggles | 0 | Should | On or off for keyless modules, next session |
| Providers and agent status | 1 | Must | Active provider per capability, `key_not_set`, worker connected, rooms, last error, connection test |
| Keyed toggles | 1 | Should | `true` / `false` / `auto` for the agent, LLM and avatar vendor |
| Config editor | 1 | Should | Persona, thresholds, turn-taking mode, upsell, visual, languages, active pack; saved to `data/config.override.json` with validation; reset to defaults |
| Unanswered utterances | 1 | Should | Low-confidence phrases to turn into aliases and lexicon entries |
| Latency, fallbacks, LLM usage | 1 | Should | End of speech to first audio, fallbacks to Tier 0, LLM calls and tokens |
| Catalog view and CSV import | 0 and 1 | Later | View items, import a CSV |
| Admin protection | all | Must on public link | `ADMIN_PIN` required for writes when set |

Data: all metrics come from the event bus and `data/events.jsonl`; the dashboard never computes business logic itself. A demo admin without a PIN is read-write locally with a banner.

---

# 9. Delivery

## 9.1 Schedule (IST)
| Window | Plan |
|---|---|
| 28 Nov afternoon and evening | Approvals, first-hour tests, Docker gate on a second machine, review the contract; **start the Tier 1 spike (T1.0) as soon as Part 4 has an owner** |
| 29 Nov 9 am to 1 pm | Tier 0 engine and kiosk shell in parallel; Tier 1 agent in parallel if staffed |
| 29 Nov 1 to 6 pm | Tier 0 packs, UI, voice, checkout, admin; first integration at 1 pm |
| 29 Nov 6 to 8 pm | Integration, clean-clone test; **Tier 0 freeze about 8 pm** |
| 30 Nov 9 am to 1 pm | Tier 1 integration, resolver and admin panels, LLM adapter, real-user test |
| 30 Nov 1 to 6 pm | Video (keyed build), deck, README, final clean-clone test, **submit by 6 pm** |
| 30 Nov 6 pm to 11:59 pm | Buffer only (bounce-back fixes) |

## 9.2 Work split: independent parts

**Principle:** each part can be built, run and tested **alone**, using the agreed contract and its own mocks. Nobody waits for anyone, and no task is shared between parts. The parts meet only at four seams, frozen at the end of the first evening (task 0.3):

1. **Wire contract:** `TurnInput` and `TurnResult` (with `ViewModel` and events) between the screen and the brain. `TurnInput.system` (`idle_8s`, `idle_30s`) carries the timer events.
2. **Ports** (`apps/web/src/core/ports.ts`): `CatalogPort`, `PaymentPort`, `NotifyPort`, `SessionStore`, what the brain needs from the platform.
3. **Event bus** and `BusEvent` types: what the platform's admin reads.
4. **Provider interfaces** (`STTProvider`, `TTSProvider`, `AvatarModule`, `LLMProvider`): each one is implemented *and* used inside a single part (browser voice and drawn avatar in Part 2, the LLM in Part 1, the LiveKit voice pipeline in Part 4).

```
 PART 2: Customer Experience --- TurnInput / TurnResult over /api/turn ---> PART 1: Conversation Brain
  (screens, browser voice, drawn avatar)                                      (understand, decide, reply, LLM)
                                                                                    |  ports
                     PART 3: Platform and Business  <------------------------------+
        (catalog, payment, notify, session store, events, admin, Docker, shipping)

 PART 4: Voice agent (Tier 1: LiveKit, Sarvam, avatar vendor) --- HTTP to /api/turn only ---> Part 1's brain
```

**Rules that keep the parts independent**
- **File ownership:** edit only your own folders. A change in someone else's folder is a pull request that the owner reviews.
- **No imports across parts' internals.** The screen and the agent talk to the brain only through `/api/turn`; the brain reaches the platform only through ports.
- **Every part ships its own mock or fixture** so the others can start on day one.
- **The contract files** (`types.ts`, `ports.ts`, `providers.ts`) change only by message to the other owners, then a pull request.
- **Integration happens once**, at 29 Nov 1 pm for Tier 0 and again when Tier 1 lands: each part swaps its mock for the real thing.

| Part | Starts with (no waiting) | Needs from others before integration |
|---|---|---|
| 1 Brain | In-memory mocks of every port, a typed-sentence test harness | Nothing |
| 2 Experience | Stub mode (`ENGINE_MODE=stub`) with canned `TurnResult` fixtures per state | Nothing |
| 3 Platform | The scaffold's stub `handleTurn`, a seed script that writes sample `events.jsonl` | Nothing |
| 4 Voice agent | The stub engine over HTTP | Nothing |

### Part 1: Conversation Brain (owner: Hursun)
Understands what the customer said and decides what happens next, including the LLM.
- **Owns:** `apps/web/src/{nlu,flow,engine}`, `apps/web/src/modules/{llm,emotion}`, `packs/lang/`, and per pack the behavior files `flow.json`, `persona.json`, `upsell.json` and `slots.json` (how each slot is read from speech, with place and choice aliases) (`packs/vertical/<id>/`).
- **Consumes:** the ports (catalog, payment, notify, session store) and the event bus, injected, never imported from Part 3.
- **Ships for others:** `engine/testing/` in-memory mocks for every port, contract tests that check engine output against the `TurnResult` schema.
- **Tasks:** Tier 0: 0.4a, 1.0, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1b, 2.2b, 2.9. Tier 1: T1.8, T1.11.
- **Done when:** typing a sentence in the harness shows the right slots, state, reply and events; a typed purchase finishes in both packs; two misses give tappable options; the LLM adapter falls back to rules without a key.

### Part 2: Customer Experience (owner: Shivang Kher)
Everything the customer sees and hears in Tier 0: screens, browser voice, drawn avatar, and the transport selector.
- **Owns:** `apps/web/src/components` (except `realtime/`), `apps/web/src/app/page.tsx`, `apps/web/src/modules/{avatar,tts,stt}`, `packs/vertical/<id>/visual.json`, `apps/web/fixtures/turns/`.
- **Consumes:** only `/api/turn` (`TurnResult`) and `/api/health` for the mode banner.
- **Ships for others:** one canned `TurnResult` fixture per flow state, and a stub mode so anyone can see every screen without the engine.
- **Tasks:** Tier 0: 0.4b, 2.0, 2.3, 2.4, 2.5, 2.6, 2.6b, 2.7b. Tier 1: T1.7. Shipping: 5.1 video, 5.2 deck, 5.6 field interviews.
- **Done when:** every screen follows the selected language; the typed path completes a purchase with no mic; subtitles always show; the idle clock sends `idle_8s` and `idle_30s`; a failed room falls back to browser speech.

### Part 3: Platform and Business (owner: Sowrerajan N)
Running it, the data, the money, and shipping.
- **Owns:** repo root files, `apps/web/src/core`, `apps/web/src/app/api/{turn,health,config}`, `apps/web/src/modules/{catalog,payment,billing,notify,analytics,admin}`, `apps/web/src/app/admin`, `packs/vertical/<id>/catalog.json` and its schema, `scripts/`, `data/`, README, deck.
- **Consumes:** only the `handleTurn(input)` signature; the scaffold stub already works.
- **Ships for others:** real implementations of the ports, the composition root in `/api/turn`, the provider resolver and `/api/health`, the seed-events script.
- **Tasks:** Tier 0: 0.2, 1.1, 1.1b, 1.7, 2.1a, 2.2a, 2.7, 2.8, 3.2, 3.3, 3.4. Tier 1: T1.10, 5.4. Shipping: 5.3 README, 5.7 switch the repo to public. Everyone shares 5.5 (final test and submit).
- **Done when:** a fresh clone with no `.env` shows the kiosk on `localhost:3000`; the admin reads real or seeded events; one config value flips the pack; the admin shows provider and agent status.

### Part 4: Voice agent, Tier 1 (owner: not assigned)
The LiveKit pipeline: Sarvam speech in and out, turn-taking, interruptions, avatar vendor, and the realtime client. **Tier 1 depends on this part having an owner.** Candidate: Dharnish1134, if the team agrees; otherwise the first person free after Tier 0, or Tier 1 is dropped (see the cut order).
- **Owns:** `services/agent/`, `apps/web/src/app/api/livekit-token/`, `apps/web/src/components/realtime/`, `apps/web/src/modules/livekit/`.
- **Consumes:** `/api/turn` over HTTP only, plus LiveKit, Sarvam and avatar vendor keys.
- **Ships for others:** a `RealtimeTransport` component with `connect()` / `disconnect()` and status events that Part 2's transport selector uses, and the `agent` Compose profile entry.
- **Works alone because:** the agent can talk to the stub engine, and a standalone test route renders the component.
- **Tasks:** T1.0 to T1.6, T1.9.
- **Done when:** the ticket purchase finishes by voice through the room with a vendor avatar; killing the agent mid-session falls back to Tier 0 without an error screen.

### Shared moments (not shared tasks)
Contract freeze (0.3), the integrations, the real-user test (T1.12), and the final clean-clone test and submit (5.5).

## 9.3 Sync points
| When | Check |
|---|---|
| 28 Nov, end of evening | Docker gate green on a second machine; contract agreed; everyone can run the repo; Part 4 owner decided |
| 29 Nov, 1 pm | First integration: Part 2 switches from the stub to the real engine; typed ticket purchase works |
| 29 Nov, 6 pm | Clean-clone Docker test on a second machine |
| 29 Nov, 8 pm | **Tier 0 freeze.** Only bug fixes after |
| 30 Nov, 9 am | Tier 1 integration; confirm keys work |
| 30 Nov, 1 pm | Real-user notes in; video recording begins |
| 30 Nov, 5 pm | Final clean-clone test; submit by 6 pm |

## 9.4 Cut order (if behind)
1. Avatar vendor (the drawn avatar stays).
2. Tier 1 extras: latency and LLM-usage panels, catalog CSV import page, LLM rephrase, unanswered list.
3. The LLM adapter.
4. Tamil and Thanglish.
5. Config editor (keep the providers and agent panel and toggles).
6. Tier 1 as a whole if the spike fails (Plan B is a separate decision), then second-pack extras and avatar moods.

**Never cut:** the keyless Docker start, the typed and tap path completing a purchase, one complete voice flow in Chrome, staff handoff, the 8 s and 30 s timers.

## 9.5 Working agreements
- Small commits; `main` always passes the Docker gate. If a change breaks the clean-clone test, fix or revert first.
- Never commit keys or a real `.env`. Keys live server-side only.
- Changing a contract file (`types.ts`, `ports.ts`, `providers.ts`) needs a message to the other owners. Edit only your own folders; changes elsewhere are a pull request the owner reviews.
- Each person reviews one other part daily. If a part finishes early, help the next lane.
- Stuck more than 45 minutes: say so and cut by the order above.

## 9.6 Shipping work items (all tiers) and load check

| ID | Task | Part | h | Done when |
|---|---|---|---|---|
| 5.1 | Record and upload the video (Tier 1 build, 3 minutes or less) | 2 | 2 | Public or unlisted on YouTube |
| 5.2 | Deck (PDF, text, 30 pages or less, 10 MB or less) | 2 | 2 | Covers the four required topics |
| 5.3 | README: how to start, Chrome required, demo sentences, what is simulated vs keyed, what each tier does | 3 | 1 | A teammate follows it cold |
| 5.4 | Live link (listed in 6.8) | 3 | 3 | HTTPS, same code as the repo |
| 5.5 | Final clean-clone test and submit by 6 pm | all | 1 | Submission verified |
| 5.6 | Field interviews: 3 to 5 people (10.5) | 2 | 2 | One usable quote saved |
| 5.7 | Switch the repo to public; decide whether `PLAN.md` stays | 3 | 1 | Public, no keys committed |

| Part | Owner | Approx. hours (all tables) |
|---|---|---|
| 1 Conversation Brain | Hursun | 28 |
| 2 Customer Experience | Shivang Kher | 26 |
| 3 Platform and Business | Sowrerajan N | 32 |
| 4 Voice agent (Tier 1) | unassigned | 20 (gated by the spike) |
| Together | everyone | 5 (contract review, integration, real-user test, final test) |

If one part runs over, move tasks by the cut order (9.4) or have a finished part take a task from the table; never share a task halfway.

## 9.7 How the split happens, step by step

**Step 0: onboard (15 minutes each, in parallel).**
1. Accept the GitHub invitation, clone `Dunking-Dunk/flowstate-aiva`, run `cd apps/web && npm install && npm run dev`, open `http://localhost:3000` and confirm the kiosk shell loads.
2. Read `README.md` and PLAN sections 3, 4, 9.2 and the chapter for your part.
3. Confirm your part and owner name in the group chat. Settle the Part 4 owner (or drop Tier 1) before anyone starts Tier 1 work.

**Step 1: contract freeze (30 minutes, all three).** Read `apps/web/src/core/types.ts`, `ports.ts` and `providers.ts` together. Each owner says what they consume and what they provide, and any change is made now. After this, contract files change only by message to the other owners and a pull request.

**Step 2: first two hours, per part (no waiting on anyone).**
| Part | First tasks |
|---|---|
| 1 Brain | 0.4a speak and save the phrase fixtures; 1.0 mocks of every port and the typed-sentence harness; first failing tests for the normaliser (1.2) |
| 2 Experience | 2.0 stub mode and one `TurnResult` fixture per state; skeletons of the greeting and browse screens (2.3); 0.4b voice and mic checks |
| 3 Platform | Start Docker Desktop and run the clean-clone test (0.2); 1.1 config schema and loader; 1.1b seed-events script |
| 4 Voice agent | T1.0 spike: create the LiveKit and Sarvam test setup, a hello agent, and settle the (verify) items in chapter 7 |

**Step 3: working method.**
- **Branches:** `part<N>/<task-id>-<short-name>` (for example `part1/1.2-normaliser`). Open a pull request into `main` for every task; small pull requests, merged the same day.
- **Merge rule:** typecheck and tests pass, and the Docker gate is not broken. Do not push straight to `main`, and never force-push it.
- **Reviewers (one per pull request):** Part 1 is reviewed by Part 2, Part 2 by Part 3, Part 3 by Part 1, Part 4 by Part 3 (compose and deployment) with Part 1 reading the brain bridge. A pull request that touches a contract file also needs approval from every owner it affects.
- **Ownership:** edit only your own folders. Need a change somewhere else? Open an issue or a pull request for its owner to review.

**Step 4: daily rhythm.** A 10-minute check-in at the start of each day (what I finish, what blocks me), the integration check at 1 pm, and a clean-clone Docker test at the end of each day. Anyone blocked more than 45 minutes says so, and the cut order decides what moves.

**Step 5: integration.** At 29 Nov 1 pm, Part 2 swaps its stub for the real engine, Part 1 swaps its mocks for the real ports, and Part 3 wires `/api/turn` to the engine. Tier 1 integrates on the morning of 30 Nov when Part 4's agent talks to the real brain. After the Tier 0 freeze (29 Nov about 8 pm) only bug fixes merge.

**Step 6: done means done.** A part is finished when its "Done when" checks in 9.2 pass, its tests are in `main`, and its folder's README says how to run it.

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
| 0:20 to 1:30 | Ticket purchase in Hinglish, voice end to end (Tier 1 build, with interruption) |
| 1:30 to 1:55 | A line in Hindi; misheard-input recovery; call for staff |
| 1:55 to 2:20 | Admin dashboard: status, toggles, funnel |
| 2:20 to 2:45 | Config switch to `tv-retail`; one TV purchase |
| 2:45 to 3:00 | Roadmap (qsr, cinema), team |

Record on the keyed build. Label on screen anything that needs keys and anything simulated (payment, WhatsApp/email).

## 10.3 Deck outline (text-first, 30 pages or less, 10 MB or less)
1. **Problem and solution:** people who can't or won't use an app face queues and language friction at counters. Evidence below, labelled by confidence.
2. **Users and addressable market:** first-language speaker counts from Census 2011 (state which definition of "Hindi" is used; verify against official tables); offline TV share from IDC. Counter-ticketing volumes are **our estimates** unless sourced.
3. **Dependencies and risks (with the tiers):** browser speech (needs internet; audio may go to the browser vendor); Tier 1 depends on LiveKit, Sarvam, an LLM and an avatar vendor (cost and availability). **Fallback:** rules, typing and touch still complete the flow with none of them.
4. **Go-to-market (proposed):** one pilot counter or showroom for two weeks, then a small multi-site pilot against comparable sites without it. Plans, not results.
5. **Likely objection:** "nobody pays Rs 50,000 at a kiosk." Holding the TV and calling a salesperson counts as success; tickets are low-value and familiar.
6. **Honesty:** what is simulated; targets are plans; vendor claims are unaudited.
7. **Roadmap:** `qsr`, `cinema`, `mall-wayfinding`, Bengali and Marathi, real payments.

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
- [ ] Sarvam: confirm realtime STT access and the model names; LiveKit: join a room from the browser; LLM: confirm a JSON-schema call.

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
| Our Sarvam plan lacks realtime STT, or model names differ from the docs | Settle in the spike; Plan B (7.3) or Tier 0 |
| Overriding the LLM node to call our brain does not stream well | Use the documented function-tool route, or Plan B |
| Avatar vendor too slow, costly or unsupported in Python | Drawn avatar |
| Tier 1 has no owner (Part 4) | Tier 0 ships alone; Tier 1 dropped or picked up by whoever is free |
| Tamil compound number words and Thanglish | Table-driven tests; a Tamil speaker reviews |
| Docker fails on a clean machine | Clean-clone test at the end of each day |
| Two tiers in 2.5 days is too much | Cut order in 9.4 |
| Evidence gaps challenged | Label as estimates; show the field quote; stress the human-handoff design |

## 11.2 Open items
- [ ] Open "How builds are evaluated" on the dashboard and adjust effort to the criteria.
- [ ] **Decide the Part 4 owner** (Dharnish1134 if allowed, or Shivang after Tier 0). Tier 1 depends on it.
- [ ] Confirm whether a fourth collaborator is allowed given the registered team of three.
- [ ] Confirm our Sarvam account includes **realtime streaming** STT access and which model names it accepts.
- [ ] Pick the avatar vendor and get its key (candidates in 7.1; confirm Python support, cost and latency).
- [ ] Pick the LLM provider and model (`LLM_PROVIDER`, `LLM_MODEL`).
- [ ] Verify the items marked (verify) against current Sarvam and LiveKit docs during the spike.
- [ ] Name a Tamil-speaking reviewer, or drop Tamil and Thanglish.
- [ ] Decide whether to host a live link, and where the web app and agent run.

## 11.3 Team approval
- [ ] Shivang Kher   - [ ] Sowrerajan N   - [ ] Hursun
- Approving means agreeing to the two tiers, the stack, the schedule, the work split and the cut order.
