# services/agent (Tier 2, stretch; Part 1 with Part 2)

A separate service for the optional AI voice agent (LiveKit Agents, Python): speech in, LLM, speech out,
and an optional avatar plugin. It is **not** needed for the kiosk to work.

- Runs only under a Compose profile: `docker compose --profile voice up` (see the commented block in
  `docker-compose.yml`). Plain `docker compose up` never starts it and needs no keys.
- Needs `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` plus Sarvam and LLM keys (see `.env.example`).
- Treat it as a 2-hour spike first (PLAN.md section 7.4). Drop it if it overruns.
- The keyless brain (`src/nlu`, `src/flow`, `src/engine`) stays the default; the agent must call the same
  catalog tools so prices and fares still come only from the catalog.
