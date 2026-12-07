# From prototype to a product a shop can run

Written 6 December 2026, updated the same day: **Tier 1 (the live assistant) is the product, and the goal is a reply in about one second.**
Offline mode (what we called Tier 0) is only the safety net for when the network, the voice service or the model is down.
Based on a read of the current code (nothing was changed) and what we measured while building and deploying.
Effort is S (about 1 to 3 days), M (about a week), L (more than a week) for one person. Dates are left out until we know the next deadline.

## 1. Where we are, in facts

| Area | Today | Why it blocks a real shop |
|---|---|---|
| Speed | A model-led sentence took **2.5 to 9 s** on a free-tier key. One model call is 1 to 2 s, and a turn can make up to 3 calls plus a wording call. `min_endpointing_delay` adds **0.7 s** to every turn. Model calls wait up to **8 s** before giving up. The free tier returned 429 and 503 errors | Customers hear silence. Far from one second |
| Tiers | For the metro guide and TV agent the model already leads (rules keep confirm, pay and yes or no); for the demo counter the rules answer first and the model only rewords. The words and defaults still treat Tier 1 as the extra: `.env.example` ("optional alternative"), `docker-compose.yml` ("Keys below are optional"), the admin's "Optional features", and the keyless start is the default | **Tier 1 is required** for a store. **Tier 0 is the optional one**: a trial mode and the fallback. The wording and the defaults should say so |
| Data | JSON files in `packs/` and `data/`. Conversations and events are JSONL files read **in full** on every admin page load. Orders, sessions and the agent's status live in the app's **memory** | Lost on restart, cannot run two copies, no backups, no history |
| Knowledge | Catalog, stations and places are structured data. Tone is one editable prompt. No FAQs, policies, store facts or documents | The assistant cannot answer "what is your return policy?" and nobody can teach it |
| Configuration | `tenant.config.json` + `data/config.override.json` + a settings page with module toggles, thresholds and speech providers | Built for developers. No draft, no undo |
| Admin | One shared PIN. Pages: overview, conversations, catalog, places, settings. Overview already has a funnel and "what shoppers asked" | One password for everyone, no roles, no live view, no staff inbox, desktop-first |
| Staff handoff | Raises an event and shows a banner on the kiosk. `notify` is simulated | Nobody is told that a customer is waiting |
| Model code | All four model calls in the agent are written for Google's API | Switching to OpenRouter needs a model layer, not a setting |
| Payment, receipts | Demo QR and simulated WhatsApp | Cannot take a real order |
| Quality | 619 web tests and agent tests, but **no CI**, no staging, no error tracking, no licence file | Every release is by hand |
| Licences | `brunette.glb` (the 3D avatar) was non-commercial only (replaced by the CC0 `mpfb.glb` on 8 December) | Blocked paid use until replaced |

What already helps: the engine uses **ports** (`CatalogPort`, `SessionStore`, payment, notify), so storage can change without touching the conversation logic. Prices, fares and payment are already code-owned, never the model's. The agent already falls back to the store's own line when the model fails.

## 2. The target

A customer speaks; **the assistant starts answering within about one second**, in their language, with facts that can never be invented.
A shop manager signs in on a phone and sees **today**: sales, who is waiting for staff, what customers asked that the assistant could not answer. They change a price or an FAQ and it is live in seconds.

### What "one second" means (to agree with the team)

| Measure | Target | Why |
|---|---|---|
| **Time to first sound**: from the end of the customer's speech to the assistant's first audio | **p50 ≤ 1.0 s, p95 ≤ 1.8 s** | This is what a customer feels |
| **Time to the answer**: until the real content is on screen and being spoken | p50 ≤ 1.5 s, p95 ≤ 2.5 s | A short acknowledgement ("sure, let me look") can open a turn that needs a lookup, but it must not hide a slow answer |

This is a hard target, not a promise. We have **not** measured Sarvam's speech-to-text delay, and the speech-to-speech route (below) is untested. The plan therefore starts by measuring, and we judge the target against real numbers after phase 0.

### Where the time goes, and a budget that fits

| Stage | Today | Target | How |
|---|---|---|---|
| Wait to decide the customer has finished | 0.7 s, fixed | 0.25 to 0.35 s | a turn-detection model or the speech service's end-of-speech signal |
| Speech-to-text final | not measured | ≤ 0.15 s | measure Sarvam against alternatives; use partial text early |
| Decide what to do (rules, or one model call) | 1 to 2 s per call, up to 3 calls | ≤ 0.4 s, **started before the customer finishes** | speculation, a fast model, one call |
| Run it in the engine (HTTP) | small, not measured | ≤ 0.05 s | same server, open connection |
| Words (wording call) | up to 3 s | 0 s on the critical path | speak the store's own guarded line at once |
| Text-to-speech first audio | Sarvam says under 250 ms (vendor claim, not measured here) | ≤ 0.25 s | streaming, sentence by sentence |

Added up without speculation that is about 1.2 s; with the decision started early it can reach about 0.8 s. These are design targets to check, not results.

## 3. Workstreams

### A. The one-second pipeline (L, start now, one person full time)

**Done so far (6 December):** A0 is partly built (the agent logs `timing:` lines: how long it waited for the end of the sentence, how long it took to decide and word the answer, and the voice's first sound, about 0.25 s). A1 is built: `services/agent/llm.py` sends the agent's model calls through OpenRouter (lead `google/gemini-3.5-flash-lite`, two fallbacks, 3 s limit, circuit breaker), chosen with `scripts/bench_models.py`. In that benchmark the lead model picked the right tool 99% of the time in about 0.45 s. Part of A5 and the start-up fixes of A7 are built. Still to do: the rest of A0, A2, A3, A4.

**A0. Measure first (S).** Log a time for each stage of every turn into `events`: end of speech, text final, decision start and end, engine, first sound. Add a **replay harness**: about 60 recorded sentences (English, Hindi, Tamil) fed through the real pipeline, run on every change, giving p50 and p95. Without this we are guessing.

**A1. A fast, paid model with a fallback chain (M).**
- Quick win with no code: turn on billing for the Gemini key (ends the 429 and 503 errors).
- Build a **model layer** (`llm.py`) in the agent: one OpenAI-style tool-calling interface with adapters for Gemini and OpenRouter, so the four call sites stop caring who answers. Our guards stay exactly as they are.
- **Time limits that fit the goal:** wait at most about 1.2 s for the first token, then switch to the second model, then to the store's own line. Today the wait is 8 s. A **circuit breaker** skips a failing model for 60 s so customers never wait on it.
- **Choose models by our own test** (about 100 real sentences in English, Hindi and Tamil with the correct tool each time), judged on time to first token p50 and p95, tool-call accuracy, wording in Hindi and Tamil, and cost per conversation. Candidates: a paid Gemini Flash-class model, a Claude Haiku-class model, a small GPT-class model, one open model on a fast host. One test found small models reaching first token in under 600 ms from one location ([source](https://dev.to/kunal_d6a8fea2309e1571ee7/llm-latency-benchmarks-2026-6-levers-to-hit-sub-500ms-ttft-386o)); treat that as a hint, not a result.
- **OpenRouter** gives fallback between models (`models` array), provider choice by speed (`provider.sort: "latency"` or soft limits such as `preferred_max_latency`), `require_parameters` so a model without tool calling is never picked, and `data_collection: "deny"` or `zdr: true` ([docs](https://openrouter.ai/docs/guides/routing/provider-selection)). `:nitro` sorts by tokens per second, not time to first token. Prompt caching depends on the model ([docs](https://openrouter.ai/docs/guides/best-practices/prompt-caching)). It adds one network hop; one benchmark found it not slower to first token ([Opper](https://opper.ai/blog/llm-router-latency-benchmark-2026)), a single study. Customer sentences go to a third party: the "never send a phone number, name or address" rule stays.

**A2. Latency-first behaviour (M).** The model **leads every turn** (that is the product), and rules stay as the instant path only where they are certain: confirm, pay, yes or no, taps, the add-on answer.
- **One model call, then speak.** The model picks the tool; the engine runs it; the **store's own line is spoken at once**. No second call to word it, no separate wording call. The model's extra words are used only when they can arrive in time (questions and advice, not "show all").
- **Run in parallel:** the rules check and the model call start together (today the check runs first).
- **Short answers:** small token limits and short prompts.

**A3. Start before the customer finishes (M).** LiveKit can start the model on partial text (`PreemptiveGenerationOptions`, which exists in recent versions; one community thread says it needs the speech service to send "preflight" transcripts, so **we must test it with Sarvam** ([thread](https://community.livekit.io/t/livekit-preemptive-generation-not-triggering-with-current-stt-model-missing-preflight-transcript-events/1582))). Our kiosk already receives partial captions, so we can also do it ourselves.
**Rule that makes this safe: split "decide" from "commit".** A speculative run may only *decide* (pick the tool and arguments). The engine changes state (cart, destination, step) **once**, after the final text confirms the same decision. Today a tool call changes state immediately, so this split is required first.

**A4. Speak sooner (M).**
- **Stream** the reply to the voice sentence by sentence, with the guard checking each sentence.
- **Pre-recorded acknowledgements** per language ("sure, one moment") rendered once and cached, so they play with no text-to-speech delay. Used only when the answer will take longer than about 0.7 s.
- **Shorter wait for the end of speech:** LiveKit's multilingual turn detector lists Hindi but, in what I found, **not Tamil** ([docs](https://docs.livekit.io/agents/logic/turns/turn-detector)). For Tamil use the speech service's own end-of-speech signal or a tuned voice-activity setting. Needs tests on real Hindi and Tamil speech: 0.5 s split "two tickets to Central" into two turns before.
- **Optional:** send the same request to two models and use the first answer (costs more).

**A5. Warm and close (S).** Keep model connections open and warm them when a room opens. Put the app, agent, database and model in the same region. Keep the long unchanging part of the prompt (instructions, catalog) first so providers can cache it. Send the metro dataset as a compact list, not 52 KB.

**A7. Starting a conversation (S, partly done).** The first conversation felt slow. Measured from a test client that joins a room as the kiosk does (token, room, agent):

| Step, from the tap | Measured |
|---|---|
| token, then in the room | 0.03 to 0.07 s, then 0.2 to 0.5 s |
| the agent appears in the room | 0.6 to 1.5 s |
| the agent can really listen (first status) | about 0.9 to 1.0 s after the tap |
| first model call of a new room | about 0.97 s, against 0.5 s for the next ones (the handshake) |

What was wrong: the agent showed up about a second before it could answer, and anything sent in between was **dropped** (a typed question, a tap; spoken words before listening starts are lost the same way). The kiosk also said "Listening" the moment the microphone was tapped.
Also found: the first answer to "how do I get to Guindy?" was **10 to 12 seconds of speech** (route, stops, fare and a question), and the customer waits for all of it before the next turn. The metro guide now says one or two short sentences (about 6 seconds); the route card on screen carries the details. The TV agent keeps its longer answers.
Built: the agent holds early input until it is ready; sets itself up in parallel (store names and role together); opens the model connection and reads the metro data before the first question; the kiosk waits for the agent's first status before saying "Listening", shows "Connecting…" meanwhile, and fetches the voice library while idle. **Not yet checked in a real browser** (the browser steps: library download, microphone start, WebRTC connection).
Still to do: measure the browser side with real timings; start the room as the customer approaches or touches the screen, not at the microphone tap (costs LiveKit minutes: decide with the numbers); keep a standby room only if the measurements justify it.

**A6. Time-boxed experiment: speech-to-speech (S to M).** Google's Live API supports Hindi and Tamil and function calling ([docs](https://firebase.google.com/docs/ai-logic/live-api/limits-and-specs)) and skips the separate speech-to-text and text-to-speech steps, which could beat one second. Against it: the model speaks directly, so **our check of its words before they are spoken cannot run**, and the docs list a model whose retirement date is 13 December 2026 (verify the current model). Spend 2 to 3 days to measure it, and use it only if the guard problem has an answer.

Expected result after A0 to A5, to be confirmed by the harness: rule and tool turns near 1 s to first sound, advice and question turns near 1.5 s with an acknowledgement.

**A6 result so far (6 December): not measured, blocked by the key.** Google's live-audio documentation (checked 6 December) confirms what the plan assumed: one WebSocket, 16 kHz audio in and 24 kHz audio out, function calling, about 70 languages (Hindi and Tamil are not named on the overview page, so check the capabilities page). The overview page shows one model name, `gemini-4-live`, and no retirement date; the older 13 December 2026 retirement note was not found again, so look at the model list when testing. **Test not run:** the Gemini key in `.env` is rejected by Google ("API key not valid"), and OpenRouter does not offer the live-audio protocol. To run it we need one valid Google key with billing. Recipe, 1 to 2 days: send 20 recorded questions (English, Hindi, Tamil) and record time to first audio byte, whether the tool call is right, and the Hindi and Tamil quality. **Go only if** p50 is under 0.8 s **and** the words can be checked before they are heard (for example the model only calls tools and our own store lines are spoken, so the model never speaks free text). Otherwise drop it and keep the pipeline.

### B. Tier 1 as the product, offline mode as the safety net (M)

| Level | Happens when | What the customer gets | Status |
|---|---|---|---|
| **Live assistant (Tier 1)** | normal | the one-second assistant | the product |
| **Model down or slow** | model errors or takes over about 1.2 s | the store's own lines, same screen, same voice, no pause | partly built (the 8 s wait is too long) |
| **Voice service or LiveKit down** | the room cannot be joined or drops | typing and tapping, browser voice | built |
| **Internet down at the shop** | no route out | a local copy of the app in the shop, with the catalog and FAQs, answering by rules; orders queue and sync | not built (needs the database plan) |

- **Tier 1 is required, Tier 0 is optional.** A store runs the live assistant. Offline mode is optional: it is how someone tries the repository with no keys, and what a kiosk drops to when something fails.
- **Production switch** (`AIVA_REQUIRE_LIVE=true`): when the live assistant is not running, the health check says "degraded", the admin shows a red banner and an alert goes out. Setup treats a missing LiveKit, Sarvam or model key as an error to fix, not a choice. The keyless start stays only for people who just try the repository.
- **Wording to change:** `.env.example` ("optional alternative"), `docker-compose.yml` ("Keys below are optional"), the admin's "Optional features", and the README and pop-up, which should call them **Live assistant** (required) and **Offline mode** (optional), not Tier 1 and Tier 0.
- The kiosk shows a small, calm notice when it drops to offline mode, and returns by itself.

### C. Data: a real database (L)

**Choice:** Postgres, owned by the Next.js app. The Python agent keeps talking to the app over HTTP, so it stays free of database code. Use a managed Postgres in India (for example Neon, Supabase or RDS in Mumbai: compare prices when we choose). Do not share the timetable app's Postgres.

**It must not add delay to a turn.** The catalog, knowledge entries and settings are **cached in memory** in the app and the agent and refreshed when they change. A normal turn makes no database query.

| Table | Holds |
|---|---|
| `orgs`, `stores`, `kiosks` | who owns what, device pairing and last seen |
| `users`, `memberships` | people and their role per store |
| `catalog_items`, `catalog_history` | items, prices, stock, per store, and every price change |
| `places`, `stations` | the metro dataset, per city |
| `knowledge_entries`, `knowledge_chunks` | see D |
| `settings_versions` | one row per published configuration: draft, published, who, when |
| `sessions` | live conversation state with an expiry (Redis only if measurements say so) |
| `conversations`, `turns`, `orders`, `order_lines` | everything that is now JSONL, **with the per-stage times from A0** |
| `handoffs` | staff calls: waiting, claimed, resolved, by whom, how long |
| `audit_log` | every admin change: who, what, before and after |

**Migration without downtime:** (1) add the adapters behind the existing ports (`PostgresCatalog`, `PostgresSessionStore`, a Postgres logger) next to the file versions; (2) an import script from `packs/*.json` and `data/*.jsonl` (the seed data stays in the repo as templates); (3) write to both for a week and compare; (4) switch reads; (5) replace the full-file reads in the admin with SQL and a daily rollup; (6) daily backups with point-in-time recovery, and test one restore. Also remove the "demo only" requirement from the catalog schema and add a CSV import.

### D. Knowledge base (M to L)

| Kind | Examples | Stored as | Answered by |
|---|---|---|---|
| Exact facts | prices, stock, fares, hours, warranty | tables (C) | code, never the model |
| Questions and answers a manager writes | return policy, delivery, EMI, parking | `knowledge_entries` with tags and languages | match, then the model words it |
| Documents | brochures, FAQ pages, policy PDFs | chunks with embeddings (`pgvector`) | retrieval, then the model answers **only from the chunks** |

**Speed:** the Q&A entries and the document chunks' search index are **kept in memory**, so a lookup takes a few milliseconds and does not add to the second. Embeddings are made when a manager saves, never during a call.

**The loop that makes it improve (build early):** every question the assistant could not answer lands in an **Unanswered questions** list on the manager's dashboard, grouped by meaning, with one button: "Add an answer". The next customer gets it.

Safety: a knowledge snippet can never override a price, stock or payment fact, and a manager's text is checked for instructions meant for the model.

### E. Configuration the shop can understand (M)

| Layer | Who changes it | Where |
|---|---|---|
| Secrets and infrastructure (LiveKit, Sarvam and model keys) | the person deploying | environment only. The admin shows **status** ("connected, last used 3 min ago, median reply 0.9 s"), never the value |
| Store settings (name, hours, languages, greeting, voice, handoff rules) | the manager | the admin, saved in `settings_versions` |
| Assistant behaviour (personality, what to push, what never to say) | the manager, from templates | the admin, with a **test chat** beside it |

- A **setup wizard**: store details -> import catalog -> add 10 FAQs -> pick voice and languages -> try it in the test chat -> pair a kiosk -> go live.
- **Draft, preview, publish, roll back.** Today a save is live at once and cannot be undone.
- **Presets** by business type (electronics, metro, pharmacy, restaurant). With all keys set the default is already the Chennai Metro guide, Sarvam and open conversation.
- Module toggles and thresholds move under **Advanced**, with the recommended value shown. Errors in plain words. Per-store settings.

### F. The manager's dashboard and controls (L)

Roles: **Owner** (everything, billing, users), **Manager** (catalog, knowledge, assistant, insights, handoffs), **Staff** (handoffs, read-only elsewhere). Replace the shared PIN with accounts through a hosted sign-in service (email link or Google). Keep the PIN only for the public demo.

| Page | What the manager sees and can do |
|---|---|
| **Today** | sales, orders, conversion, customers served, **median reply time**, staff calls waiting, kiosks online, the 3 things to act on |
| **Staff calls** | a live inbox: who is waiting, what they asked, "I'm coming", resolve. WhatsApp or email alert when a customer asks for help |
| **Orders** | list and detail, status, print, export |
| **Conversations** | search, filter by outcome, language or **slow reply**, flag a bad answer |
| **Catalog** | edit price and stock inline, images, bulk import and export, "assistant notes" per item, price history |
| **Knowledge** | Q&A, documents, the unanswered-questions list, a test box |
| **Assistant** | personality, greeting, languages, voice, things never to say, test chat |
| **Insights** | funnel, top asked, items nobody buys, busy hours, language mix, revenue per item |
| **Kiosks** | online or not, version, language, restart remotely, pairing code |
| **Team**, **Usage** | invite and roles; model and voice minutes and cost per day |

Controls enforced in **code**, not in the prompt: a discount range per item or order, items the assistant may or may not upsell, opening hours, which languages are on.
Design: one design system (shadcn/ui on Tailwind is already in use), mobile-first, empty and loading states, a help hint on every page. Test with two real shop managers before building more.

### G. Making it dependable (M, alongside)

| Item | What | Effort |
|---|---|---|
| CI | GitHub Actions: type check, web tests, agent tests, build the images, **and the replay harness from A0**, on every pull request | S |
| Staging | a second deployment of the same images with test keys | S |
| Alerts | uptime check on `/api/health`; error tracking (for example Sentry); a message when the agent has not checked in for 2 minutes, the model returns errors, or **median reply time passes 1.5 s** | S |
| Logs, backups, releases | structured logs kept 14 days; database and `data/` backups; version on every image and a one-command rollback | S |
| Kiosk app | full-screen mode that restarts itself, device pairing, mute while the assistant speaks, remote restart | M |
| Security | per-user sessions with `Secure` cookies (done), rate limits per kiosk, secrets manager, dependency scanning, privacy and retention page (DPDP Act consent and deletion) | M |
| Capacity | 1 core is not enough for several live rooms: measure rooms per core, then size the server | S |

### I. Free web search pack (S to M, once the TV pack matters)

**Why:** "explain OLED" today needs Google's own API (search grounding), so it is off when the model goes through OpenRouter. The Chennai Metro guide does not use it; the TV agent does. The answer must stay safe: never a price, offer, link or advice to buy, and it names the site it used.

**Build a small search layer (`web.py`) with providers behind one interface:**

| Provider | Cost | Use |
|---|---|---|
| **Wikipedia** (its public REST API) | free, no key | first choice for definitions ("what is OLED"). Rate limits not checked yet |
| **[Tavily](https://dev.to/build996/tavily-vs-brave-vs-exa-free-search-apis-for-ai-agents-59m1)** | about 1,000 free searches a month with a key (sources agree; check current terms) | wider coverage when Wikipedia has nothing |
| Brave, DuckDuckGo | sources disagree on Brave's free plan; DuckDuckGo access is unofficial | not used unless the others fail |
| OpenRouter's own web option | paid, price not checked | a later option |

**Flow:** the router marks a question as "explain" -> search -> one to three short snippets with their site -> the site must be on the pack's allowlist (`pack.json` `web.sources`) -> the model words an answer **only from the snippets**, under the existing guard (no prices, offers, links, advice) -> the site is named aloud.
**Speed and cost:** the search gets about 1.5 s, else the question is skipped politely. Answers are cached by topic for 24 hours (a repeat costs 0 ms and no quota). A daily cap and a circuit breaker (as in `llm.py`) protect the free tier. This path adds 0.5 to 1 s, so it is used only for "explain" questions, never in the main flow.
**Admin:** a switch and the allowlist, in the manager's Assistant page (F). Prices and stock never come from the web.
**Tests:** a fake provider, the guard tests reused, and one test that a free-tier limit turns the feature off quietly.
**Effort:** one day for Wikipedia only; about three days with Tavily, the cache, the cap and the admin switch.

### H. Selling and legal (M)

- **Replace the 3D avatar** (`brunette.glb`, non-commercial only) with a commercially licensed one. Done 8 December: `mpfb.glb` (CC0).
- Read the **commercial terms** of LiveKit, Sarvam and the chosen model provider; add a `LICENSE` file and third-party notices.
- **Real payment:** a UPI provider (for example Razorpay or Cashfree) in place of the demo module, then real receipts over the WhatsApp Business API. Payment stays out of the model's reach.
- **Inventory:** CSV first, then a connector for the shop's billing or POS software.
- **Cost per conversation:** add up speech in, speech out, model calls and LiveKit minutes; set a price with margin. Faster models cost differently: the A1 test records cost too.
- **Languages:** native speakers read the Hindi and Tamil replies, names and places.

## 4. Order of work

| Phase | Goal | Contents |
|---|---|---|
| **0. This week** | Know the real numbers and stop the errors | A0 timings and replay harness, A1 billed Gemini key, **A6 spike**, CI, `LICENSE`, database (local container done) |
| **1. The one-second pipeline** | Reach the target | A1 to A5, B (levels and the production switch) |
| **1b. Foundations (in parallel)** | Data survives and can be shared | C (database, caches), accounts and roles |
| **2. The manager's product** | A shop can run it | F (Today, Staff calls with real alerts, Catalog, Conversations), D (Q&A and the unanswered loop), E (wizard, draft and publish) |
| **3. Polish and trust** | Feels finished | F (Insights, Kiosks, Usage), D documents, G (alerts, staging, offline shop copy, capacity), **I (free web search pack)** when the TV pack is a priority |
| **4. Pilot** | Prove it in a shop | one real store, real payments (H), weekly review of the unanswered list and the slow turns |

**Phase 0 status (6 December).**

| Item | Status |
|---|---|
| A0 timings | agent logs `timing:` lines per stage; **replay harness built** (`scripts/replay.py`, `make replay`): sends the labelled sentences through the real pipeline and prints first-sound and on-screen p50 and p95 per language. First baseline below. |
| A1 paid, fast model | done through OpenRouter (billing on, lead model and two fallbacks, 3 s limit, circuit breaker); the Gemini key itself is no longer valid and is not needed |
| CI | `.github/workflows/ci.yml`: web types, web tests and build, every agent test, compose files parse. Runs on pull requests and on `main`. |
| `LICENSE` | added as "all rights reserved" (the safe default for a public repository); `THIRD-PARTY-NOTICES.md` lists what is bundled and what to check before selling. **Team to confirm the owner name and the final licence.** |
| A6 spike | blocked: needs a valid Google key (see A6) |
| Database | local Postgres container built and wired in (see below); hosted provider chosen at the pilot |

**First baseline (6 December, typed sentences, OpenRouter lead model, before any phase 1 change; 60 sentences).**

| Language | n | first sound p50 | p95 | on screen p50 | p95 | within 1 s |
|---|---|---|---|---|---|---|
| English | 42 | 1.63 s | 2.06 s | 1.11 s | 1.48 s | 14% |
| Hindi | 9 | 2.04 s | 2.61 s | 1.22 s | 2.11 s | 0% |
| Tamil | 9 | 1.73 s | 3.74 s | 1.12 s | 2.92 s | 0% |
| All | 60 | **1.66 s** | 2.55 s | 1.12 s | 1.85 s | 10% |

Two things this shows. (1) The voice starts about **0.5 s after the answer is on screen**: that gap is the speech service, so it is part of the budget and an acknowledgement clip is the way to hide it. (2) The screen answer takes about 1.1 s because a tool turn makes **two model calls** (choose the tool, then word the answer). Typed sentences only: speech recognition adds to this on real speech. The raw run is kept in `data/bench/` (not committed).

**Phase 1 progress (6 December), measured with the replay harness on the same 60 typed sentences.**

| Change | First sound, all languages, median | Note |
|---|---|---|
| Baseline | 1.66 s | two model calls per tool turn |
| Speak the store's line after the tool (one model call; `AIVA_REPLY_WORDING=model` undoes it) | 1.08 s | on screen 0.58 s |
| App no longer asks its own second model (`noLlm`) and builds its word lists at start-up, shared by every route | 1.13 s median, Hindi and Tamil slow turns mostly gone | the rules took 1.2 to 4.8 s the first time each language was used, and froze the app meanwhile |
| Sarvam `bulbul:v4-flash` voices for English and Hindi (v3 stays for Tamil) | English 1.06 s in a 5-sentence check | v4-flash makes the same clip about a third faster |

Still slow: about 3 of 60 sentences take 3 to 11 s, always a turn where the model chose no tool and the app's rules answered. During those turns both app calls stall together (`/api/agent/understand` times out at 2 s, then `/api/turn` takes 4 to 8 s), so the app's event loop is blocked. Suspects, not yet proven: synchronous log writes to the `data/` folder, which is a Windows bind mount on this laptop (the live Linux server would not have that), or CPU contention during the test. Next step: log the app's event-loop delay, and run the test with `data/` on a Docker volume.
Also built: the turn-end safety net (VAD only, no word model: it closes a turn when the text stops changing for 1.8 s but the detector still hears sound), everyday spoken Tamil for the metro pack and the route sentences (a native speaker should read it; the ticketing and TV packs still have the formal wording), and per-language Sarvam voice settings.

**Database (decided 6 December: a Postgres container to start with; the hosted provider is chosen at the pilot).** Built on branch `feat/postgres-data-layer`, described in `db/README.md`:

| Piece | State |
|---|---|
| Local Postgres 16 in Docker (`make db`), opt-in profile | done |
| SQL migrations (`db/migrations`), applied by the app at start-up with retries, or by `npm run db:migrate` | done: catalog (items, history), sessions, turns, events, orders and lines, handoffs, settings versions, audit log |
| Step 1, adapters behind the ports: `PostgresSessionStore` (memory is the hot copy, Postgres written behind, read only after a restart) and a Postgres catalog (loaded into memory, background revalidation, files as fallback) | done |
| Step 2, import from `packs/` and `data/` (`make db-import`), safe to run any time | done |
| Step 3, write to both (turns, events, orders, payments, staff calls, catalog changes with history, settings, audit) and compare (`make db-check`) | done, runs whenever `DATABASE_URL` is set |
| Step 4, switch reads: the turn's catalog with `CATALOG_SOURCE=postgres` | done for the catalog; sessions already read the database after a restart; the admin pages and the agent's `/api/agent/*` routes still read the files |
| Step 5, admin reads in SQL, daily rollups | not started |
| Step 6, backups with point-in-time recovery and one tested restore | not started (comes with the hosted provider) |
| Accounts (orgs, stores, kiosks, users), knowledge base, stations and places in SQL | not started (C, D, E) |

A database that is down, slow or full never reaches a customer: calls have short limits and a failure opens a 15-second circuit. 17 tests run against a real Postgres (`tests/postgres.test.ts`; CI has a Postgres service for them).
**Still to choose, at the pilot:** the hosted provider. The plan's earlier suggestion stands: check whether Neon or Supabase shows a Mumbai region on its own pricing page (free while building), or AWS RDS or Lightsail in `ap-south-1`; the code is plain Postgres, so only `DATABASE_URL` changes. Not the timetable app's database.

Split for three people: **(1)** the one-second pipeline and reliability (A, B, G); **(2)** data, accounts and settings (C, E); **(3)** the manager's screens and knowledge base (F, D).
The speed work has its own owner from day one: it is the product's main promise and the least certain part.

## 5. Decisions we need from the team

1. **What does "one second" mean to us:** time to first sound only, or also the full answer? May a short acknowledgement ("sure, one moment") count as the first sound?
2. **Which languages must meet it:** English, Hindi, Tamil? Tamil has no turn-detection model in LiveKit's list, so it is the hardest.
3. **Deadline** of the next round and what is judged (demo, pilot, or code).
4. **First customer type:** metro counter or TV showroom.
5. **Money:** database host, monthly budget, and a **model budget** per conversation. Is it fine that customer speech goes through a third-party router?
6. **Sign-in** method, and **real payment** in the pilot or still demo.
7. **Faster or more natural?** Speaking the store's own line right after the first model call saves about 0.5 s but sounds plainer than the model's own words. Streaming the model's words saves less. Which do we want?
8. **Web "explain"** in the first customer's pack, or later?

## 6. Risks

| Risk | What reduces it |
|---|---|
| One second is not reachable in every language | measure first (A0), report p50 and p95 per language, ship the acknowledgement clips, decide what to promise after phase 0 |
| Speculation changes state twice or wrongly | "decide, then commit once" rule, tests that replay a changed final sentence |
| The fast model is wrong more often | the benchmark scores tool accuracy, the guard stays, fallback to the second model |
| The model is slow or down again | paid key, 1.2 s first-token limit, fallback chain, circuit breaker, store lines |
| Customer data to a third party | no personal data in prompts, `zdr` or `data_collection: "deny"`, a clear privacy notice |
| Migration loses data | dual-write for a week, import tested on a copy, backups |
| The shared server is too small for live rooms | measure rooms per core, then move AIVA to its own server |
| The team spreads too thin | the pipeline has one owner; do phases 0 and 1 before the manager's screens |
| Avatar and voice licences | H first, before any paid pilot |
