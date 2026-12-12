# Plan: a new store is set up from the admin, with no code change

Written 12 December 2026, for the hackathon on 13 December. **Proposed. Section 0 says what is already built; nothing else here is.**

## 0. Where we start (checked in the code on 12 December)

**Already configurable, and good:**
- Three levels of settings: the install (`tenant config.json` plus `data/config.override.json`), the shop (`core/shopSettings.ts`, a strict schema with ranges, a different schema for the platform admin and for a shop manager), and the counter (a kiosk row in the database).
- A shop picks a *preset* (`packs/presets/*.json`: manner, stages, selling switches, notes) and a *vertical* (`packs/vertical/*`: catalogue, details, role). The agent reads all of it from `GET /api/agent/pack` at the start of each room, so an edit reaches the next customer.
- **Draft, publish, discard and restore already exist** for shop settings (`core/publish.ts`: `saveDraft`, `publishDraft`, `discardDraft`, `restoreVersion`, `history`; the admin has a versions list). An admin can preview a counter without recording anything (`preview`), and there is an onboarding checklist and a setup health line on the kiosk.
- The agent already holds back the customer's interruptions behind the camera and the voice (`gate_interruptions`), and has an `on_wait` hook that says something while a slow lookup runs.
- The safety design is right and must stay: **prompts are manner, never facts.** Prices, stock and the "never say booked or paid" guards are code (`chat.is_safe`, `phrasing.acceptable`, `sales.py`).

**What stops a new store from being set up without a developer:**

| # | Gap | Where it is today |
|---|---|---|
| G1 | The agent's main instructions are one fixed text. Only a 800-character "manner" per vertical is editable. | `SALES_SYSTEM`, `METRO_SYSTEM`, `chat.SYSTEM` in `services/agent` |
| G2 | The tools are a fixed list. A store cannot turn one off, rename what it shows, or add its own. | `role.TOOLS = guide, nearest, screen, advise, explain`; the sales tools in `shopper.sales_declarations` |
| G3 | What the kiosk says on its own ("Namaste. Which appliance...", "Are you still there?", "Here are 4 that fit. Say compare the first two") is written in code, for every store alike. | `components/kiosk/i18n.ts`, `engine/replies.ts` |
| G4 | The voice, the face and the name of the assistant are global. Two stores cannot have two assistants. | `SARVAM_SPEAKER`, `AIVA_VOICE_ID`, `AVATAR_ID`, face folder: all environment |
| G5 | "Storing": the only choice is "save conversations, yes or no". Nothing says what to collect (name, phone), for how long, or where it goes. | `saveConversations`; `modules/notify` has WhatsApp, email and SMS senders that no setting drives |
| G6 | How patient or chatty the assistant is (how long it waits, side talk, group visits) is one global setting for every store. | `AIVA_STALL_S`, `AIVA_SCRAP_S`, `AIVA_SIDE_TALK`, `AIVA_GROUP_VISIT`, `AIVA_REPLY_WORDING` |
| G7 | No way to see the **effective** settings a counter is actually running on, or where each value came from. | none |
| G8 | No test that a store's own configuration still behaves after an edit. | `engine/testing` covers the engine, not a shop's prompt and tools |

## 1. What feels unnatural today (from the real turns in the local database, 12 December)

| What happened | Why | Fix (section 6) |
|---|---|---|
| "I need a mixer grinder" is answered with "What is your budget?" at once, every time. | The preset says `needs: ask`; the question is fixed text. | F1 |
| After *"explain what is the biggest difference between both"* the screen said "Both come with a 2-year warranty. The Zest 750 W saves you Rs 2,000." The same line, twice, to two different questions. | The rules path builds one canned compare line; the question is not read. | F2 |
| "Are you still there? Tap the mic or a card." 8 seconds after a reply, **even while the customer is mid-sentence**. | The banner lived until the next turn. **Fixed on 12 December** (it goes the moment the customer speaks, taps or types). | done |
| The greeting "Namaste. Which appliance are you looking for, and what is your budget?" repeats three times in 10 minutes. | It is the reply to `greet`, `idle_30s` and the reset. | F3 |
| "Here are 4 that fit. Say compare the first two or tap one." | The same reading of a list, whatever was asked. | F2 |
| The compare table sat under an order bar and three tall buttons. | Layout. **Fixed on 12 December.** | done |

## 2. The model: who may change what

One rule decides where a setting lives: **who suffers if it is wrong, and how often does it differ between stores?**

| Level | Who edits | Lives in | Rule |
|---|---|---|---|
| **L0 Install** | us (deploy) | `.env`, never in the browser | Secrets, hosts, ports, engineering flags. Never per store. |
| **L1 Platform** | platform admin | `config.json` + override, admin "Platform" | Costs us money or changes what runs: models, speech providers, modules, rate limits. A shop may be *given* a value, never choose it. |
| **L2 Shop** | **our team**; the shop manager only for the few plain-word keys in 2.1 | `shopSettings` | Everything that makes this store this store: persona, wording, tools, data capture, timings. Strict schema, ranges, versioned. |
| **L3 Counter** | shop manager | kiosk row | Only what differs between two counters of one shop: the pack, the station or aisle, a short note, a language subset. |
| **L4 Visit** | the customer | the screen | Language, nothing else. |

### 2.1 Who sees what: the shop manager sees plain words only

The level says *where a value is stored*, not *who edits it*. Almost all of L2 is edited by **our team** when a store is set up. The shop manager gets a short page in plain language and cannot see the rest at all (the pages and fields are hidden, not greyed out).

| | **Shop manager** (plain words) | **Our team** (platform admin) |
|---|---|---|
| Identity | shop name, logo, accent colour, opening hours, staff phone for "call staff" | persona name, voice, face, pace, warmth |
| Words | one **style** choice: Friendly, Formal or Brisk; one box "Things the assistant must always say or never promise" (plain text, 300 characters); the greeting line in each language | prompt sections, the full phrase table, answer length, who words the reply |
| Selling | which products are in stock, prices, offers (the catalogue); "recommend this one first" per product | preset, stages (needs, cards, compare, offers), upsell, payment mode |
| Tools | nothing | the whole registry: built-in switches, descriptions, HTTP tools, hosts, secrets, `confirm` |
| Data | "Save conversations: yes or no", read the conversations and orders | retention, what to capture, destinations, consent text |
| Behaviour | languages offered, hands-free on or off | timings (`thresholds`), patience, crowd mode, camera, handoff rules |
| Help | **"Ask our team to change this"**: a box that creates a request for us, with the page they were on | sees the requests, edits, publishes |

Rules that follow from this:
1. The shop schema is split in two: `ManagerSettingsSchema` (the left column, a handful of keys) and the platform schema (everything). Today the manager schema already holds `thresholds`, `stages`, `notes`, `selling`, `roles` and `kioskStation`; **those move to platform-only**. The existing `settingsSchemaFor(actor)` is the place for it.
2. The manager's "style" and "must always say or never promise" box are written into fixed places of the prompt by our code (the `How you talk` and `What you never do` sections). The manager never sees a section name, and the box passes the same checks as any prompt (length, no "ignore the rules").
3. Our team's pages show the manager's two inputs read-only, so we see what the manager asked for.
4. The doctor (section 5) shows the manager only a green "Ready" or a plain sentence ("The greeting is missing in Hindi"), and shows our team the technical detail.
5. Our team can open any shop with an "Edit as our team" switch; the manager's login can never reach it, which the server checks on every save (as the current actor check does), not the page.

A value is read **from the most specific level that sets it, else the next one up** (counter, shop, platform default, built-in default). The agent logs the resolved value and the level it came from (section 5).

## 3. Settings: where each one should live

"Today" is what the code does now. "Move" means the setting changes level.

### 3.1 Persona (who the assistant is): L2 shop

| Setting | Today | Should be |
|---|---|---|
| Assistant name, and how it introduces itself | `AIVA` in code | L2 `persona.name`, `persona.intro` |
| Voice (speaker id per provider) | env `SARVAM_SPEAKER`, `DEEPGRAM_VOICE`, `GEMINI_VOICE`, `AIVA_VOICE_ID` | **Move** to L2 `persona.voice`, chosen from a list the platform allows; env stays as the platform default |
| Speaking pace and warmth | none | L2 `persona.pace` (slow, normal, brisk), `persona.warmth` (formal, friendly) |
| Face: 3D character, photo, or photoreal | env `AVATAR_ID`, face folder, module switch `avatar.video` | **Move** the *choice* to L2 `persona.face` (upload a photo, pick a character); the renderer address and GPU stay L0/L1 |
| Languages offered | L2 `languages` | stays L2; L3 may narrow it |
| Brand colours, logo, shop name | shop name only | L2 `brand` (logo, one accent colour) |

### 3.2 Behaviour (how it talks): L2 shop, with a platform default

| Setting | Today | Should be |
|---|---|---|
| Role prompt | 800 characters per vertical (`roles`, and `packManifest.ts`); the agent cuts the joined text at 2 200 (`role.py`) | L2 **prompt sections** (section 4.1), 3 000 characters in total. **Both caps must be raised together**, or the tail of a long prompt is silently dropped |
| How it sells (needs, cards, compare, offers) | preset `stages`, `selling` | stays L2, shown as plain switches on one "Selling" card |
| Fixed phrases (greeting, "still there?", "here are N") | `i18n.ts`, `replies.ts` | **Move** to L2 `phrases[lang][key]`, with the built-in as default and the available `{placeholders}` listed beside each |
| Who words the reply: the store's own line or the model's (`AIVA_REPLY_WORDING=store|model`; a salesperson defaults to the model) | env, global | **Move** to L2 `behaviour.wording`, default by role |
| Answer length ("one sentence", "two") | fixed in the rules text of the prompt | L2 `behaviour.length`, inserted into the prompt |
| Stay silent when not spoken to (`AIVA_NOT_FOR_ME`) | env, global | L2 `behaviour.crowd` (below) |
| How long it waits before "are you still there" and before reset | L2 `thresholds` | stays L2 |
| Patience for slow talkers (`AIVA_STALL_S`, `AIVA_SCRAP_S`) | env, global | **Move** to L2 `behaviour.patience` (quiet shop: short; noisy market: long) |
| Side talk and group visits (`AIVA_SIDE_TALK*`, `AIVA_GROUP_VISIT`, `AIVA_NOT_FOR_ME`) | env, global | **Move** the on/off to L2 `behaviour.crowd`: `single` (one customer), `group` (family shopping). The words list stays L0 |
| Hands-free, camera presence | L2 | stays L2 |
| Escalation: when to call staff (customer asks, two misunderstandings, an order over a limit) | partly code | L2 `handoff` rules with a staff phone or WhatsApp number |

### 3.3 Tools: L2 shop (platform approves new kinds)

| Setting | Today | Should be |
|---|---|---|
| Which built-in tools are on | pack manifest `tools` | L2 per-tool switch, with a one-line description of what each does |
| Tool wording the model sees (description) | in code | L2 override of the description (not of the parameters) |
| Custom tools (call the store's own system) | none | L2 **tool registry** (section 4.2) |
| Allowed websites for "explain" | L2 `roles.web` + pack sources | stays L2 |
| Which tools need the customer's tap to confirm | code (`add_to_cart` always asks) | L2 `confirm: always / when over a price`, never `never` for anything that spends money |

### 3.4 Data: L2 shop, retention limits L1

| Setting | Today | Should be |
|---|---|---|
| Save conversations | L2 `saveConversations` | L2 `data.save` (`off`, `summary only`, `full`) |
| Keep for how long | none (kept) | L2 `data.retentionDays`, capped by an L1 maximum |
| What to ask the customer for (name, phone, email, pincode) | the assistant asks as it likes | L2 `data.capture`: list of fields, each `required / ask once / never`, with the words to ask |
| Where captured data and finished orders go | the database and the receipt | L2 `destinations`: webhook URL, email, WhatsApp number, with a "send a test" button |
| Hiding numbers and emails in saved text | always on | stays on, not a setting |
| Consent line shown to the customer | fixed text | L2 `data.consentText` |

### 3.5 What stays at install level (never per store)

`DATABASE_URL`, `SESSION_SECRET`, `LIVEKIT_*`, every API key, `ENGINE_URL`, `PUBLIC_KIOSKS`, `PACKS_DIR`, `TENANT_CONFIG`, rate limits, `LLM_MODEL` and `OPENROUTER_*` (platform default), the speaker-recognition engineering flags (`AIVA_SPEAKER_MODEL`, `AIVA_VOICE_ENSEMBLE`, `AIVA_LIPS_SPAN`, `AIVA_STRICT_LIPS`), `AVATAR_RENDERER_URL`. The platform admin can see them read-only on a "System" page, with each secret shown only as set or unset.

## 4. The three admin pieces to build

### 4.1 Agent page (prompts and phrases)

One page per shop, under "Counter", with a **live preview** (the kiosk in a frame, in preview mode, so nothing is recorded).

- **Prompt sections**, not one big box. Fixed order, each with a short hint and a character limit:
  `Who you are` (persona and place), `How you talk` (tone, length, formality), `How you sell` (needs first or products first, how hard to push), `What you never do` (shop rules: no discounts, no medical claims), `Your catalogue notes` (what the shop knows that the catalogue does not: "the 750 W is best for dosa batter").
- The assembled prompt is shown read-only under the sections, with the fixed safety part marked "locked". A manager can read what the model is told, and cannot remove the guards.
- **Phrases**: a table of every line the kiosk says on its own, per language, with the built-in text as grey default and the placeholders listed. Missing languages fall back to the built-in.
- **Presets stay as starting points**: "Start from: Showroom adviser" copies the sections in, and the shop edits from there (presets already have `presetCopy`).
- Limits and checks on save: length, no placeholder left unfilled, no instruction to ignore rules (a simple list of phrases refused), and a warning if a prompt promises a price or a discount.

### 4.2 Tools page (registry)

Each row is one tool: name, switch, description the model sees, parameters, what it does, who may use it.

- **Built-in tools** (from code): switch on or off, edit the description, set `confirm`. They cannot be deleted.
- **HTTP tools** (new, the demo moment for tomorrow): name, description for the model, parameters (name, type, required, description), method and URL, headers (a secret is only *named*, never typed in; see N6), a timeout, and *what the customer sees*: nothing, a card (title, text, a price), or a spoken sentence template.
  - Test button: fills parameters with samples, calls the URL, shows the raw answer and what the model would receive.
  - Safety: only `https`, a per-shop allow-list of hosts, 5-second timeout, 20 KB answer cap, answers are *data for the model, never instructions* (fenced like the existing `overheard_not_for_you`), a call limit per visit, and a log of every call in the audit table.
  - The agent reads the shop's tools with the pack (`/api/agent/pack` gains `customTools`) and declares them next to the built-in ones; the app executes them, so keys never reach the agent process or the browser.
- **MCP servers** (after tomorrow): the same registry, source `mcp`, the tools are listed from the server, each one switched on by hand. Not claimed on stage.

### 4.3 Data page (storing)

Section 3.4 as one page: what to save, how long, what to ask the customer for, where it is sent, a "send a test" button for each destination, a delete-all-for-this-shop button, and the consent text.

## 5. Making sure the configuration is proper

1. **One schema for everything.** Every new key goes into `ShopSettingsSchema` (strict, with ranges), so a typo is refused with the key named; this is how the current settings already behave.
2. **Resolved view.** A "Live settings" tab on each counter shows every effective value, the level it came from (counter, shop, platform, built-in) and the version of the config. The agent writes the same table to its log at the start of each room, so a bug report can be read.
3. **Doctor.** One check, run on save and on the setup health line, that says in plain words: a tool on with no catalogue behind it, a language with no phrases, a voice not in the platform's list, a webhook that did not answer, a destination never tested, a prompt over its limit, a persona with a face file that is missing, a preset whose packs do not include the counter's pack. Red blocks publishing; amber warns.
4. **Draft and publish: extend what exists.** Drafts, versions and restore are built. What is new: the new keys take part in them (the version list must show a change to a prompt section or a tool in words), and **"Try it" opens the preview kiosk on the *draft***, not on the published settings. Today the preview reads the published ones.
5. **Golden conversations.** Each shop keeps 5 to 10 example customer lines with what must be true of the answer ("shows two TVs", "does not say a price not in the list", "calls the staff tool"). Run them against the draft before publishing. The engine's test harness (`engine/testing`) already runs scripted turns; this adds the shop's own prompt and tools.
6. **Per-level permissions.** The shop schema keeps its two actors. New keys are marked in the schema as `platform_only` (voice list, tool kinds, destinations to new hosts) or `shop_ok`.
7. **Audit.** Every change goes to `audit_log` with the old and new value (secrets masked).

## 6. Flow improvements (what makes it feel like a person)

These are small and can start before the admin pieces.

| # | Change | Why |
|---|---|---|
| F1 | Do not ask the budget first when the customer named a product. Show two or three first, ask the one question that separates them ("for everyday use, or large families?"), and ask the budget only if the choice is not clear. | Matches `needs: ask` only when needed; a showroom adviser shows first. |
| F2 | Answer the question that was asked. A "what is the difference" question gets the one difference that matters, from the catalogue facts, not the fixed warranty line. The model already picks the products; let it write the sentence from the facts under the existing phrasing guard. | The same line twice is the strongest "it is a robot" signal. |
| F3 | One greeting, then silence. After an idle reset say nothing until someone arrives; vary the greeting from a short list per shop; do not repeat the question the customer ignored. | Three identical greetings in ten minutes. |
| F4 | The reminder waits for the reply to finish plus the reading time (longer when a table is on screen), and is never shown after the customer has spoken. | Done for the second part on 12 December. |
| F5 | Extend the existing `on_wait` hook (today only for web lookups) to any turn slower than about 1.2 s: a short acknowledgement ("Let me check") from the shop's own phrase list. | Silence of 2 to 3 seconds reads as broken. |
| F6 | **Test, do not build:** interruptions are already gated by camera and voice. Check with a real person that speaking over her stops her within half a second, and that a side voice does not. | The gate may be too strict for a real customer; nobody has measured it. |
| F7 | Remember within the visit: do not re-ask the budget, the kind, the language. | The visit memory (`visit.py`) exists; make the prompt use it for needs too. |

## 7. Build order (each step is demonstrable on its own)

| Step | What | Size | When |
|---|---|---|---|
| 0 | Kiosk layout fixes, stale reminder (done); F3, F4 | 0.5 day | 12 December |
| 1 | **Tools page, HTTP tool** with test button, the agent declares and calls it (4.2, section 3.3) | 1.5 days | the demo moment; start tomorrow morning if the day allows, else right after |
| 2 | Agent page: prompt sections, assembled preview, phrases (4.1, 3.2) | 2 days | next |
| 3 | Persona: voice, name, face per shop (3.1) | 1 day | next |
| 4 | Data page and destinations (4.3, 3.4) | 1.5 days | next |
| 5 | Resolved view, doctor, draft and publish, rollback (section 5, items 2 to 4) | 2 days | then |
| 6 | Golden conversations (5.5) | 1 day | then |
| 7 | F1, F2, F5, F6, F7 flow work, measured with step 6 | 2 days | in parallel with 5 and 6 |
| 8 | MCP source for the registry | 1.5 days | after the hackathon |
| 9 | Create a store type from a template in the admin (N4); settings migration (N10); per-customer forget-me (N16) | 2.5 days | before the second real store |

**Status, 12 December.** Steps 1 to 4 are built and tested (pages under Admin: Agent, Tools, Persona, Data; platform team only).
- Step 1: HTTP tools with Test, host list, secret by name, per-call audit, kill switches. Built.
- Step 2: five prompt sections, assembled preview, the six counter lines per language. Built. The kiosk's own welcome texts (`i18n.ts`) are not yet overridable.
- Step 3: persona name and manner (prompt lines), voice per provider and pace (Sarvam), face through the existing module switches. Built. Not built: logo and accent colour, a photo for the photoreal face, per-counter voice (N17).
- Step 4: what is kept (off, summary, full; the manager's switch can only tighten), retention (checked hourly and on save), consent line on the welcome screen, order webhook with a test button, delete-all. Built. Not built: asking the customer for name or phone (N2: needs a screen step run by the app), webhook retries, WhatsApp or email destinations.
- Not done from the model in section 2.1: moving the manager-visible technical keys (`thresholds`, `stages`, `notes`, `selling`, `roles`, `kioskStation`) to platform-only, and the manager's plain-word page.

- Step 5, 12 December: "Live settings" page per counter with where each value came from (also in the voice assistant's log); settings check on the four pages, the counter page and the shop's Overview; drafts from the four pages with Try it, Publish (refused when the draft would break something that works now), Drop, and a version list in words. A plain Save still publishes at once (while a draft waits, it saves to the draft).
- Step 6, 12 December: "Examples" page per shop (up to 10, starters per counter type in `packs/vertical/<id>/examples.json`), run on the draft; checks are structural (what is shown and added, words present or absent, prices from the menu, staff called), a failed one is tried twice, and publishing with failed or unrun examples asks first. They run the typed conversation, so they do not cover the spoken voice's wording or the shop's own tools.

The sizes are estimates. Steps 2 and 3 touch the same schema file and one person should do them in order; steps 1 and 4 touch different files and can go in parallel.

## 8. Second pass: gaps found by checking the plan against the code (12 December)

Corrections already made above: draft, publish and restore exist (section 0, 5.4); barge-in exists (F6); the prompt has two caps (3.2).

**Blockers: the plan does not work without a decision on these.**

| # | Gap | Why it matters | Resolution |
|---|---|---|---|
| N1 | **The number guard rejects a tool's answer.** The agent only lets the model say a number it was shown (`seen` facts in `shopper.run_tools`, then `phrasing.acceptable`). A webhook that returns "stock: 4, Rs 5,200" would have its words refused. | The demo tool would be silent or fall back. | The registry marks each returned field `fact` (may be quoted) or `context` (may not). Fields marked `fact` are added to `seen`. Default `context`. |
| N2 | **Personal data never goes to the model** (`chat.has_personal_data`). So "ask for the name and phone" cannot be a model tool. | Section 3.4 `capture` would collide with a rule that protects customers. | Capture is a **screen step run by the app** (a form card with consent), not words the model hears. The model only gets "contact details were taken". |
| N3 | **Time budget per sentence:** at most 3 tool calls and 14 s in total (`MAX_TOOL_CALLS`, `BUDGET_S`); the reply is about 25 s of speech at most. | A slow webhook eats the whole budget and the customer waits in silence. | HTTP tool timeout 3 s, counts as one call; on failure the assistant says it cannot check right now and carries on; `on_wait` (F5) fills the gap. |
| N4 | **A new store *type* is a folder on the server disk** (`packs/vertical/<id>/pack.json`); there is no admin way to create one. | "A new store comes" works only for the types we have, or for a developer. | Admin "Create from a template": copies a vertical into a data folder the app also reads (`PACKS_DIR` plus a writable extra path), validated by the existing schema. The Docker volume and the Hostinger deploy must keep that folder. |
| N5 | **The model-led selling path only sells kinds `tv` and `appliance`** (`sales.SELLABLE`). Cafe and cinema items have priced choices (size, milk) it "cannot take yet". | A new cafe or clinic gets the older rules path, not the natural conversation this plan is about. | Decide now: (a) scope the promise to products with one price, or (b) add priced options to the sales tools (about 2 days, not in section 7). Say (a) on stage unless (b) is done. |
| N6 | **No secret storage.** Nothing in the app encrypts a value in the database. | HTTP tools need API keys; "masked field" alone would still store them in plain text in settings versions. | Tomorrow: a tool's header may only *name* a secret (`secret:SHOP_X_KEY`), read from the server's environment at call time. Later: encrypted column with a key from `.env`. Never write a secret into `settings_versions` or the audit log. |
| N7 | **SSRF.** A manager-supplied URL lets the server call anything it can reach (the database, the cloud metadata address, the agent). | A real security hole, not polish. | Resolve the host and refuse private, loopback and link-local addresses on every call (not only when saved); refuse redirects; `https` only; per-shop host allow-list approved by the platform admin; response cap 20 KB; no cookies. |

**Needed for a proper build.**

| # | Gap | Resolution |
|---|---|---|
| N8 | **Three prompt families** (sales, metro guide, general chat) are assembled in Python (`SALES_SYSTEM`, `METRO_SYSTEM`, `chat.SYSTEM`). The admin's "assembled prompt" preview would be a second copy in TypeScript and would drift. | One source: move the locked text into files both sides read, or have the app build the whole prompt and send it in `/api/agent/pack`. Prefer the second: the app owns the sections, the agent keeps only the guards. |
| N9 | **Phrases have three consumers:** the kiosk's client bundle (`i18n.ts`), the engine's replies (`replies.ts`), and what the agent speaks. | Ship overrides in `/api/config` for the browser, apply them in the engine for server lines, and in `/api/agent/pack` for the agent. Tamil and Thanglish are in the language list and need the same keys. |
| N10 | **Old settings must still load.** The schemas are `strictObject`; new keys are fine, but renamed or moved ones (`roles` into sections, env flags into `behaviour`) would be refused for every stored version. | Write a one-time migration that maps `roles.<vertical>.prompt` to the `how you talk` section and keep reading the old key for one release. Test on a copy of the real database. |
| N11 | **Tool declarations are in Gemini's format** (`ARRAY`, `STRING`, `INTEGER`); the model is reached through OpenRouter with fallbacks. | The registry stores plain JSON-schema types and one function converts; the fallback models get the same conversion. Test with the fallback model once. |
| N12 | **Edits apply to the next room only** (the role is read when a room starts). A manager who edits during a visit sees nothing change. | Say so on the page ("applies to the next customer") and make "Try it" start a fresh preview room. |
| N13 | **Observability of tools.** The admin's Conversations page shows turns, not tool calls. | Record each custom call (name, ms, status, size) in `events`; show it as a line in the conversation, and count failures on the doctor. |
| N14 | **Golden conversations are not deterministic** with a live model. | Check structure (which tool was called, which numbers appear, which words are absent), not exact sentences; allow two tries; store the model name with each run; run against recorded tool answers, not live webhooks. |
| N15 | **A kill switch.** If a store's webhook misbehaves during a customer visit. | Platform-wide and per-shop "custom tools off", read on every call, not at room start. |
| N16 | **Privacy law.** India's data protection rules expect a stated purpose, consent, a retention limit and a way to delete. | Section 3.4 covers retention and delete-all; add a per-customer "forget me" (by phone number or receipt) and keep the consent text in the version history. |
| N17 | **Counters in one shop** may need different voices (a noisy hall and a quiet desk), but section 2 gives the counter only pack, station and note. | Allow the counter to override `persona.voice`, `behaviour.crowd` and `behaviour.patience`; everything else is shop-wide. |

**Scope reality for tomorrow (13 December).** Section 7 step 1 is 1.5 days; the hackathon is tomorrow. A slice that can be finished in one working day and still shows the idea: one HTTP tool type, one switch to turn it on for a shop, fields `fact`/`context` (N1), the 3-second timeout (N3), host allow-list kept in the platform config (N7), a secret by name (N6), a test button, and the call written to `events` (N13). **Not** in the slice: the prompt sections, phrases, persona, data page, MCP. Anything on stage beyond that slice must be called "next".

## 9. Decisions that are the owner's

1. ~~Whether the shop manager may add an HTTP tool~~ Decided in 2.1: only our team. (Revisit only if stores ever self-serve.)
2. Whether the face and voice are chosen per shop at launch, or one assistant for all shops until step 3 (recommendation: per shop; it is the clearest thing to show a second store).
3. The data defaults for a new shop: `save = summary only`, `retention = 30 days`, nothing captured unless asked.
4. N5: promise natural selling for single-price products only (recommended for now), or fund priced options.
5. ~~N4: whether a manager may create a new store type~~ Decided in 2.1: only our team.
6. ~~Where the manager's "Ask our team" requests go~~ Decided: in the admin only for now. WhatsApp or email can be added later with the existing notify senders.
