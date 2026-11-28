# src/engine (Part 1: Conversation Brain)

`createEngine({ ports, defaultPack })` returns `{ handleTurn(input): Promise<TurnResult> }`: the brain.
Spec: PLAN.md 3.3 (rules), 5.4 (understanding and behavior). Server-side only.

## One turn

1. Load the session from the `SessionStore` port (or start one); read the pack bundle (`pack.ts`).
2. **Idle clock** (`system: idle_8s | idle_30s`): reprompt, or wipe the session (30 s).
3. **Global actions**: restart (tap or "start over"), staff handoff (tap or "staff se baat"), repeat.
4. **Understand** the text (`src/nlu`): aliases, numbers, slots, intents. Taps go straight to the flow.
5. Ask the **flow machine** (`src/flow`) where to go next; do that state's work through the ports:
   search and read the catalog, rebuild the cart, create the demo QR, send the simulated receipt.
6. Answer with a **reply template** (`replies.json`, two sentences or fewer, in the customer's language)
   and a **view model** (cards, chips, cart, options, compare table, banner).
7. Save the session; at the end of the flow, delete it and emit `session.closed`.

## Rules it enforces

- Prices, fares and names only from the catalog port and `slots.json`. A reply template contains none.
- At most `maxQuestions` questions; slots already filled are never asked again.
- Below the confidence threshold (0.7), or two equally likely values: "did you mean?" and tappable options
  (and options after two misses). A tapped option is a confirmed answer.
- Only a clear yes pays ("haan nahi" does not). One add-on, never repeated. Changing the passenger count at
  the read-back updates the cart.
- Per-session brain state lives in `session.meta.brain` (stores must persist `meta` as-is).

## Pack data (nothing here is pack-specific)

`packs/vertical/<id>/`: `flow.json` (states, events, required slots, how the catalog is searched, ranking,
badges, compare), `slots.json` (how slots are read, chip labels), `replies.json`, `upsell.json`.
`tests/engine/packs.test.ts` checks every pack has every reply in every language and keeps to two sentences.

## Not done yet

- 1.5: confirm-twice for critical slots by voice, the full recovery policy per slot type.
- The platform wiring: Part 3 builds the real ports and `/api/turn` (PLAN 9.7 step 5). The old `handleTurn`
  stub in `index.ts` stays until then.
- A phone number by voice (the keypad works); a persona file (the greeting is in `replies.json`).

## Testing it

`createHarness(engine.handleTurn)` from `testing/harness.ts`, with `createMockPorts()` (see
`tests/engine/purchase.test.ts` for whole purchases in both packs).
