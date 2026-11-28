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
- **Confidence and recovery (1.5).** The score is the parser's, capped by the speech-recognition score when
  the browser reports one (0, nothing or anything outside 0 to 1 counts as "not reported", so the parser's own
  checks decide). Then:
  - one unsure value (below 0.7, configurable): a yes/no question first, spoken and shown with Yes / No
    buttons; a clear yes (voice or tap) accepts and confirms it, a no asks the question again;
  - two equally likely values, or an unusual number (a 57 inch TV, 12 tickets): tappable choices (the nearest
    sizes that exist; 1 to 4);
  - not an answer twice, or two misses in a row: tappable choices from the pack's data (`slots.json`
    `options`, or the names it lists), so even a budget gets choices;
  - several unsure values in one sentence are asked about one at a time;
  - a success resets the miss count. A tapped choice is a confirmed answer.
- **Price and quantity are always confirmed (PLAN 3.3).** A `critical` slot (flow.json) said by voice below
  0.9 is confirmed with "Passengers: 2 adults. Is that right?" even though it passes 0.7; typed numbers are
  exact and skip that. Everything is read back again with the total before paying, and only a clear yes pays.
- Only a clear yes pays ("haan nahi" does not). One add-on, never repeated. Changing the passenger count at
  the read-back updates the cart.
- Per-session brain state lives in `session.meta.brain` (stores must persist `meta` as-is).

## Pack data (nothing here is pack-specific)

`packs/vertical/<id>/`: `flow.json` (states, events, required slots, how the catalog is searched, ranking,
badges, compare), `slots.json` (how slots are read, chip labels), `replies.json`, `upsell.json`.
`tests/engine/packs.test.ts` checks every pack has every reply in every language and keeps to two sentences.

## Not done yet

- The platform wiring: Part 3 builds the real ports and `/api/turn` (PLAN 9.7 step 5). The old `handleTurn`
  stub in `index.ts` stays until then.
- A phone number by voice: the keypad works, and its masked display plus the Send button is the on-screen
  confirmation. A persona file (the greeting is in `replies.json`).
- The yes/no questions reach the screen as `view.options` with ids `yes` and `no`; the kiosk shows them on the
  "Did you mean" screen. A dedicated yes/no screen is Part 2's call.

## Testing it

`createHarness(engine.handleTurn)` from `testing/harness.ts`, with `createMockPorts()` (see
`tests/engine/purchase.test.ts` for whole purchases in both packs).
