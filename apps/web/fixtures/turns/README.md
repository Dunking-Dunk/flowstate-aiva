# Stub engine (Part 2, task 2.0)

A scripted stand-in for the brain, so every kiosk screen can be clicked through with no engine.
It runs in the browser; nothing goes to `/api/turn`. It is loaded only in stub mode (dynamic import), and the
header shows a "Stub engine" badge while it is on.

- Ticketing: `http://localhost:3000/?stub=1`
- TV retail: `http://localhost:3000/?stub=1&pack=tv-retail`
- Or set `NEXT_PUBLIC_ENGINE_MODE=stub`.

It is not the brain. Its parsing is crude on purpose, and every fare, TV and price in it is demo data.
`tests/stub-engine.test.ts` walks a typed purchase in both packs, plus staff handoff, the misheard
options and the 8 s / 30 s idle turns.

## What the screens expect from a TurnResult (Part 1: keep these, or tell Part 2)

| Screen | Shown when |
|---|---|
| Greeting | no result yet, or `view.state === "IDLE"` |
| Staff handoff | `view.banner === "staff_requested"` (from any state) |
| Misheard | `view.options` has items (tappable choices for one slot) |
| Browse | `DISCOVER` or `BROWSE`: `view.chips` + up to 3 `view.cards` |
| Compare | `COMPARE` with `view.compare`; `view.cards` are the compared items |
| Add-on | `UPSELL`: `view.cards[0]` is the one add-on offer |
| Confirm | `CONFIRM`: `view.cart` and `view.total` |
| Pay | `PAY`: `view.paymentQr` (a DEMO reference, shown as text under a fixed QR pattern that can't be scanned; without it the screen says the payment is being prepared) and `view.total` |
| Bill | `BILL`: `view.cart`, `view.total`; order id from the `order.created` event |
| Thank you | `END`; the kiosk returns to the greeting after 6 s |

Taps the kiosk sends are listed in `src/components/kiosk/taps.ts`. The idle clock sends
`system: "idle_8s"` and `system: "idle_30s"`; after `idle_30s` the kiosk starts a new session.
