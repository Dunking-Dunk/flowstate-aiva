# Plan: shops, counters, presets, payments and receipts

Written 10 December 2026. Code freeze is 12 December, the finale 13 December. **Of this plan only phase 0 (section 12) is built; the rest is not, unless it says "today".**
It replaces section 3.4 of [PRODUCT-CONTEXT-PLAN.md](PRODUCT-CONTEXT-PLAN.md) (selling styles) and builds on [PLATFORM-PLAN.md](PLATFORM-PLAN.md) (shops, kiosks,
roles), which is largely done.

## 1. The idea in one page

One voice sales agent, many jobs. A metro counter sells a ticket and gets out of the way. A showroom adviser asks questions, compares and upsells. A popcorn counter
pushes a combo. A cinema counter asks for seats. A billing counter just bills.

We get this from four separate things, so that none of them is mixed with another:

| Thing | Answers | Example |
|---|---|---|
| **Shop** | Where, and whose business? | "Star Electronics, T. Nagar" |
| **Counter** (one kiosk) | Which screen, standing where? | "Entrance counter, ground floor" |
| **Catalogue** | What is sold? | appliances, a menu, metro fares, film shows |
| **Preset** | How is it sold? | "Showroom adviser", "Metro ticket", "Snack combo" |

A shop has several counters. Each counter gets one preset and a catalogue. A preset is a **journey**: a fixed order of stages (ask, show, choose, upsell, pay,
receipt) where each stage can be switched on or off and tuned. Payment and receipt methods are plug-ins chosen per shop and per counter.

**Decided on 10 December:** three levels only, **us (platform) → shop → counter**. A shop (also called a shop) is one location with a manager. A level for a customer
company with many locations ("business") is left for later; `shops.group_id` is kept for it.

**What can be done before 12 December** is a small slice of this (section 12). The whole plan is about 6 to 7 weeks for one person, or about 3 weeks for three.

## 2. Where we are today

Checked in the code and by walking through the admin on 10 December with test shops.

| Area | Today | Missing |
|---|---|---|
| Hierarchy | Platform, then shop, then kiosk. A `group_id` column is reserved for chains | A name and screens for the levels |
| Counter | A name and a catalogue type; pairs with an 8-digit code; shows online or not | Its own page, location, preset, payment, voice, anything else |
| Settings per counter | The database and the API already take them (`kiosks.settings`; station, languages, timings) | **No screen for it.** The metro station is set on the *Platform settings* page |
| Selling behaviour | A catalogue type (`packs/vertical/*`) carries flow, replies, one add-on rule and a manner. `severalProducts` is a switch | Behaviour cannot be chosen separately from what is sold |
| Journey | States in `flow.json`: ask, browse, compare, upsell, confirm, pay, bill | No on or off per stage; no seat stage; no payment choice |
| Presets | None | The list, and a way to assign one |
| Payment | Demo only: a QR that cannot take money, and a "paid" button | Real methods, confirmation from the provider, records |
| Receipt | A phone number is typed or said, then a **simulated** WhatsApp | Real WhatsApp or SMS, a receipt page, printing, a delivery log |
| Cinema tickets, billing counter | Not there (snack counter only) | Seats, shows, holds; scanning |
| Reports | Orders and conversations per shop. Rows already carry the counter | No view or filter per counter |
| Voice agent | Told the shop and the counter; reads the manner per shop | The counter's own settings do not reach its manner |

**What is confusing in the admin today**

1. One long side menu mixes "this shop", "every shop of this kind" and "whole platform".
2. The shop being edited is a drop-down kept in a cookie. Two browser tabs cannot show two shops, and a link cannot point at one.
3. Overview, Conversations and Orders cannot be narrowed to one counter.
4. "This kiosk is at station" sits under Platform settings.
5. "Open the kiosk" opens the demo kiosk, not the shop being edited. The only way to see a counter is to pair a device.
6. A counter cannot be clicked: there is nothing to open.

## 3. The hierarchy

```
Platform (us: the admin)
 └─ Shop            one location a manager runs                   (database: shops)
     ├─ Counter     one screen: preset, location, devices         (database: kiosks)
     ├─ Counter
     ├─ Catalogue   what this shop sells, with its prices
     ├─ Payment and message accounts
     └─ People      managers and counter staff
```

| Example customer | Shops | Counters in one shop |
|---|---|---|
| Chennai Metro | Central, Guindy, Airport (three separate shops) | Gate A ticket counter, Gate B ticket counter, help counter |
| A cinema | One per theatre | Ticket counter (seats), popcorn counter, popcorn counter 2 |
| An electronics store | One per showroom | Entrance adviser, TV wall adviser, billing counter |
| An office pantry | One per floor or building | Pantry counter |

A customer with several locations has several shops. Changing something in all of them is a bulk change by the platform admin (built). A **business** level, with one
login and one total across a customer's shops, is added only when a real customer needs it.

### Who may do what

| | Platform admin | Shop manager | Counter staff (new) |
|---|---|---|---|
| Create a shop | yes | no | no |
| Make and edit global presets | yes | copy for own shop | no |
| Add, pair, remove counters | yes | yes | no |
| Choose a counter's preset | yes | from those allowed | no |
| Catalogue and prices | yes | yes | sold out only |
| Payment and message accounts | connect, test | yes | no |
| Confirm a cash payment, answer a staff call | yes | yes | yes |
| Voice and model providers, platform keys | yes | no | no |
| Conversations and orders | all | own shop | own shop, orders only |

A manager sees one shop and never another's, as today.

## 4. Settings: set once, override where needed

Four levels. A lower level overrides only what it names.

```
Platform default  ->  Preset  ->  Shop  ->  Counter
(languages, timers)   (journey)   (accounts,   (location, devices,
                                   tone)        anything different here)
```

- Every field on screen says where its value comes from: **"From preset"**, **"From shop"**, or **"Set here"** with a **Reset** link.
- The platform admin can **lock** a field (for example payment confirmation), so no one below can change it.
- **Draft and publish.** Edits are a draft until **Publish**. Each publish is a numbered version that can be put back. (Today a save is live at once; the history
  tables `settings_versions` and `bulk_batches` give a start.)
- A customer keeps the version they started with. A publish reaches the **next** customer, as pack changes do today.
- The result of merging the four levels is checked as a whole before it is saved. An invalid layer is skipped and reported, so one bad value never stops a counter.

## 5. The journey (the pipeline)

### 5.1 Stages

The order is fixed. A preset switches stages on and sets their options. There is deliberately **no free drag-and-drop flow builder**: it would let someone build a
counter that skips confirmation or payment, and every combination would need testing.

| # | Stage | Options | Can be off? | Engine state |
|---|---|---|---|---|
| 1 | **Welcome** | language chooser, hands-free, camera greeting, example sentences | no | IDLE |
| 2 | **Understand the need** | none, brief or full; which questions; most questions before showing buttons | yes | DISCOVER |
| 3 | **Show** | cards or list; how many; pictures | no | BROWSE |
| 4 | **Details and compare** | large product view; compare 2 to 4 | yes | BROWSE, COMPARE |
| 5 | **Choose** | one or several products; quantity; sizes and add-ins | no | (choosing) |
| 6 | **Seats** | show time, then seat map; most seats per order; hold time | yes | SEATS (new) |
| 7 | **Upsell** | off, one add-on, combos, return ticket; most offers per visit | yes | UPSELL |
| 8 | **Confirm** | read the order back; total | **never** | CONFIRM |
| 9 | **Customer details** | none, or phone for the receipt, with a consent line | yes | BILL |
| 10 | **Pay** | which methods; or none (office pantry) | only where the preset says "no payment" | PAY |
| 11 | **Hand over** | token number, ticket code, billing desk, take it now | yes | BILL |
| 12 | **Receipt** | on screen, QR to the phone, WhatsApp, SMS, print | yes (screen always) | BILL |
| 13 | **Close** | thank you; clear everything | no | END |

At any stage: **call staff**, **start over**, change language, and the silence timeout.

### 5.2 How the assistant is told how to behave ("prompt levels")

Five layers, from fixed to specific. Only the first is code; the rest is text a person writes.

| Layer | Written by | Example | Limit |
|---|---|---|---|
| 1. Rules | us, in code | never invent a price, offer or stock; never say something is paid | not editable |
| 2. Preset manner | platform admin | "A patient showroom adviser. Understand before suggesting." | 800 characters |
| 3. Shop tone | manager | "We are a family store. Be formal with elders." | 400 |
| 4. Counter note | manager | "This counter faces the TV wall." | 200 |
| 5. Stage note | preset or manager | Upsell: "Mention the warranty only for fridges and washers." | 200 |

- A stage note is given to the model **only at that stage**, which keeps the prompt short and the behaviour local.
- Text changes how it talks and what it emphasises. It cannot change a price, add an offer, skip a stage or take payment.
- **An honest limit:** at the cafe, snack and metro counters most replies come from fixed rules and reply files, not the model. There the switches and reply wording
  matter; the manner affects only open conversation.
- The admin gets a **Try it** box beside the editor: type as a customer, see the reply and the screen, before publishing.

### 5.3 A preset, written down

```json
{
  "id": "showroom-adviser",
  "name": "Showroom adviser",
  "version": 3,
  "sells": ["products"],
  "manner": "A patient showroom adviser. Understand who it is for before suggesting.",
  "stages": {
    "welcome":  { "handsFree": true, "examples": ["I need a fridge for four people"] },
    "needs":    { "mode": "full", "ask": ["category", "budget"], "note": "One question at a time." },
    "show":     { "maxCards": 3, "pictures": true },
    "details":  { "on": true, "compare": true },
    "choose":   { "several": true },
    "upsell":   { "mode": "one", "perVisit": 2, "note": "Only if it is useful to them." },
    "contact":  { "ask": "ifReceiptNeedsIt" },
    "pay":      { "methods": ["upi", "counter"] },
    "handover": { "mode": "billingDesk" },
    "receipt":  { "channels": ["screen", "qr", "whatsapp"] }
  },
  "locked": ["confirm"]
}
```

Global presets ship as files (`packs/presets/*.json`). A shop's copy is stored in the database and remembers which version it came from, so an
improved global preset can be offered as an update (the way catalogue templates are offered today).

## 6. The presets

| Preset | Needs | Compare, pictures | Several | Upsell | Seats | Payment | Hand over | Ready today? |
|---|---|---|---|---|---|---|---|---|
| **Metro ticket** | destination, how many | no | no | return ticket | no | UPI, counter | ticket code | mostly |
| **Showroom adviser** | full | yes | yes | one per product | no | UPI, counter | billing desk | mostly |
| **Market seller** | brief | pictures | yes | add-on and combos | no | UPI, counter | take it now | manner and combos only |
| **Snack or popcorn** | none | no | yes | combo | no | UPI, counter | token number | mostly |
| **Cafe or canteen** | size, milk | no | yes | one add-on | no | UPI, counter | token number | mostly |
| **Office pantry** | none | no | yes | none | no | **none** (recorded only) | take it now | needs "no payment" |
| **Cinema tickets** | film, show time | posters | tickets | snack combo | **yes** | UPI, counter | ticket code | **new** |
| **Billing counter** | none | no | yes | off | no | UPI, card, cash | receipt | **new** |

How a visit goes in each:

- **Metro:** "Two to Guindy" → fare shown → "Return too?" → confirm → pay → ticket code. Fewest words possible. The counter's station sets the fares.
- **Showroom:** asks who it is for → shows three → compares → "the double door one" → one useful extra → confirm → pay or go to billing.
- **Market seller:** lively; shows quickly; offers a bundle that exists in the catalogue.
- **Snack:** "Two popcorn, one coke" → combo if cheaper → pay → token. Short lines, made for a queue.
- **Pantry:** pick, confirm, done. For an office that only wants a record.
- **Cinema:** film → time → how many → seat map → snack combo → confirm → pay → ticket code.
- **Billing:** scan, say or tap each item → running bill → pay → receipt. A USB barcode scanner types like a keyboard, so no camera work is needed.

**Multi-purpose counter** (later): one screen that offers two presets from the welcome screen ("Buy tickets" or "Order snacks"). The data model allows a list.

### What the two new presets need

- **Cinema tickets:** films, halls, shows and a seat layout, entered by the manager (a link to a ticketing system comes later). A seat is **held** for a few minutes
  when picked and released on timeout, in one database step, so two counters cannot sell the same seat. A seat map that works by touch first, with voice for "two
  seats together in the middle".
- **Billing counter:** a barcode field on catalogue items, a running bill, quantity and remove. Stock counting is not in this plan.

## 7. Payment

### 7.1 Methods

| Method | How "paid" is known | What you must set up yourself | In demo |
|---|---|---|---|
| **Demo** (today) | the customer presses a button | nothing | yes, clearly labelled |
| **Pay at counter** | staff confirm on the staff screen | nothing | yes |
| **UPI QR** through a payment company (Razorpay, Cashfree, PhonePe) | the company's signed callback or status check | a merchant account per shop, verified with its documents; test keys first | test mode |
| **Card machine** | the machine's result | a terminal and its provider | later |
| **None** | not paid, order recorded | nothing | pantry |

### 7.2 Rules

- **An order is paid only when the provider says so, or a staff member confirms it.** Never from speech, a screen tap or anything the model says. (The demo button
  exists only for the demo method.)
- **Each shop is paid into its own account.** The platform never holds anyone's money, which would bring payment-company regulation with it.
- Payment states: `created → waiting → paid | failed | expired | cancelled`. A QR expires; the customer can retry or switch method.
- One order, one payment attempt at a time; callbacks may arrive twice, so each is applied once.
- Keys are encrypted in the database, never sent to a browser; the screen shows only the last four characters.

### 7.3 The plug-in shape

```ts
interface PaymentProvider {
  id: "demo" | "counter" | "razorpay" | "none";
  create(order): Promise<{ ref: string; show: { kind: "qr" | "message" | "none"; data?: string }; expiresAt?: number }>;
  status(ref): Promise<"waiting" | "paid" | "failed" | "expired">;
  callback?(request): Promise<{ ref: string; status: "paid" | "failed" }>;   // signature checked
}
```

This replaces today's `createQr` and `simulateSuccess` (`core/providers.ts`). Razorpay's pages say test keys move no money; whether a UPI QR can be paid in test
mode was **not stated**, so check that first.

## 8. Receipts and messages

| Channel | Needs the phone number? | What you must set up | Notes |
|---|---|---|---|
| **On screen** | no | nothing | always |
| **QR to the phone** | **no** | a public address (we have one) | opens a receipt page; the best first step |
| **WhatsApp** | yes | a Meta business account, a number, an approved message template | charged per message; free allowances changed in 2026, check the price list |
| **SMS** | yes | DLT registration of business, sender name and template (required in India) | approval takes days at each step, according to providers' guides |
| **Print** | no | a thermal printer at the counter | browser printing first |

- A manager chooses the channels per shop; a counter can switch one off.
- The number is asked **only** if a chosen channel needs it, shown masked, used for that message and not kept. It never goes to the model (as today).
- Sending is queued with retries and never delays the customer. Each attempt is logged with its status and the last two digits.
- The receipt page address is long and random, expires after some days, and shows no phone number.

```ts
interface ReceiptChannel {
  id: "screen" | "qr" | "whatsapp" | "sms" | "print";
  needsPhone: boolean;
  send(receipt, to?): Promise<{ status: "sent" | "queued" | "failed"; ref?: string; simulated?: boolean }>;
}
```

## 9. Data and routing

### 9.1 Tables (changes only)

| Table | Change |
|---|---|
| `shops` (shops) | add type, address, location, default preset |
| `kiosks` (counters) | add `preset_id`, `location` (station, floor, spot), `devices` (camera, printer, scanner), `status` |
| `presets` | new: global or shop copy; version; the JSON of section 5.3 |
| `config_versions` | new: level, target, draft or published, who, when |
| `counter_items` | new: items hidden or sold out **at one counter** |
| `payment_accounts` | new: shop, provider, encrypted keys, state |
| `payments` | new: order, method, provider reference, state, times |
| `messages` | new: order, channel, state, attempts |
| `orders` | add state, token number, hand-over time |
| `shows`, `seats`, `seat_holds` | new, for cinema |
| `users` | add the role `staff` |

Prices stay at shop level. A counter can hide an item but cannot reprice it.

### 9.2 How a counter is routed

```
Device ──pair once──> cookie ──> server finds: counter ─> shop
                                   │
                                   ├─ merges settings (section 4) and preset ─> screen configuration
                                   ├─ loads the shop's catalogue, minus what this counter hides
                                   ├─ starts the voice room with shop, counter, preset in its metadata
                                   └─ stamps shop and counter on every turn, order and payment
```

| Address | For |
|---|---|
| `/` | the kiosk; a paired device gets its counter's journey, an unpaired one the demo |
| `/pair` | enter the code (today) |
| `/preview/<signed link>` | see any counter from the admin without pairing; expires; takes no payment |
| `/r/<random>` | a customer's receipt |
| `/staff` | counter staff: calls, cash to confirm, orders to hand over |
| `/admin/shops/<shop>/counters/<counter>` | the admin, with the shop and counter in the address, not in a cookie |
| `/api/payments/<provider>/callback` | signed callbacks from the payment company |

The voice agent's `/api/agent/pack`, `/context` and `/understand` calls take the counter as well as the shop, so a counter's own settings reach what it says.
`/understand` is not shop-aware today.

### 9.3 Data per counter

Conversations, orders, payments, staff calls and usage are all stored with shop and counter, so every list and chart can be filtered by counter, and a shop's
totals are the sum of its counters. Nothing about a customer carries between visits or counters.

## 10. Admin and manager experience

### 10.1 Two simple menus instead of one long one

```
PLATFORM ADMIN                    INSIDE A MARKET (manager, or admin who opened it)
  Home      fleet health            Today          sales, waiting calls, counters online
  Shops                           Orders         live list, paid or not, handed over
  Presets                           Counters       the screens
  Providers keys, voice, model      Catalogue      what is sold
  People                            Journeys       presets in use here
  Usage and cost                    Payments & receipts
                                    Conversations
                                    People
                                    Settings
```

A breadcrumb says where you are and takes you back: `Shops › Star Electronics › Entrance counter`.

### 10.2 Shops (platform admin)

```
Shops                                   [ Search ]  [ Type: all v ]        [ + New shop ]
┌──────────────────────┬──────────┬───────────────┬──────────────┬──────────────┐
│ Shop               │ Counters │ Today         │ Needs you    │              │
├──────────────────────┼──────────┼───────────────┼──────────────┼──────────────┤
│ Central Metro        │ 4/4  ●   │ 312 · ₹14,960 │ -            │ Open         │
│ Star Electronics     │ 1/2  ◐   │ 18 · ₹92,400  │ 1 offline    │ Open         │
│ Marina Cafe          │ 0/1  ○   │ 0             │ not paired   │ Open         │
└──────────────────────┴──────────┴───────────────┴──────────────┴──────────────┘
```

### 10.3 New shop, in five steps

```
 (1) Name and place ─ (2) What happens here ─ (3) Counters ─ (4) Money & receipts ─ (5) Catalogue
```

Step 2 is the important one: tick **what happens here** ("sell snacks", "sell tickets with seats", "advise and sell products", "billing"). Each tick picks a preset
and suggests counters. Step 3 names them and sets locations. Step 4 may be skipped (demo payment, screen receipt). Step 5 uses a template, a spreadsheet or a menu
photo (all built today). It ends with a pairing code for each counter and the checklist (built today).

### 10.4 Counters

```
Star Electronics › Counters                                                   [ + Add counter ]
┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────────┐
│ ● Entrance           │ │ ○ TV wall            │ │ ● Billing            │
│ Showroom adviser     │ │ Showroom adviser     │ │ Billing counter      │
│ Ground floor         │ │ First floor          │ │ Exit                 │
│ 12 visits · ₹61,200  │ │ offline since 10:40  │ │ 9 bills · ₹31,200    │
│ [Open] [Preview]     │ │ [Open] [Preview]     │ │ [Open] [Preview]     │
└──────────────────────┘ └──────────────────────┘ └──────────────────────┘
```

### 10.5 One counter: the page that does not exist today

```
Shops › Star Electronics › Entrance          ● online    [ Preview ]  [ Draft: 2 changes · Publish ]
[ Today ] [ Journey ] [ Payment & receipt ] [ Location & devices ] [ Voice & language ]

Preset: [ Showroom adviser v ]                                           ┌─ Try it ─────────────┐
                                                                         │                      │
 Welcome ─ Need ─ Show ─ Details ─ Choose ─ Upsell ─ Confirm ─ Pay ─ ... │  the kiosk screen    │
   on      full    3     compare   several   one       🔒      2         │                      │
                                              ▲ selected                 │                      │
 ┌ Upsell ───────────────────────────────────────────────┐               │ ┌──────────────────┐ │
 │ Offer      (•) one add-on  ( ) combos  ( ) off        │               │ │ type as customer │ │
 │            From preset                                │               │ └──────────────────┘ │
 │ Most offers per visit  [ 2 ]       Set here · Reset   │               └──────────────────────┘
 │ Note for the assistant                                │
 │ [ Mention the warranty only for fridges.            ] │
 └───────────────────────────────────────────────────────┘
```

Click a stage to see only its options. A locked stage shows why. **Try it** uses the draft.

### 10.6 Counter staff (on a phone)

```
Entrance · Billing                      2 waiting
┌─────────────────────────────────────────────────┐
│ Token 41   ₹4,990   cash     [ Mark paid ]      │
│ Token 39   2 × popcorn       [ Handed over ]    │
│ TV wall asks for help        [ I'm coming ]     │
└─────────────────────────────────────────────────┘
```

Without this screen, "pay at counter" and token numbers do not work.

### 10.7 Rules for every admin screen

Say what the change reaches ("this counter" or "all 3 counters of this shop"). Plain words, no internal names. One main button per screen. Every empty list says
what to do next. Works on a phone. A dangerous action asks once and can be undone where possible.

## 11. The kiosk experience

One frame for every preset, so staff and customers learn it once:

```
┌───────────────────────────────────────────┐
│ Shop · counter          EN ▾   Call staff│
│ Welcome ● Choose ○ Pay ○ Done              │  <- progress, from the journey's stages
├───────────────────────────────────────────┤
│                                           │
│          the stage's own screen           │
│                                           │
├───────────────────────────────────────────┤
│ Your order: 2 items · ₹34,970   [ Pay ]   │  <- only when several products are on
│ 🎤  Speak, or type              Start over │
└───────────────────────────────────────────┘
```

| Preset | Welcome shows | The screen that matters |
|---|---|---|
| Metro | "Where to?" with popular stations | route, fare, how many |
| Showroom | the assistant, "What are you looking for?" | large product with points; compare table |
| Snack | the menu at once, big tiles and combos | tiles with a running total |
| Cinema | films with times | seat map |
| Billing | "Scan or say your items" | the bill |

```
Seat map                                 Pay                              Receipt
        S C R E E N                      Total ₹480                       ✔ Paid · Token 41
 A  □ □ ■ ■ □ □ □ □                      [ UPI QR ]  [ At counter ]        ┌────────┐
 B  □ □ □ ▣ ▣ □ □ □                      ┌────────┐                        │ QR     │ Scan to keep
 C  □ ■ □ □ □ □ □ □                      │   QR   │  waiting… 04:32        └────────┘ your receipt
 □ free ■ taken ▣ yours  [Next]          └────────┘  [ Change method ]      [ WhatsApp ] [ Print ]
```

Everywhere: large touch targets; text with every voice line; the payment screen works by touch alone; a countdown before it clears; nothing from the last customer
stays on screen.

## 12. Order of work

Sizes are for one person who knows the code. They are estimates, not promises.

| Phase | What | Size | Done when |
|---|---|---|---|
| **0. Before the freeze** | Counter page with: preset (three switches and a manner), station, **Preview**. Then the demo run | about 1 day | two counters of one shop behave differently; demo run passes twice |
| **1. Foundation** | Presets and stages in the engine; four-level settings with publish and history; shop and counter pages; addresses carry the shop; menus split | 8 to 10 days | the six existing catalogue types run through presets with no change in behaviour |
| **2. Money and receipts** | Provider shapes; pay at counter with staff screen; receipt QR page; one UPI company in test mode; message queue; WhatsApp | 8 to 10 days | a test payment is confirmed by callback; a receipt opens on a phone |
| **3. New presets** | Cinema tickets with seats and holds; billing counter with scanner; pantry without payment | 8 to 10 days | two counters cannot sell one seat; a scanned bill matches the catalogue |
| **4. Scale** | Per-counter reports; preset updates; SMS; print; multi-purpose counter | 5 to 7 days | a shop's reports add up across its counters |

### Phase 0: built on 10 December

- A counter's page (`/admin/kiosks/<id>`, opened by its name in Counters): preset, the three switches, the assistant's manner, and the station for a metro counter.
- Five presets in `packs/presets/`: showroom adviser, market seller, metro ticket, cafe or canteen, snack counter. Switching several products on only works where
  the catalogue type supports it.
- **Preview** shows the counter's kiosk screen in this browser for half an hour. Nothing from a preview is recorded.
- A customer keeps the way the visit started; a saved change reaches the next one.
- Not yet: the demo run with three people. (Draft and publish and the markers came with phase 1, below.)

### Phase 1: built on 10 December

- **Stages in a preset:** ask first or show straight away, products shown at once, compare, offers per visit, receipt channels, stage notes, and payment
  (including nothing to pay: the new office pantry preset). A counter can set each one. Confirmation cannot be switched off.
- **Where a value comes from:** the counter page says "From preset", "From shop", "Set here" (with Reset) or "Standard".
- **Draft, publish, put back:** counter changes wait as a draft that Preview shows; every published set is a numbered version.
- **Pages:** `/admin/shops/<shop>` and `/admin/shops/<shop>/counters/<counter>`; the platform admin's menu is split between running the platform and being inside a shop.
- Not built: drafts for shop settings (they are live on save, and kept as versions), locking a field from above, the "Try it" box beside the editor,
  the stage strip, breadcrumbs on the other admin pages, counter location and devices. Presets are still files, not editable in the admin.
- In a preview, the live voice reads the published manner and notes; the screen and typed turns read the draft.

### Phase 2: partly built on 10 December

- **Payment:** Stripe Checkout when `STRIPE_SECRET_KEY` is set (the kiosk shows a code, the customer pays on their phone, the order is paid only when Stripe says
  so), or **pay at the counter** with "Mark paid" on the Orders page. Without keys the demo button is unchanged. A UPI company (Razorpay and the like) is still not built.
- **Receipts:** a code that opens the receipt on the phone (needs `PUBLIC_URL`), WhatsApp (needs an approved Meta template) and email through Resend.
  Each is on only when its values are set; see `.env.example`. SMS and printing beyond the browser's are not built.
- Not tried against the real Stripe, Meta or Resend: no keys here.
- **Staff screen** (`/staff`, for a phone): calls for help ("I'm coming", "Done"), cash to confirm, orders to hand over, and receipts that did not get through.
  A new **counter staff** login (added on the Team page) gets that screen and nothing else.
- **Retries:** a receipt is tried while the customer is there; a refusal is said at once, and a busy or unreachable service is tried again after 10 s, 1, 5 and
  15 minutes. The number or address stays in memory only, so a restart loses what is waiting. A WhatsApp message whose answer was lost may arrive twice.
- Not built: per-shop accounts (one set of keys serves the whole install, so every shop is paid into the same Stripe account), token numbers, and a sound or
  notification on the staff phone (the screen looks again every few seconds while it is open).

### Phase 3: built on 10 December

- **Cinema tickets** (`packs/vertical/cinema-tickets`, preset "Cinema box office"): film, show, how many, then a seat map with the best seats already chosen.
  A seat is held for 5 minutes while choosing, 15 while paying online and 30 for cash at the counter; once paid it is sold. The database refuses a second hold
  on the same seat, so two counters cannot sell it. Seats and show times can also be said.
- **Billing counter** (`packs/vertical/billing`, preset "Billing counter"): a USB scanner that types the digits and Enter adds the product; the digits can also be typed.
  A barcode is an attribute of a catalogue item.
- Not tried with a real scanner or receipt printer. Without a database, held seats are kept in memory. The seat screen's labels are not translated into Tamil.

### Phase 4: built on 10 December

- **Counter reports** (`/admin/reports`): visits, orders, money taken, cash to collect and calls for staff for each counter, and what sells. The rows add up to the shop.
- **Preset updates:** a shop keeps the version of each preset it chose. When the shipped preset gets a higher `version`, the shop's page lists what changes and offers it.
- **SMS** through MSG91 (needs a DLT-registered template) and **printing** the receipt by itself, both switched per counter.
- **A counter that does two things:** the welcome screen asks which one. The live voice keeps the manner of the counter's first service.
- SMS has not been tried against the real MSG91: no keys here.

### What I recommend before 12 December

Do **only phase 0**, and do not touch payment. In order:

1. A counter's page with a preset choice: the existing switches (several products, upsell, pictures) and a manner. About 4 hours.
2. The station on the counter, not on Platform settings. About 1 hour.
3. **Preview** a counter from the admin. About 2 hours.
4. The demo run: two shops, three counters, three people, a noisy room, twice. About 2 hours. **Never cut this.**
5. Put it on the live server. A push does not update it; someone pulls and rebuilds ([DEPLOY.md](DEPLOY.md)).

If time is short, drop 3, then 2. For the finale, show the rest of this plan as the roadmap: the demo of "same agent, two behaviours" carries the idea.

### What changes in the code (phases 1 to 3)

| Where | Change |
|---|---|
| `engine/engine.ts` | read a journey object (like `severalProducts` today) instead of pack-only rules; snapshot it into the session; a `SEATS` state |
| `core/platform.ts`, `core/shops.ts` | resolve the counter's preset and merged settings; hand them to the engine |
| `core/providers.ts`, `modules/payment`, `modules/notify` | the two plug-in shapes; adapters |
| `app/admin/**`, `modules/admin/**` | new menus, shop and counter pages, journey editor, staff screen |
| `components/kiosk/**` | progress bar, payment choice, receipt QR, seat map (Sowre's area) |
| `services/agent` | the stage note at each stage; counter in the role request |
| `db/migrations` | `0007` onwards, as in 9.1 |

**Nothing breaks on the way:** a counter with no preset behaves as today, and an install with no database still runs the demo.

## 13. How we will know it works

- Each preset has an end-to-end test that makes a purchase, as each catalogue type has today.
- A switched-off stage never appears; a locked stage cannot be switched off.
- Isolation: no route lets one shop read another's counters, payments or messages (extend the permission test).
- Payment: a forged or repeated callback changes nothing; speech cannot mark an order paid.
- Seats: two simultaneous holds on one seat, one fails.
- Settings: a property test of the four levels; a bad layer never stops a counter.
- With real people, a manager can add a counter and change its upsell without help.

## 14. Risks, and what we need from you

**Risks**

- Building any of phase 1 before the freeze could break the demo. Hence phase 0 only.
- Payment and messaging depend on other companies' approval, which we cannot hurry.
- Phone numbers are personal data (DPDP Act): show a consent line now.
- The live server's renewal payment failed as of 30 November; renew before **14 December** or it is suspended.

**Decisions**

| # | Question | My recommendation |
|---|---|---|
| 1 | Levels | **Decided:** platform, shop, counter. Business level later |
| 2 | One preset per counter for now, multi-purpose later? | Yes |
| 3 | Can a counter change prices? | No, only hide items |
| 4 | Which payment company first? | The one you can open an account with soonest |
| 5 | Phase 0 before the freeze? | **Decided:** yes |

**Only you can do these:** open the payment merchant account, the Meta business account and the DLT registration, with your own documents; renew the server; tell
Sowre that the kiosk screens will change.

## 15. Sources

- Razorpay UPI QR: <https://razorpay.com/docs/payments/payment-methods/upi-qr/api>
- WhatsApp Cloud API: <https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started>, pricing:
  <https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing>
- India SMS DLT (a provider's guide, not the regulator): <https://plivo.com/docs/messaging/concepts/dlt-registration-process>
