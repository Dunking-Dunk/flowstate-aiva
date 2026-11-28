# Flowstate AIVA

A **voice-first counter assistant** for people who can't or won't use an app. One engine, many packs.
Phase 1 packs: `ticketing` (metro/monument counter) and `tv-retail`. Built for Build for Bharat, Round 2.

> Status: base scaffold. The engine is a stub; the three parts below build on top of it.
> Full plan: [PLAN.md](PLAN.md).

## Start (no keys, no `.env` needed)

```bash
docker compose up --build
# open http://localhost:3000   (use Chrome)
```

Without Docker (the web app lives in `apps/web`):

```bash
cd apps/web
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests
npm run typecheck
```

The app starts and works with **no API keys**. Optional keys (Sarvam, an LLM, LiveKit) are listed in
[.env.example](.env.example); a missing key shows "key not set" for that feature only, and the keyless
path (browser speech, typed box, rules) carries on.

## Two tiers

- **Tier 0: no keys.** Chrome speech, browser voice, typed box, rule parser, drawn avatar. This is what `docker compose up` gives on a clean clone.
- **Tier 1: with keys** (set in `.env`, never committed). One unit built on the LiveKit Agents pipeline: Sarvam speech in and out, turn-taking and interruptions, our brain, an optional LLM for understanding, and an avatar vendor. Started with `docker compose --profile voice up`.

A missing or bad key falls back to Tier 0; it never shows an error screen. See PLAN.md chapters 5 to 7.

## What is simulated

Payment (demo QR that cannot take money), WhatsApp/email sending, and all catalog data (stations, fares,
TVs, prices) are **demo data**. The UI labels them as such.

## Layout

```
docker-compose.yml  tenant.config.json  .env.example  README.md  PLAN.md     (repo root stays clean)
packs/                   Language and vertical data (JSON), no code
services/agent/          Tier 1 LiveKit voice agent service (Compose profile "voice")
scripts/                 clean-clone-test.ps1 (the Docker gate test)
data/                    Runtime data (events log), git-ignored
apps/web/                The Next.js app: all web code and its config
  Dockerfile  package.json  next.config.mjs  tailwind.config.ts  tsconfig.json
  src/app/               Routes: kiosk (/), admin (/admin), API (/api/turn, /api/health)
  src/components/        Kiosk UI (Part 2)
  src/engine/            handleTurn(input) -> TurnResult   (stub now; Part 1 replaces it)
  src/nlu/  src/flow/    Understanding and XState flow (Part 1)
  src/core/              Shared contract: types, event bus, provider interfaces, module manifest, paths
  src/modules/           Per-module code: stt, tts, llm, avatar, catalog, payment, admin, ...
  tests/                 Vitest tests
```

## Independent parts, one contract

| Part | Owner | Folders it owns | Works alone with |
|---|---|---|---|
| 1. Conversation Brain | Hursun | `apps/web/src/{nlu,flow,engine}`, `apps/web/src/modules/{llm,emotion}`, `packs/lang`, per-pack `flow.json` `persona.json` `upsell.json` | in-memory mocks of every port |
| 2. Customer Experience | Shivang Kher | `apps/web/src/components`, `apps/web/src/app/page.tsx`, `apps/web/src/modules/{avatar,tts,stt}`, per-pack `visual.json` | stub mode with canned `TurnResult` fixtures |
| 3. Platform and Business | Sowrerajan N | repo root files, `apps/web/src/core`, `apps/web/src/app/api/{turn,health,config}`, `apps/web/src/modules/{catalog,payment,billing,notify,analytics,admin}`, per-pack `catalog.json`, `scripts` | the stub engine and seeded events |
| 4. Voice agent, Tier 1 (unassigned) | tbd | `services/agent`, `apps/web/src/app/api/livekit-token`, `apps/web/src/components/realtime` | the stub engine over HTTP |

Parts meet only at four frozen seams: `TurnInput`/`TurnResult`, the ports in `core/ports.ts`, the event bus, and the provider interfaces. See PLAN.md section 9.2 (the split) and 9.7 (how to start, branches and reviews).

The wire contract is [apps/web/src/core/types.ts](apps/web/src/core/types.ts) (`TurnInput`, `TurnResult`, `BusEvent`) and the ports are in [apps/web/src/core/ports.ts](apps/web/src/core/ports.ts).
**Changing any contract file needs a message to the other owners before merging.** Edit only your own folders; changes elsewhere are a pull request the owner reviews.

## Working rules

- `main` must always pass the Docker gate: a fresh clone with no `.env` runs `docker compose up --build` and
  shows the kiosk. If a change breaks that, fix or revert it first.
- Never commit keys or a real `.env`.
- Prices, fares and specs come only from the catalog. Nothing (including an LLM) invents them.
- Replies are at most 2 sentences. Confirm price, quantity and phone by voice and on screen.
- Small commits. Ask another member to look over anything that touches `apps/web/src/core/types.ts`.

## Browser support

Chrome (desktop or Android tablet) on `localhost` or HTTPS. Microphone access needs a secure context.
If the mic is blocked or speech recognition is unavailable, the typed box and tap options finish the flow.
