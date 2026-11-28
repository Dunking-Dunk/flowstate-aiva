# services/agent (Tier 1: LiveKit voice agent; Part 4, owner unassigned)

A separate Python service built on LiveKit Agents: Sarvam realtime speech-to-text and text-to-speech (official
`livekit-agents[sarvam]` plugin), turn-taking and interruptions, and an avatar vendor worker. It is **not** needed
for the kiosk to work.

- Runs only under a Compose profile: `docker compose --profile voice up` (see the commented block in
  `docker-compose.yml`). Plain `docker compose up` never starts it and needs no keys.
- Needs `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `SARVAM_API_KEY`, and for the avatar
  `AVATAR_PROVIDER` and `AVATAR_API_KEY` (see `.env.example`). The LLM runs in the brain, not here.
- Start with the 2-hour spike (PLAN.md task T1.0 and chapter 7). Settle the (verify) items there; if it fails,
  see Plan B in PLAN.md section 7.3.
- The keyless brain (`src/nlu`, `src/flow`, `src/engine`) stays the one brain. The agent replaces the LLM step with
  a call to `POST /api/turn` over HTTP (`ENGINE_URL`), so prices and fares still come only from the catalog.
