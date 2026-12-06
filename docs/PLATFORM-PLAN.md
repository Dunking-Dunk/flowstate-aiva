# One platform for many kinds of shop (plan, and what is built)

Goal: the same AIVA serves a cafe, a cinema ticket counter, a snack counter, a TV showroom and a metro station, and each shop is set up and
run from an admin panel, not by editing code. This document is the plan only. It was written on 6 December 2026, seven days before the
Round 3 finale (13 December), and it says what is in the demo slice and what waits.

## Status (7 December 2026)

| Workstream | State |
|---|---|
| A. Shops, kiosks, users, `shop_id` on every record, per-shop catalog in Postgres | **Done** on branch `feat/shops-foundation`: migration `0002`, data layer, mirror, per-shop catalog cache, tests against real Postgres, applied to the local database with all 1,579 older rows kept in `demo`. A request cannot choose its shop (tested). |
| B. Verticals as data | **Done**: the list is read from `packs/vertical/`; modifiers (`mod_<slot>_<option>`), hours (`menu_from`, `menu_to`, `menu_days`), sold out (`stock`) and combos (`includes`) are catalog attributes the engine prices and filters by; the **cafe** and **cinema-snacks** templates ship with end-to-end tests. Tamil replies are drafted and not yet reviewed by a speaker. Inventory sources (counting stock) are not built. |
| C. Layered config, kiosk pairing, per-shop catalog | **Done** (see below). Lists of names (stations, sizes) are still per vertical, not per shop, so only the platform admin edits them (a deviation from the table in section 2, which let a manager). |
| D. Accounts and roles | **Done**: email and password (scrypt), signed session cookie that carries only who and when (role and shop are read from the database on every request, so switching a person off or suspending a shop acts at once), the permission table in `core/adminAccess.ts` tested row by row, every admin route asks first (a test reads the route files), `audit_log.actor` says who. The `ADMIN_PIN` stays as the platform bootstrap; with no users and no PIN the admin is open (this computer only). |
| E. Admin screens | **Done**: All shops (fleet table, new-shop steps, open as shop, switch off), Counters (add, code, new code, remove, online), Shop settings, Team, Usage and cost, Checklist on the Overview, and the menu editor with price choices, hours, combos, sold out, history with undo, spreadsheet in and out, menu photo. Checked in the browser. |
| F. Cross-shop actions | **Done**: a change to many shops (settings, add an item, sold out, price) is previewed per shop, applied per shop (one refusal stops nothing), recorded as a batch, and put back one shop at a time (refused with 409 when that shop changed since). A shop is offered its template's newer version (`version` in `pack.json`): new items and the template's older copies update, what the shop changed or deleted stays. |
| G. Onboarding | **Done**: new-shop steps, CSV export and import (preview, then confirm; merge or replace; the result is checked like a kiosk checks a catalog), a menu photo read into a **draft** that is never saved unreviewed (needs `OPENROUTER_API_KEY`), and a checklist read from what has happened. |
| H, I | Not started: group conversations and camera presence (H); real metering and a route-by-route isolation test beyond the permission table (I). |

Decisions 1 to 7 in section 6 were approved on 7 December 2026.

**What workstream C does now** (migration `0003`, `core/shops.ts`, `core/shopSettings.ts`, tests in `tests/shops.test.ts`):

- **Pairing:** `POST /api/admin/kiosks` makes a counter and returns an **eight-digit** code (the plan said six: eight is harder to guess), single use, ten minutes. The device opens `/pair`, enters it, and gets an HttpOnly cookie `aiva_kiosk`; only hashes of the code and the token are stored. `PATCH /api/admin/kiosks/<id>` with `{ "repair": true }` signs the device out and makes a new code. Guessing is limited to ten tries a minute per client.
- **Who is asking:** a cookie finds the kiosk and its shop (cached, so a turn makes no query; a change reaches the next customer within `KIOSK_CACHE_MS`, 30 s by default, at once in the process that made it). No cookie is the single-shop install, unless `KIOSK_PAIRING=required`. A forged or signed-out cookie is 401, a suspended shop 403. With the database down and nothing remembered, a paired kiosk gets 503 rather than another shop's data.
- **The voice agent** proves itself with the LiveKit secret on `/api/turn` and `/api/agent/*` and is told the shop in the room's metadata (written only by our server). A browser cannot name its shop: the field is dropped.
- **Conversations belong to a shop:** another shop's counter, or an unpaired one, taking part in a running conversation gets 403 `wrong_shop`.
- **Config layers:** platform (`tenant.config.json` + the admin's override), then the shop's languages, the vertical's optional `packs/vertical/<v>/defaults.json`, the shop's settings, the kiosk's settings. The pack is the kiosk's. The result is checked like any config; a stored layer that is not valid is skipped with a message, so one bad row never takes a kiosk down.
- **Who may set what:** a manager may set languages, hands-free, saving conversations, the counter's station, the assistant's manner, and the timings inside a safe range; the platform admin may also set speech, the turn mode and the modules for a shop. Anything else is refused with the key named and nothing is written.
- **Catalog:** a shop's catalog is its own copy (made from the vertical's starting catalog when the shop or a counter with a new pack is created, never overwritten after), read from the database with the files as a safety net.
- **Admin API (platform admin, by PIN for now):** `GET/POST /api/admin/shops`, `PATCH /api/admin/shops/<id>` (status, settings), `POST /api/admin/kiosks`, `PATCH/DELETE /api/admin/kiosks/<id>`.

Not yet: the `/api/agent/understand` route is not shop-aware, and lists of names are per vertical.

## 0. Decisions already made

1. **Two levels only.** The **platform admin** (us) and the **shop**. A shop is the business *and* its outlet in one record: the org and its stores are
   combined. There is no chain or regional layer for now.
2. The platform admin can see and configure **every** shop, including doing the same change across many shops at once.
3. A **shop manager** controls that shop's catalog and a limited set of settings. They never see another shop and never touch the parts that cost us money
   (speech provider, language model, avatar, keys).
4. Facts stay in code and data, never in a prompt: prices, availability, safety rules. The role prompt is manner only (this is already the rule in
   `packManifest.ts` and stays).

Left open on purpose, so it can be added later without a rewrite: a nullable `group_id` on the shop (a chain with a head office), and a `staff` role (counter
staff who can only mark things sold out and see orders).

## 1. Where we are, in facts (read from the code)

| Area | Today | Why it blocks many shops |
|---|---|---|
| Tenant | One `tenant: "demo"` in `tenant.config.json`, plus one `data/config.override.json` | One deployment equals one shop |
| Verticals | `PACK_IDS = [ticketing, tv-retail, chennai-metro]` in `packData.ts`, and the same list typed out again in `config.ts` (three times), `configStore.ts` (twice) and `Kiosk.tsx` | A cafe means editing code in seven places |
| Catalog and places | Shipped in `packs/vertical/<id>/`; the admin's edits go to `data/packs/<pack>/` (`packOverridePath`) and are read in `packData.ts`, `modules/catalog/catalog.ts` and `nlu/slots.ts` | Keyed by pack, not by shop: two cafes would overwrite each other |
| Database | Tables `catalog_packs/items/history`, `sessions`, `turns`, `events`, `orders`, `handoffs`, `settings_versions`, `audit_log`; keyed by pack. Files are still the source of truth, Postgres is a second copy | No `shop_id` anywhere, so no per-shop sales, cost or audit |
| Turn path | `platform.runTurn`: `pack = session.pack ?? config.activePack`, then `catalogFor(pack)` | The pack comes from a global config, not from who is asking |
| Admin | One `ADMIN_PIN`, signed 12-hour cookie (`adminAuth.ts`), `guard(req)` on each admin API. Pages: catalog, places, settings, conversations | One person, one level, no roles |
| Kiosk identity | None. `/api/config` answers the same to every browser. `heartbeat` exists on the agent side | Cannot tell kiosk A from kiosk B, or which shop it belongs to |
| Conversation memory | The engine's slots, cart and flow state are the memory. The model sees the screen facts plus the last three exchanges as text (`agent.py` `history[-4:]`, `shopper.py` `earlier`) | No notion of who spoke, or of a group |

## 2. The shape we are building

```
Platform (us)
  └─ Shop            name, vertical template, languages, hours, currency, timezone, status
       ├─ Kiosk      one physical counter: which pack it runs (cinema tickets, or cinema snacks), device token, last seen
       ├─ Catalog    items, prices, availability, modifiers, per (shop, pack)
       ├─ Settings   the shop's own choices, inside an allowed list
       └─ Users      shop managers
```

A cinema is **one shop with two kiosks** (tickets, snacks), each running its own pack. So a *kiosk* picks the pack; the *shop* owns the catalog and settings.

### Config layers (later layers win, as `deepMerge` already does)

1. **Platform defaults**: `tenant.config.json` (speech, modules, thresholds). Platform admin only.
2. **Vertical template**: defaults for that kind of shop (flow, replies, role prompt, which modules are relevant, party behaviour). Shipped in `packs/vertical/<id>/`.
3. **Shop**: the shop's settings and catalog. Shop manager edits a limited list; platform admin can edit anything.
4. **Kiosk**: pack, station (metro), language to open in, anything physical.

`effectiveConfig(shop, kiosk)` = strict validation of the four merged. The checks stay as they are now: a bad edit is refused with a reason and the kiosk keeps what it had.

### Who may edit what

| Setting | Platform admin | Shop manager |
|---|---|---|
| Create, suspend, delete a shop; choose its vertical | yes | no |
| Speech provider, language model, avatar, modules on/off, keys, `livePack` | yes | no |
| Catalog: items, prices, availability, modifiers, combos | yes | **yes** (own shop) |
| Lists of names (stations, sizes, flavours) | yes | yes |
| Languages offered | any | any of the languages the platform allowed for that shop |
| Role prompt (manner), greeting, web look-ups on/off | yes | yes |
| Hours, currency display, tax label | yes | yes |
| Idle and reset timings, confidence threshold | yes | a safe range only |
| Save conversations on/off | yes | yes |
| Kiosks: add, pair, rename | yes | yes (own shop) |
| Conversations, orders, usage | all shops | own shop |
| Users | all | own shop's managers |

## 3. Workstreams

Sizes: S under half a day, M one to two days, L three days or more, for one person.

### A. Shops, kiosks and the data model (L, everything else sits on it)

- Migration `0002_shops.sql`: `shops`, `kiosks`, `users` (email, password hash, role `platform_admin` | `shop_manager`, `shop_id`), `config_layers` or a `settings jsonb` on `shops`.
- Add nullable `shop_id` and `kiosk_id` to `sessions`, `turns`, `events`, `orders`, `handoffs`, `audit_log`, `settings_versions`. Existing rows and a no-database
  install become the shop `demo`. Catalog tables move from keyed by pack to keyed by `(shop_id, pack)`.
- A `ShopStore` interface with two implementations, the same pattern as `PostgresSessionStore`: **files** (single shop `demo`, no database, as today) and
  **Postgres** (many shops). Multi-shop mode requires a database. This keeps `docker compose up` working with no setup.
- Write `shop_id` into every mirror call in `modules/postgres/mirror.ts` so reports per shop need no extra work.
- Tests: two shops never read each other's catalog, sessions, orders or audit rows.

### B. Verticals as data (M)

- Replace every fixed list of pack ids with one function that reads the templates available (`packs/vertical/*/pack.json`). Remove the seven copies.
- A vertical template is: `pack.json` (name, role, place, prompt, tools), `flow.json`, `slots.json`, `catalog.json` (the starter), `replies.json`, `upsell.json`, plus a
  `defaults.json` of the settings that vertical wants and a short list of **capabilities** it uses.
- Capabilities add the things the current packs do not have: **modifiers** (size, milk, extra shot), **combos**, **availability** (sold out right now),
  **schedules** (breakfast menu, happy hour), and **inventory sources** for cinema (showtimes and seats are live data, not a list; start with a CSV or JSON
  the manager uploads, a POS or ticketing API comes later).
- New templates for the demo: **cafe** and **cinema snack counter** (cinema tickets after). Each is data plus tests in the style of `tests/e2e/chennai.test.ts`.

### C. Layered config and kiosk identity (M)

- `loadConfig` takes `(shop, kiosk)` and merges the four layers. `configStore` saves to the right layer and checks the **role's allowed list** before it accepts a patch.
- `platform.runTurn` reads `shopId` and `kioskId` from the session; the pack comes from the kiosk, not the global config.
- Paths: `packOverridePath(shop, pack, file)`; `slotsFileFor` and the catalog module take the shop. In Postgres mode the catalog is read the way
  `postgresCatalog` does now (in memory, background revalidation every few seconds), keyed by shop.
- **Pairing a kiosk:** the manager clicks "Add kiosk", gets a six-digit code, opens `/pair` on the device and enters it. The server gives back a device token kept in the
  browser. `/api/config`, `/api/turn` and `/api/livekit-token` take the token. With no token in single-shop mode they use `demo`, as now.
- **Agent:** the LiveKit token carries `shop` and `kiosk` in its metadata; the agent passes the session id as it does now and the server looks up the shop. The
  `/api/agent/*` routes (`pack`, `context`, `chat-log`, `understand`, `metro`) resolve the shop from the session.

### D. Accounts and roles (M)

- Email and password, hashed with Node's built-in `scrypt` (no new dependency), the signed-cookie session of `adminAuth.ts` reused but carrying `{ userId, role, shopId }`.
  A shop manager's cookie can only ever resolve to their own shop; every admin API takes the shop **from the session, never from the request**.
- `ADMIN_PIN` stays as the platform admin bootstrap, so the live demo server and local runs still work with no users created.
- `guard(req)` becomes `guard(req, permission)`, with a small permission table (section 2). One rule applies to every route, so a missing check is a test failure, not a bug found later.
- Login limiter reused. Password reset by the platform admin for now (no email service yet).
- `audit_log` and `settings_versions` record **who** (user, role, shop) and, when the platform admin edits a shop's settings, flag it as such.

### E. The admin panel (L)

**Platform console** (platform admin only)
1. **Shops**: list with vertical, kiosks online, conversations today, estimated cost this month; create a shop from a template (name, vertical, languages, first manager).
2. **Open as shop**: switches into that shop's console, flagged in the audit.
3. **Templates**: see each vertical, its version, which shops use it; edit the starter catalog and defaults.
4. **Cross-shop actions**: section 3F.
5. **Fleet**: kiosk heartbeat (online, version, last conversation), error and slow-turn counts, usage and cost per shop (uses the figures from the cost analysis).
6. **Platform settings**: speech, model, avatar, modules, keys (today's settings page, moved).

**Shop console** (shop manager)
1. **Catalog**: items, prices, availability toggle, modifiers, combos, schedules, bulk CSV import and export, history with rollback.
2. **Lists**: today's Places page, renamed by what it holds (stations, sizes, flavours).
3. **Settings**: only the allowed list from section 2, each field with a plain explanation and a safe range.
4. **Kiosks**: add, pair, rename, see online status.
5. **Conversations and orders**: this shop only, numbers and emails already masked.
6. **Team**: add another manager.

Both consoles share components with today's pages; the work is mostly scoping, not new screens.

### F. Cross-shop operations (M)

- **Template updates:** each shop remembers the template version it started from. When we improve a template, the console shows "update available" and a
  per-shop diff. Modes: new defaults only, or merge into fields the shop has not changed. Never overwrite a field the shop changed.
- **Bulk apply:** choose shops by vertical or tag, choose a change (a setting patch, add or change an item, a language), see the **per-shop preview**, apply,
  and each shop gets its own audit and history row so it can be rolled back one shop at a time. This reuses `catalog_history` and `syncCatalog`.
- **Rollout in two steps** (optional later): apply to one pilot shop first, then the rest.

### G. Onboarding a new shop (M)

- Wizard: name, vertical, languages, hours, first manager.
- Catalog from a **menu photo or PDF** (vision model drafts items, prices, sizes), or a CSV; the manager reviews every line before it goes live. Nothing is published unreviewed.
- A checklist the shop sees until done: catalog reviewed, kiosk paired, test conversation run, hours set.
- This is also the market-validation demo: a real cafe live in minutes.

### H. One conversation, a group of people (L, the voice side)

Per conversation:
1. **Session state record** (typed, per session): order draft, each slot with the turn it came from, the question just asked, language, orderer, party size, who owns each line. The model gets this
   plus the current screen, not a transcript. The prefix stays stable, so prompt caching works.
2. **Is this for AIVA?** A cheap gate before the model: answer to the open question, new request, correction, side-talk or noise, from rules and speech confidence. Side-talk is ignored, and in noisy mode
   only what fits the open question or a known intent is accepted.
3. **Party model:** one orderer; others add or correct. A change from another person is applied at once unless it moves money or seats, then the orderer confirms (the existing "held critical
   slot" mechanism). Order lines carry an owner tag, which gives per-person lines and split bills.
4. **Who is speaking**, by effort: camera presence and count (small), microphone array direction (needs hardware), voice fingerprints within one session (large). Start with the camera. Realtime
   Sarvam speech-to-text has no speaker labels, so this must come from other signals, and wrong attribution must fail safe (show it on screen, confirm money).
5. **Session lifecycle:** idle, approach, active, idle warning, closing, reset. Nothing carries between customers. This also keeps speech-to-text billing at the per-conversation figure.

Per vertical, a `party` block in the template: `mode: shared | per_person`, whether to ask head count, whether lines are attributed (cafe yes, metro no), and the confirm rule.

### I. Safety, privacy, cost (S, runs alongside)

- Isolation tests (shop A cannot read or write shop B through any route, including the `/api/agent/*` ones).
- Usage metering per shop: turns, characters spoken, speech seconds, estimated cost. This is what turns the cost analysis into a per-shop bill later.
- Camera: on-device only, nothing stored, counts and a short-lived embedding at most, off by default and a visible indicator when on.
- No API key ever reaches a shop manager's browser.

## 4. Order of work and the demo slice

Dependencies: **A** first; **B** and **C** need A; **D** needs A; **E** needs C and D; **F** needs E; **G** needs B and E; **H** is mostly independent (the voice side) and can run in parallel.

Suggested split for three people: one on A, C, D (data and config), one on E, F, G (admin), one on H and the two new verticals (B).

| When | What | Result |
|---|---|---|
| 6 to 7 Dec | Decisions in section 6; migration `0002`; dynamic vertical list; `shop_id` everywhere with `demo` as default | Everything still works, now shop-aware |
| 7 to 9 Dec | Layered config; kiosk pairing; per-shop catalog paths; accounts, two roles, permission table; cafe template | A second shop exists and is isolated |
| 9 to 11 Dec | Platform console (shops, open-as, fleet basics), shop console (catalog with availability and modifiers, settings, kiosks); cinema snack template; bulk apply with preview | The demo story below works end to end |
| 10 to 11 Dec (parallel) | Session state record, addressee gate, party model with owner tags; camera presence if the model download is approved | The group story works |
| 11 to 12 Dec | Redeploy the live server with Postgres; rehearsal; freeze on 12 Dec; recorded backup of the demo | A demo that does not depend on luck |

**If time runs short, cut in this order:** camera presence, cross-shop template updates, fleet view, menu-photo import, cinema template. Never cut: isolation tests, the permission table,
the cafe flow with availability.

### Demo story (what judges see)

1. Platform admin creates "Cafe Marina" from the cafe template in under a minute and pairs a kiosk.
2. A customer orders by voice; a second person says "make mine large" and it lands on their own line, with the total updated.
3. The shop manager (a different login) marks a pastry sold out; the kiosk stops offering it on the next customer.
4. The platform admin changes the tax label or adds an item to three shops in one go, sees the per-shop preview first, applies, and rolls one back.
5. The fleet page shows kiosks online and this month's estimated cost per shop.

## 5. After the finale (not in the demo slice)

Real email, password reset and SSO; staff role; chain level (`group_id`); POS and ticketing connectors and seat maps; staged rollouts across many shops; per-shop billing from the metering;
backups and restore drills for Postgres; Tamil review of the new templates; replacing the CC BY-NC avatar before any commercial use.

## 6. Decisions needed from the team

| # | Question | Recommendation |
|---|---|---|
| 1 | Multi-shop mode requires Postgres (files stay for the single-shop demo)? | Yes. Put Postgres on the live server before the finale |
| 2 | A shop has several kiosks, each with its own pack (cinema tickets and snacks)? | Yes, the kiosk picks the pack |
| 3 | Login: email and password, or magic link? | Email and password with `scrypt`; keep the PIN as the platform bootstrap |
| 4 | The two new templates for the demo | Cafe and cinema snack counter |
| 5 | Can a shop manager change prices freely? | Yes; the platform admin can lock fields later if a chain needs it |
| 6 | Camera presence model download (a small file from Google's MediaPipe storage) | Approve it, off by default in the product |
| 7 | Is a real shop owner willing to be the pilot or a reference before the 13th? | Ask this week; it matters more than any feature here |

## 7. How we will know it works

- Isolation: a test creates two shops and tries every admin and agent route across them; all fail.
- Permission table: one test per row of section 2 for each role.
- Layers: property tests that the merge order is right and that a bad shop patch never breaks a kiosk (it keeps the last good config).
- Per vertical: an end-to-end purchase for each template, as for `chennai.test.ts`.
- Back-compat: with no `DATABASE_URL` and no users, `docker compose up` behaves exactly as today.
- Live check: two kiosks, two shops, one catalog change visible on one and not the other within the revalidation interval.
