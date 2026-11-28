# Flowstate AIVA

A **voice-first counter assistant** for people who can't or won't use an app. Speak, type or tap in
English, Hindi or Hinglish; it asks for what is missing, shows options, confirms, takes a **demo**
payment and gives a receipt. One engine, many packs: `ticketing` (metro counter) and `tv-retail`
(TV showroom). Built for Build for Bharat, Round 2.

All stations, TVs, brands, fares and prices are **invented demo data**. No money moves.

## Start

You need Docker. No API keys and no `.env` file.

```bash
docker compose up --build
```

| Page | Address |
|---|---|
| Kiosk | http://localhost:3000 |
| Store manager dashboard | http://localhost:3000/admin |

Use **Chrome**. The microphone works only on `localhost` or HTTPS, and Chrome's speech recognition
needs the internet. Typing and tapping work without a microphone.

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
node scripts/seed-events.mjs --force
```

This **replaces** `data/events.jsonl`. The dashboard labels the data as invented samples.
Set `ADMIN_PIN` before putting the app on a public address.

## What is real and what is not

| Works | Simulated | Not built yet |
|---|---|---|
| Rule-based understanding, conversation flow, catalog search and compare, cart, staff handoff, event log, dashboard | Payment (the QR is plain text and cannot be paid), WhatsApp receipt | Sarvam speech, LLM, LiveKit voice agent, avatar video, Tamil and Thanglish, real payments |

- **No keys are used by any feature today.** `.env.example` lists the keys the planned features will
  need. `/api/health` and the dashboard show each keyed feature as off, "key not set" or "not
  available"; key values are never returned.
- Speech in and out is the browser's own. The browser may send audio to its maker. We store no audio.
- Sessions are kept in memory and cleared on restart. `data/events.jsonl` records steps and events,
  with phone numbers masked.
- Ticket fares are the same for every station.
- Some words stay in English inside Hindi and Hinglish screens (add-on names, comparison row names).

## Develop

Needs Node 22.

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
services/agent/         Placeholder for the planned voice agent
apps/web/src/
  app/                  Kiosk (/), dashboard (/admin), API (/api/turn, /api/config, /api/health)
  components/           Kiosk screens
  engine/ nlu/ flow/    Conversation engine
  core/                 Shared types, configuration, sessions, events, wiring
  modules/              Catalog, payment, notify, analytics, admin, speech, avatar
```

The engine is the only place that decides what happens next, and prices come only from the catalog.
The plan is in [PLAN.md](PLAN.md).
