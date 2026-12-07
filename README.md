# Flowstate AIVA

A **voice-first counter assistant** for people who can't or won't use an app. Speak, type or tap in
English, Hindi or Hinglish; it asks for what is missing, shows options, confirms, takes a **demo**
payment and gives a receipt. One engine, many packs: `ticketing` (metro counter) and `tv-retail`
(TV showroom). Built for Build for Bharat, Round 2.

All stations, TVs, brands, fares and prices are **invented demo data**. No money moves.

## Start

You need Docker. On macOS or Linux the short way is `make` (run `make` alone to list every command):

```bash
make up         # starts Tier 1 (live voice) if the keys are set, otherwise Tier 0
make keys       # shows which keys are set and which tier `make up` would start
make down       # stops everything
```

| Command | What it does |
|---|---|
| `make up` | Picks the tier for you from the keys in `.env` |
| `make up-basic` | Tier 0 only (browser voice), even when keys are set |
| `make up-voice` | Tier 1: the app and the LiveKit voice agent |
| `make up-all` | Tier 1 plus the avatar video service (needs an NVIDIA GPU and `services/avatar/LiveTalking`) |
| `make down` / `make restart` | Stop everything / stop and start again |
| `make logs` / `make ps` | Follow the logs / show which containers are running |
| `make health` | Show what the running app has on (live voice, language model, face) |

No `make` (for example on Windows)? Use the `docker compose` commands below; they do the same thing.

There are two ways to run it:

| | Tier 0: no keys | Tier 1: live voice |
|---|---|---|
| Command | `make up-basic` or `docker compose up --build` | `make up-voice` or `docker compose --profile voice up --build` |
| What starts | the app only (`app`) | the app **and the LiveKit voice agent** (`app` + `agent`) |
| Needs | nothing, not even `.env` | LiveKit, Sarvam and Gemini keys in `.env` |
| Hearing and speaking | the browser's own | Sarvam, through a LiveKit room |
| Understanding | the store's rules | the rules, with Gemini holding the conversation |

**`--profile voice` is the LiveKit part.** It starts the `agent` service (`services/agent`), the voice worker that joins each customer's
LiveKit room. Without that flag the agent never starts, even with every key set, and the kiosk stays on Tier 0. Compose does not run a
LiveKit server: the agent and the kiosk connect to the one in `LIVEKIT_URL` (for example LiveKit Cloud).

### Tier 0: no keys

```bash
make up-basic
# or: docker compose up --build
```

| Page | Address |
|---|---|
| Kiosk | http://localhost:3000 |
| Store manager dashboard | http://localhost:3000/admin |

Use **Chrome**. The microphone works only on `localhost` or HTTPS, and Chrome's speech recognition
needs the internet. Typing and tapping work without a microphone.

That is the whole kiosk, with no keys. Speech is the browser's own; understanding is by rules.

### Tier 1: live voice with LiveKit

1. Copy `.env.example` to `.env` and fill in these keys:

   | Keys in `.env` | For | Needed? |
   |---|---|---|
   | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | the live voice room (LiveKit Cloud: Settings, API keys) | yes |
   | `SARVAM_API_KEY` (or `SARVAM_KEY`) | hearing and speaking (dashboard.sarvam.ai) | yes |
   | `LLM_PROVIDER=gemini`, `LLM_API_KEY`, `LLM_MODEL` | a natural conversation; without them the live assistant answers by rules only | yes |
   | `DEEPGRAM_API_KEY` | fallback if Sarvam is missing, or your choice for English in the admin | no |

2. Start the app **and** the voice agent:

   ```bash
   make up-voice
   # or: docker compose --profile voice up --build
   ```

3. Open http://localhost:3000, close the setup pop-up, tap the microphone and allow it. The bottom of the screen says **Live voice**.

**Or let it choose.** `sh scripts/up.sh` (or `make up`) starts Tier 1 when the keys above are set, and Tier 0 otherwise.
`sh scripts/up.sh --check` (or `make keys`) only shows which keys are set. The setup pop-up, the kiosk's first screen and the admin
also name any key that is missing.

**Going back to Tier 0.** A plain `docker compose up` does not stop an agent that is already running. Stop everything first, and
remove or empty the LiveKit keys for a true no-key run:

```bash
make down && make up-basic
# or:
docker compose --profile voice down
docker compose up --build
```

**Putting it on a public address.** See [docs/DEPLOY.md](docs/DEPLOY.md) for the live-link setup (HTTPS behind nginx, `docker-compose.prod.yml`).

**Which store opens.** With all the live voice keys set, the kiosk opens the **Chennai Metro guide** (`livePack` in `tenant.config.json`);
without them it opens the demo metro counter (`activePack`). A store picked in the admin wins over both.

**Setup pop-up.** Every time the kiosk page is opened (and again from **Help** at the top of the kiosk, next to the **Admin** link), a pop-up names the missing keys, explains Tier 0 and Tier 1, lists the best
settings and links to the admin. With `SHOW_ADMIN_PIN=true` it also prints `ADMIN_PIN`: use that only with a demo PIN, because anyone
who opens the kiosk can then change the settings and read the conversations.

By default **Sarvam both hears and speaks every language** in live voice (English (India), Hindi, Hinglish, Tamil, Thanglish): it is built for
Indian languages, detects the language itself (what **Auto** needs), takes your store names as key terms, and one voice (`ritu`, female, to
match the 3D assistant) speaks every language. In the admin's **Settings**, "Speech providers" lets you change each side to *Mixed*
(Deepgram for English, Sarvam for Hindi and Tamil) or *Deepgram* (English only: it has no Hindi or Tamil voices). A missing key falls back to the
other provider automatically. Latin-letter Hinglish and Thanglish replies are turned into Hindi / Tamil script just before they are spoken
(Sarvam says romanised text "significantly reduces output quality"); the screen keeps the Latin text.

| Language | Hears | Speaks |
|---|---|---|
| English, Hindi, Hinglish, Tamil, Thanglish (draft) | Sarvam (Deepgram if no Sarvam key) | Sarvam `bulbul:v3` `ritu`; Gemini `Kore` is the backup when open conversation is on; then the browser's voice |
| Without live voice (Tier 0) | Chrome's recogniser | the browser's voice (Chrome has no Tamil voice, so text only) |

If the agent's voice ever fails (a quota, an outage) it hands over to the next voice, and if there is none the kiosk's own voice reads the reply instead of staying silent.

**The face (3D assistant by default, both tiers).** The kiosk shows a 3D girl assistant drawn in the browser with
[TalkingHead](https://github.com/met4citizen/TalkingHead) (MIT, vendored in `apps/web/public/talkinghead`) and its example
avatar `mpfb.glb` (or the local demo face below). No server, no GPU, no key, and it works in Tier 0 and Tier 1. The page plays the voice itself, so her
mouth cannot drift from the sound: in Tier 1 the voice is analysed as it plays (loudness opens the jaw, brightness widens the
mouth); in Tier 0 the browser's own voice cannot be analysed, so the mouth follows a speech-like rhythm while it speaks. She
blinks, makes eye contact, moves her head, and shows listening, thinking, happy and sorry. If her libraries or model do not load, a
simpler character is shown, and without WebGL the drawn face. In the admin's **Settings** the face has two switches: **3D assistant**
(on by default) and **Photoreal face (needs a GPU)**, which replaces her with the MuseTalk renderer in `services/avatar`
(about 1 to 2 seconds slower to speak; see its README).

**Licence of the avatar.** `mpfb.glb` was made in Blender with MPFB and is **CC0**, so it may be used commercially (about 35 MB).
A more realistic face, `avaturn.glb`, is shown instead on a computer that has the file in `apps/web/public/avatars/`; it is for
non-commercial use only and is not in the repository (see `NOTICE.md` there). To use another face, any GLB with a Mixamo-compatible
rig plus ARKit and Oculus viseme blend shapes works (see TalkingHead's Appendix A): put it in `apps/web/public/avatars/` and add it
to `FACES` in `apps/web/src/modules/avatar/TalkingHeadAvatar.tsx`. The three.js files TalkingHead needs are copied from `node_modules` by
`apps/web/scripts/vendor-three.mjs` on `npm run dev` and `npm run build`.

**Receipt.** After payment the kiosk asks for a phone number, said or typed. A number it heard is read back and sent
only after a yes; the message carries the order, tickets, details and total. Sending is still simulated.

If the keys are missing or the room cannot be joined, the kiosk uses browser speech and typing instead.

**Language model (optional).** With `LLM_PROVIDER`, `LLM_API_KEY` and `LLM_MODEL` set (tested with
`gemini` and `gemini-3.5-flash-lite`), a model helps only when the rules are unsure. It never states a
price. This works with or without live voice.

**The model route: OpenRouter.** With `LLM_ROUTER=openrouter` and `OPENROUTER_API_KEY` the live assistant calls the language model through
[OpenRouter](https://openrouter.ai) instead of Google directly (`services/agent/llm.py`). The lead model is `OPENROUTER_MODEL` (default
`google/gemini-3.5-flash-lite`), with up to two fallbacks in `OPENROUTER_FALLBACKS`, only providers that keep no data (`OPENROUTER_DATA_COLLECTION`),
a 3 s limit per call, and a circuit breaker: after three failures in 30 s the assistant stops waiting on the model for 20 s and the store's own lines
answer. In our benchmark of 63 labelled sentences (`python scripts/bench_models.py`), the lead model chose the right tool 99% of the time, in about
0.45 s. Web-search answers ("explain OLED") still need Google's own API. Without `LLM_ROUTER` nothing changes.

**Open conversation (on with a Gemini key).** It makes the live conversation natural; the admin's **Settings** can switch **Open
conversation (Gemini)** off. It needs live voice and a Gemini key in the `LLM_*` settings. The engine still
answers everything it understands; Gemini answers only the rest (small talk, "what is a metro
station"), and the engine's own question follows.

**The agent speaks in its own words (with open conversation on).** The store's engine still decides every
fact and every step. The language model, prompted as the kiosk's voice, only words each reply: naturally, in the
customer's language, aware of what it said recently. A guard then checks what it wrote: every number, name and
question of the engine's line must stay, and it may not add a number, a price, a claim (booked, paid, free,
available, a promise, a link), a second question, markup or another language. If anything fails, the engine's own
line is spoken, so a bad answer costs variety, never correctness. Calling staff and the payment step are never
reworded, and a customer sentence with a phone number, name or address is never sent to the model. Turn it off
with `LLM_PHRASING=0`. In a test conversation 6 of 8 replies were reworded and 2 were refused by the guard.

**Auto language (Tier 1, needs a Sarvam key).** The language buttons gain an **Auto** choice, which is the default when it is available.
In auto mode the agent hears with Sarvam's recogniser, which says which language it heard (English, Hindi or Tamil; Hindi mixed with
English counts as Hindi). The agent then answers in that language with the right voice, and the screen switches to it, without
restarting anything. A single word ("yes", "okay") never changes the language once a conversation has started. The customer can still
pick a language by hand, which turns auto off for that customer. Tier 0 (no keys) still asks for a language, because the browser's speech
recognition needs one. Without a Sarvam key Auto is not offered.

**Chennai Metro (the `chennai-metro` pack).** All 51 stations of the operational network (Blue, Green and Yellow lines) are understood by name,
with Tamil and Hindi spellings, and a ticket is priced from the station the kiosk stands in (admin Settings > "This kiosk is at station") to the
destination at the **official CMRL fare**. In Tier 1 with open conversation, "where can I visit a museum?" gets a place, the station near it, the
line, direction, stops, any change, and the fare; "which station is nearest to Apollo Hospital?" gets the nearest station and says honestly when it is
a fair distance. Everything stated as fact is computed in code from `packs/vertical/chennai-metro/dataset.json` (built by
`scripts/build_chennai_metro.py`): fares and timetable are from the official CMRL documents (fare table updated 09/10/2026), station order and
interchanges from Wikipedia. Gemini only *chooses* a place or a station id from our list and may word the finished sentences warmly; the phrasing
guard keeps every number and name, and an id it invents is dropped. It has no coordinates, so "nearest" relies on its knowledge of Chennai. The places
near stations and the Tamil and Hindi spellings are **curated and not yet reviewed** (`verified: false`). Stations still under construction are not in.

**Assistants are add-on packs (Tier 1, open conversation).** Each pack has a `pack.json`: what kind of assistant it is (a metro *guide* or a *sales
agent*), its default role prompt, and the tools it may use (`guide`, `nearest`, `advise`, `explain`). In the admin, Settings > "Assistant roles" shows
each one and lets you rewrite its manner in your own words (800 characters) or go back to the default. The prompt is style only: prices, fares, stock and
the safety checks are code, so no prompt can change them. Tier 0 has no language model, so the role prompt does not apply there.
The **sales agent** (`tv-retail`) also **drives the screen** (tool `screen`): in Tier 1 with open conversation the model decides what to show by calling
tools (`show_catalog`, `compare`, `focus`, `back_to_list`, `add_to_cart`, `set_details`) and the engine runs them through `ui` actions on `/api/turn`,
against the real catalogue. "Bring me all the TVs" shows the whole list, "compare the two cheapest" puts two side by side, "I'll take the Nova" chooses it
(the engine then offers the add-on and asks to confirm). An id or value that does not exist does nothing, a new budget is still asked back, and nothing
can reach payment. The model's words are checked (numbers only from what the tools returned, only the store's names, no claim it did not make); if they
fail, the store's own line is spoken and the screen still shows what the tools did. The rules still handle confirming, paying, yes or no and taps; if the
model calls no tool, the usual path answers. Each customer sentence costs one to four model calls, so a Gemini key on a free tier can run out of
requests per minute (then the rules answer).
The **Chennai Metro** assistant has the same kind of tools: `set_trip` (a station and the passengers), `show_stations` (all of them, one line, or a name), `route_info`,
`nearest_station`, `suggest_places` and `buy_ticket`. Every open station is a row in the Metro catalog (admin > What you sell > Chennai Metro) priced with
the official fare from this kiosk's station; tapping or choosing one sets the destination. The way (line, direction, stops, change, fare) is computed from
the metro data and drawn as a **route card** on the kiosk screen. A station still being built is answered "not open yet". The sales agent also lists and adds
extras (soundbar, wall mount, streaming stick...). **If Gemini has run out of requests** (the free tier allows a few hundred a day) every one of these quietly
falls back to the rules; the admin's Settings page now says so when the agent sees a 429.
Besides that, it works like a person at the counter: asked "which TV for a small bedroom?" or "is the 55 or 65 better for my hall?", Gemini
picks one or two in-stock TVs and which details matter, and the sentences and prices come from the catalog. "What is OLED versus QLED?" can be
answered from trusted websites (an allowlist in `pack.json`). With `LLM_ROUTER=openrouter` the search is OpenRouter's (limited to those sites, under one US cent
a lookup, about 2.5 s); otherwise it is Google Search grounding, which needs a Gemini plan that includes it. The answer is used only if a source it cited is on
the list, and it has no prices, offers, links or brand names. A sales assistant also looks things up while it sells ("how many watts to chop vegetables?").

**What leaves the machine.** With live voice on, audio goes through LiveKit to Sarvam (or Deepgram, if chosen in the admin) and the reply text goes to Sarvam to be spoken. With a
language model on, sentences the rules are unsure of go to that provider. With open conversation on, **any
sentence the engine does not understand is sent to Google**, except sentences that carry a phone number, an
email, a name, an address or a card or code: those go to the engine only. This is a word-and-pattern check, not
a guarantee, so review it before switching it on for real customers.

**Two agents on one LiveKit project share the customers.** LiveKit hands each new room to any worker registered under the agent's name, so an old copy
running on another machine (or on LiveKit Cloud) quietly takes some of the customers and answers with its old code. Give each deployment its own name:
`LIVEKIT_AGENT_NAME=aiva-local` in `.env` (the app and the agent both read it; empty means `aiva`). If a kiosk "does not feel like the new agent", check that the
agent's log shows a `room ...` line for your session; if it does not, another worker took it.

## Known problems

- The Gemini free tier has a small daily limit for its voice. When it runs out, Hindi and Tamil replies fall back to the
  kiosk's own voice until it resets.
- Open conversation: the check on Gemini's replies is a word list (it refuses numbers, prices, availability, openings
  like "Yes" and "Sure"), so it can still be passed by a new phrasing. Payment and prices on screen come only from the engine.
- A long pause in the middle of a sentence can still split it into two turns (the wait is 0.7 s).
- Typed replies in open conversation can take 4 to 8 s when Gemini is slow.
- The photoreal face needs an NVIDIA GPU; the first mouth movement is about 1.5 s after the reply is decided.
- The receipt is simulated: no WhatsApp or SMS provider is connected.
- Not tested with real customers or with the microphone and speakers of a real kiosk.

## Try it

Type these, or say them after tapping the mic. Choose the language first. These sentences were checked
by typing; speech recognition may hear them differently.

**Ticketing** (the default pack)

| Step | English | Hinglish | Hindi |
|---|---|---|---|
| Ask | Two tickets to Central | Do ticket chahiye, Central tak | सेंट्रल के लिए दो टिकट |
| Choose a ticket | the first one | pehla wala | पहला |
| Add-on offer | no | nahi | नहीं |
| Confirm | yes | haan | हाँ |

Then press **Simulate payment success**, and send or skip the receipt.

Stations you can say: Central, Central Park, Sector 12, Airport, Old Fort, University.

**TV retail** (see "Switch the pack" below)

| Step | Say |
|---|---|
| Ask | 55 inch ka TV chahiye, budget pachas hazaar |
| Answer "what will you watch?" | cricket |
| Change your mind | 55 nahi, 50 inch |
| Compare | pehle do compare karo |
| Choose | tap a TV |

**Safety paths** (any pack)

- "Hello, can you hear me?" or "what are the options" gets an answer, then the same question again.
- "staff se baat karni hai", or the **Call staff** button, hands over to a person.
- "start over" begins again.
- Two unclear inputs in a row bring up buttons to tap.
- The kiosk asks again after 8 s of silence and clears the session after 30 s (both are settings).
- Payment needs a clear "yes". A sentence with "not", "nahi", "wait", "but" in it ("that is not right",
  "ok wait") is never a yes.

To pick a ticket or TV by voice, say its position ("the first one"), a word only that one has
("single"), or tap it.

## The admin (store manager)

Open **http://localhost:3000/admin**. A sidebar leads to five pages:

- **Overview**: sessions, conversion, how far shoppers got, languages, what they asked for, where the kiosk struggled, latest chats.
- **Conversations**: every chat in detail, turn by turn (what was said or tapped, the kiosk's answer, what was on screen, order and outcome). Filter by outcome, language or words; **Delete all conversations** wipes them. Phone numbers and emails are hidden before saving, and a receipt number typed on the keypad is never stored.
- **What you sell**: the tickets or TVs and their prices. Add, change, take out of stock, remove. The kiosk only ever says prices from here.
- **Places and choices**: where customers can go (stations) and what they can pick (travel day, TV use), with the Hindi and Tamil names and the spellings people use. Add a station and the kiosk understands it from the next customer.
- **Settings**: status of the optional features, and **Change settings**: pack, languages, hands-free listening, saving conversations, speech-confidence threshold, the two silence timers, the question limit, language model, live voice, avatar. A value that is not allowed is refused with a reason and nothing changes.

Every edit is checked with the same rules the app loads the files with, saved to the `data/` folder (kept across updates, not committed) and reaches the next customer with no restart. The shipped demo files are never changed; each page has **Back to the demo list**. Settings go to `data/config.override.json`, catalog and places to `data/packs/<pack>/`. `tenant.config.json` holds the defaults (a change there needs `docker compose up --build`).

**Hands-free.** After the customer taps the microphone once, the kiosk listens again by itself after every answer (switch off in Settings). It stops after two silences in a row, and the next customer taps to begin.

To check every admin page renders while signed in: `ADMIN_PIN=... node scripts/admin-smoke.mjs`.

**Login.** Set `ADMIN_PIN` (in `.env`) and the whole admin needs the PIN: a signed cookie keeps you
signed in for 12 hours and five wrong PINs a minute lock that client out for a minute. With no
`ADMIN_PIN` the admin is open and says so on screen: fine on your own computer, **not** on a public
address.

**Limits.** `/api/turn` allows 600 requests a minute per client (`TURN_RATE_PER_MIN`), at most 2000
sessions are kept in memory, and `data/events.jsonl` is rotated at 20 MB (`EVENT_LOG_MAX_MB`; the old
file is kept once as `events.jsonl.1`). Emails and phone numbers are hidden before anything is logged.

## Dashboard sample data

To fill the dashboard without using the kiosk (needs Node 22, run from the repo root):

```bash
make seed
# or: node scripts/seed-events.mjs --force
```

This **replaces** `data/events.jsonl`. The dashboard labels the data as invented samples.
Set `ADMIN_PIN` before putting the app on a public address.

## What is real and what is not

| Works with no keys | Works with keys | Simulated | Not built |
|---|---|---|---|
| Rule-based understanding, conversation flow, catalog search and compare, cart, staff handoff, event log, admin | Live voice (LiveKit and Sarvam or Deepgram), language-model help, open conversation | Payment (the QR is plain text and cannot be paid), WhatsApp receipt | Sarvam speech, avatar video (the face is drawn), real payments |

- `/api/health` and the admin show each keyed feature as on, off, "key not set" or "not available"; key
  values are never returned.
- Without live voice, speech in and out is the browser's own. The browser may send audio to its maker.
  We store no audio.
- Tamil and Thanglish are drafts that no Tamil speaker has reviewed.
- Live voice has been tested with computer-generated speech, not yet with customers.
- Sessions are kept in memory and cleared on restart. `data/events.jsonl` records steps and events,
  with phone numbers masked.
- Ticket fares are the same for every station.
- Some words stay in English inside Hindi and Hinglish screens (add-on names, comparison row names).

## Develop

Needs Node 22.

```bash
make setup         # npm ci in apps/web, and .env from .env.example if missing
make dev           # http://localhost:3000
make check         # typecheck, then the tests (run before a pull request)
```

Or by hand:

```bash
cd apps/web
npm ci
npm run dev        # http://localhost:3000
npm test
npm run typecheck
```

Check that a fresh copy starts (Windows PowerShell, from the repo root; it tests committed files):

```powershell
powershell -File scripts/clean-clone-test.ps1
```

Load your own catalog from a CSV with columns `id,label,price` plus any attributes:

```bash
node scripts/import-catalog.mjs tv-retail items.csv --force
```

The catalog is built into the Docker image, so run `docker compose up --build` after importing.

## Layout

```
docker-compose.yml  tenant.config.json  .env.example
packs/                  Language packs and, per vertical, flow, slots, replies, upsell and catalog
scripts/                Clean-clone test, sample events, CSV import
data/                   Event log and config override (not committed)
services/agent/         Live voice agent (Python, LiveKit); see its README
apps/web/src/
  app/                  Kiosk (/), admin (/admin), API (/api/turn, /api/config, /api/health, /api/livekit-token)
  components/           Kiosk screens
  engine/ nlu/ flow/    Conversation engine
  core/                 Shared types, configuration, sessions, events, wiring
  modules/              Catalog, payment, notify, analytics, admin, speech, avatar
```

The engine is the only place that decides what happens next, and prices come only from the catalog.
The plan is in [PLAN.md](PLAN.md).
