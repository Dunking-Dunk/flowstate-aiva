# The database

A plain Postgres (16), optional. Without `DATABASE_URL` the app works exactly as before, from files and memory.

## Start it and look at it

```powershell
make db          # Postgres in Docker on 127.0.0.1:5432 (docker compose --profile db up -d --wait db)
make psql        # a psql prompt
```

Default login (your own computer only): user `aiva`, password `aiva_local_only`, database `aiva`. Change them with `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` in `.env`.

## Use it from the app

Put this in `.env` (inside Docker the host is `db`; from your own computer it is `127.0.0.1`) and restart the app:

```
DATABASE_URL=postgres://aiva:aiva_local_only@db:5432/aiva
```

What then happens (step 3 of the migration in `docs/PRODUCT-PLAN.md`, "write to both"):

| What | Where it is kept | How |
|---|---|---|
| Tables | `db/migrations/*.sql` | the app applies the files that have not run yet when it starts (it retries for a while if the database is still starting) |
| Live sessions | `sessions` | memory stays the hot copy; every save is also written to Postgres behind the turn; the database is read only for a session the memory does not know (after a restart) |
| Turns, events | `turns`, `events` | the same masked lines as `data/conversations.jsonl` and `data/events.jsonl`, written in the background |
| Orders, payments, staff calls | `orders`, `order_lines`, `handoffs` | from the `order.created`, `payment.success` and `handoff.requested` events |
| Catalog and its changes | `catalog_packs`, `catalog_items`, `catalog_history` | every admin save; one history row per item added, changed or removed |
| Product pictures a shop uploaded | `catalog_pictures` (the demo shop: `data/pictures/`) | the admin's product form |
| Settings and the admin's change log | `settings_versions`, `audit_log` | every save |
| Shops, counters, people | `shops`, `kiosks`, `users` | migrations `0002` to `0005` (see `docs/PLATFORM-PLAN.md`). Shops and kiosks are used on the request path (pairing, per-shop config and catalog); `users` are the people who sign in to the admin (email and scrypt hash; the session cookie is signed with `SESSION_SECRET`, or a secret the app creates in `data/session.secret`) |
| Changes to many shops, the checklist | `bulk_batches`, `bulk_results`, `shops.onboarding` | migration `0005`: one row per change and per shop it reached, with what the shop was before, so one shop can be put back |

**Shops.** Every row the app records (sessions, turns, events, orders, staff calls, settings, the change log) has a `shop_id`, and a catalog belongs to a `(shop_id, pack)`. Anything that does not name a shop belongs to the shop `demo`, which migration `0002` creates and to which all older rows were assigned, so a single-shop install behaves as before. The shop of a conversation is set by the server, never taken from a request. A shop is never deleted, only suspended (`setShopStatus`).

The files are still written and still read: the database is a second copy until you switch. **A database that is down, slow or full never reaches a customer**: every call has a short limit, a failure is logged once in a while, and for 15 seconds after it the app does not try the database at all.

To read the catalog from the database too, set `CATALOG_SOURCE=postgres`. It is loaded into memory (a turn makes no query), checked for changes in the background every few seconds, and the files answer if the database has no catalog for the pack or is down.

## Copy what you already have, and compare

```powershell
make db-import   # creates the tables, then copies packs/ and data/ in. Safe to run again, at any time: a row that is already there is not copied twice.
make db-check    # compares the catalogs and the number of turns and events with the files
```

(The same without `make`: `npm run db:import --prefix apps/web`, `npm run db:check --prefix apps/web`; `db:migrate` and `db:status` also exist. They use `DATABASE_URL`, or the local container when it is not set.)

## Changing the tables

Add a new file `db/migrations/<next number>_<what>.sql` (plain SQL). Never edit one that has been applied anywhere: it will not run again. Each file runs in its own transaction, so a failing one leaves nothing half done.

## Not here yet

Signing in with users instead of the one PIN, pairing a kiosk, per-shop settings and per-shop catalog files (`docs/PLATFORM-PLAN.md`, workstreams C and D); the knowledge base, and the station and place lists still live in files (`docs/PRODUCT-PLAN.md`, D and E).

## Tests

`apps/web/tests/postgres.test.ts` runs against a real Postgres when `TEST_DATABASE_URL` is set (each run uses its own schema and removes it): `TEST_DATABASE_URL=postgres://aiva:aiva_local_only@127.0.0.1:5432/aiva npm test --prefix apps/web`. CI starts a Postgres service for it. Without the variable those tests are skipped.
