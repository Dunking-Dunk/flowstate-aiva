// Every SQL statement the app and the `db` script use, in one plain JavaScript file so both can import it (the script runs without a build step).
// `db` is a pg Pool or Client. Nothing here is called on a customer's turn except through the adapters, which write behind and never wait.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// A Pool hands out a connection per call; a transaction needs one connection all the way through. A Client or PoolClient is used as it is.
const isPool = (db) => typeof db.totalCount === "number" && typeof db.connect === "function";

const LOCK = 727274; // one number for "somebody is migrating", so two app copies starting together do not both do it

/** The shop everything belongs to when none is named: a single-shop install, and every row from before shops existed. */
export const DEFAULT_SHOP = "demo";
const shopOf = (v) => (typeof v === "string" && v ? v : DEFAULT_SHOP);

/** Applies the .sql files of `dir` that have not run yet, in name order, each in its own transaction. Returns the names it applied. */
export async function migrate(db, dir, log = () => {}) {
  const client = isPool(db) ? await db.connect() : db;
  const release = client !== db;
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK]);
    await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const applied = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      try {
        await client.query("begin");
        await client.query(sql);
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw new Error(`migration ${file} failed: ${err.message}`);
      }
      log(`applied ${file}`);
      applied.push(file);
    }
    return applied;
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK]).catch(() => {});
    if (release) client.release();
  }
}

export async function migrationStatus(db, dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const has = (await db.query("select to_regclass('schema_migrations') as t")).rows[0].t;
  const done = new Set(has ? (await db.query("select name from schema_migrations")).rows.map((r) => r.name) : []);
  return files.map((name) => ({ name, applied: done.has(name) }));
}

// --- catalog ---------------------------------------------------------------------------------------------------------------------------------

/** JSON with the keys of every object in sorted order: Postgres (jsonb) stores keys in its own order, so a plain comparison would call equal things different. */
export const canonical = (v) =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const same = (a, b) => canonical(a) === canonical(b);

/** Are two catalog items (label, price, attrs) the same thing? */
export const sameItem = (a, b) => same({ l: a.label, p: a.price, a: a.attrs ?? {} }, { l: b.label, p: b.price, a: b.attrs ?? {} });

/**
 * Makes the database's catalog of `file.pack` equal to `file` ({ pack, demo, note, currency, items }), and writes a catalog_history row for every item that
 * was added, changed or removed. Safe to run again: nothing changed means no rows written. Returns the counts.
 */
export async function syncCatalog(db, file, { by = "admin", shop: shopId } = {}) {
  const shop = shopOf(shopId);
  const client = isPool(db) ? await db.connect() : db;
  const release = client !== db;
  const counts = { added: 0, changed: 0, deleted: 0, same: 0 };
  try {
    await client.query("begin");
    await client.query(
      `insert into catalog_packs (shop_id, pack, demo, note, currency) values ($1, $2, $3, $4, $5)
       on conflict (shop_id, pack) do update set demo = excluded.demo, note = excluded.note, currency = excluded.currency`,
      [shop, file.pack, file.demo !== false, file.note ?? "", file.currency ?? "INR"],
    );
    const old = new Map((await client.query("select id, label, price, attrs from catalog_items where shop_id = $1 and pack = $2 for update", [shop, file.pack])).rows.map((r) => [r.id, r]));
    let position = 0;
    for (const item of file.items) {
      const before = old.get(item.id);
      old.delete(item.id);
      const after = { id: item.id, label: item.label, price: item.price, attrs: item.attrs ?? {} };
      const kind = !before ? "added" : sameItem(before, after) ? null : "changed";
      await client.query(
        `insert into catalog_items (shop_id, pack, id, label, price, attrs, position) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (shop_id, pack, id) do update set label = excluded.label, price = excluded.price, attrs = excluded.attrs, position = excluded.position,
           updated_at = case when catalog_items.label is distinct from excluded.label or catalog_items.price is distinct from excluded.price or catalog_items.attrs is distinct from excluded.attrs then now() else catalog_items.updated_at end`,
        [shop, file.pack, item.id, item.label, item.price, JSON.stringify(after.attrs), position++],
      );
      if (!kind) {
        counts.same++;
        continue;
      }
      counts[kind]++;
      await client.query(
        "insert into catalog_history (shop_id, pack, item_id, change, old_price, new_price, before, after, changed_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        [shop, file.pack, item.id, kind, before?.price ?? null, after.price, before ? JSON.stringify(before) : null, JSON.stringify(after), by],
      );
    }
    for (const [id, before] of old) {
      counts.deleted++;
      await client.query("delete from catalog_items where shop_id = $1 and pack = $2 and id = $3", [shop, file.pack, id]);
      await client.query(
        "insert into catalog_history (shop_id, pack, item_id, change, old_price, new_price, before, after, changed_by) values ($1, $2, $3, 'deleted', $4, null, $5, null, $6)",
        [shop, file.pack, id, before.price, JSON.stringify(before), by],
      );
    }
    await client.query("commit");
    return counts;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    if (release) client.release();
  }
}

/** The catalog of a pack as the same object the catalog.json file parses to, or null when the database has none. */
export async function loadCatalogFile(db, pack, shop) {
  const meta = (await db.query("select demo, note, currency from catalog_packs where shop_id = $1 and pack = $2", [shopOf(shop), pack])).rows[0];
  if (!meta) return null;
  const items = (await db.query("select id, label, price, attrs from catalog_items where shop_id = $1 and pack = $2 order by position, id", [shopOf(shop), pack])).rows;
  if (!items.length) return null;
  return { pack, demo: meta.demo, note: meta.note, currency: meta.currency, items: items.map((r) => ({ id: r.id, label: r.label, price: r.price, attrs: r.attrs })) };
}

/** A cheap fingerprint of a pack's catalog: changes when any item is added, changed or removed. Lets a cache check for news without reading every row. */
export async function catalogVersion(db, pack, shop) {
  const r = (await db.query("select count(*)::int as n, coalesce(max(extract(epoch from updated_at)), 0)::float8 as t, coalesce(sum(price), 0)::bigint as p from catalog_items where shop_id = $1 and pack = $2", [shopOf(shop), pack])).rows[0];
  return `${r.n}:${r.t}:${r.p}`;
}

// --- sessions --------------------------------------------------------------------------------------------------------------------------------

export async function saveSession(db, session, ttlMs) {
  await db.query(
    `insert into sessions (id, pack, shop_id, kiosk_id, data, saved_at, expires_at) values ($1, $2, $5, $6, $3, now(), now() + ($4 || ' milliseconds')::interval)
     on conflict (id) do update set pack = excluded.pack, data = excluded.data, saved_at = now(), expires_at = excluded.expires_at`,
    [session.id, session.pack ?? "", JSON.stringify(session), String(Math.round(ttlMs)), shopOf(session.shopId), session.kioskId ?? null],
  );
}

export async function loadSession(db, id) {
  const r = await db.query("select data from sessions where id = $1 and expires_at > now()", [id]);
  return r.rows[0]?.data ?? null;
}

export async function deleteSession(db, id) {
  await db.query("delete from sessions where id = $1", [id]);
}

export async function extendSession(db, id, ttlMs) {
  await db.query("update sessions set expires_at = now() + ($2 || ' milliseconds')::interval where id = $1", [id, String(Math.round(ttlMs))]);
}

export async function sweepSessions(db) {
  return (await db.query("delete from sessions where expires_at <= now()")).rowCount;
}

// --- what happened ---------------------------------------------------------------------------------------------------------------------------

const when = (ts) => new Date(typeof ts === "number" ? ts : Date.now());

/** `onlyNew` (the import): a row that is already there (same session, time, kind, words and reply) is not written again, so the import can run any time. */
export async function insertTurn(db, r, { onlyNew = false } = {}) {
  await db.query(
    `insert into turns (ts, session_id, pack, lang, kind, said, confidence, tap, reply, state, chips, cards, options, cart, total, events, banner, shop_id, kiosk_id)
     select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $19, $20
     where not ($18 and exists (select 1 from turns t where t.session_id = $2 and t.ts = $1 and t.kind = $5 and t.said is not distinct from $6 and t.reply = $9))`,
    [
      when(r.ts), r.sessionId, r.pack, r.lang, r.kind, r.said ?? null, r.confidence ?? null, r.tap ?? null, r.reply ?? "", r.state,
      JSON.stringify(r.chips ?? []), JSON.stringify(r.cards ?? []), JSON.stringify(r.options ?? []), JSON.stringify(r.cart ?? []),
      Math.round(r.total ?? 0), JSON.stringify(r.events ?? []), r.banner ?? null, onlyNew, shopOf(r.shopId), r.kioskId ?? null,
    ],
  );
}

/** One bus event or funnel record (what a line of events.jsonl holds). */
export async function insertEvent(db, e, { onlyNew = false } = {}) {
  const { sessionId, ts, pack, lang, type, shopId, kioskId, ...payload } = e;
  await db.query(
    `insert into events (ts, session_id, pack, lang, type, payload, shop_id, kiosk_id) select $1, $2, $3, $4, $5, $6::jsonb, $8, $9
     where not ($7 and exists (select 1 from events x where x.session_id = $2 and x.ts = $1 and x.type = $5 and x.payload = $6::jsonb))`,
    [when(ts), sessionId ?? "", pack ?? "", lang ?? "", type, JSON.stringify(payload), onlyNew, shopOf(shopId), kioskId ?? null],
  );
}

export async function insertAudit(db, source, what, pack, detail, ts, { onlyNew = false, shop, actor } = {}) {
  await db.query(
    `insert into audit_log (ts, source, what, pack, detail, shop_id, actor) select $1, $2, $3, $4, $5::jsonb, $7, $8
     where not ($6 and exists (select 1 from audit_log a where a.ts = $1 and a.source = $2 and a.what = $3 and a.pack is not distinct from $4 and a.detail = $5::jsonb and a.shop_id = $7))`,
    [when(ts), source, what, pack ?? null, JSON.stringify(detail ?? {}), onlyNew, shopOf(shop), actor ?? null],
  );
}

/** The newest change-log rows for a shop, for the admin's history. */
export async function listAudit(db, shop, limit = 50) {
  return (await db.query("select ts, source, what, pack, detail, actor from audit_log where shop_id = $1 order by ts desc, id desc limit $2", [shopOf(shop), limit])).rows.map(
    (r) => ({ ts: r.ts, source: r.source, what: r.what, pack: r.pack, detail: r.detail, actor: r.actor }),
  );
}

export async function insertSettings(db, what, keys, override, ts, { onlyNew = false, shop, by } = {}) {
  await db.query(
    `insert into settings_versions (created_at, what, changed_keys, override, shop_id, changed_by) select $1, $2, $3, $4::jsonb, $6, $7
     where not ($5 and exists (select 1 from settings_versions v where v.what = $2 and v.override = $4::jsonb and v.shop_id = $6))`,
    [when(ts), what, keys ?? [], JSON.stringify(override ?? {}), onlyNew, shopOf(shop), by ?? "admin"],
  );
}

export async function recordOrder(db, o) {
  const client = isPool(db) ? await db.connect() : db;
  const release = client !== db;
  try {
    await client.query("begin");
    await client.query(
      "insert into orders (order_id, session_id, pack, total, created_at, shop_id, kiosk_id, pay_method, seat_count) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (order_id) do nothing",
      [o.orderId, o.sessionId, o.pack, Math.round(o.total), when(o.ts), shopOf(o.shopId), o.kioskId ?? null, o.payMethod ?? null, o.seats || null],
    );
    let i = 0;
    for (const l of o.lines ?? []) {
      await client.query(
        "insert into order_lines (order_id, position, item_label, qty, unit_price) values ($1, $2, $3, $4, $5) on conflict do nothing",
        [o.orderId, i++, l.label, l.qty, l.unitPrice],
      );
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    if (release) client.release();
  }
}

/** The newest sign of whether this shop's orders reach it: a send, a failed send or a test. */
export async function lastDelivery(db, shop) {
  return (await db.query("select what, detail from audit_log where shop_id = $1 and what in ('order.sent', 'order.send_failed', 'order.test') order by ts desc, id desc limit 1", [shopOf(shop)])).rows[0] ?? null;
}

/** A shop's saved examples (null until it saves its own) and how the last run of each went. */
export async function getExamples(db, shop) {
  return (await db.query("select examples, results from shop_examples where shop_id = $1", [shopOf(shop)])).rows[0] ?? null;
}

export async function saveExamples(db, shop, examples) {
  await db.query(
    "insert into shop_examples (shop_id, examples) values ($1, $2) on conflict (shop_id) do update set examples = excluded.examples, updated_at = now()",
    [shopOf(shop), examples ? JSON.stringify(examples) : null],
  );
}

export async function saveExampleResult(db, shop, id, result) {
  await db.query(
    "insert into shop_examples (shop_id, results) values ($1, jsonb_build_object($2::text, $3::jsonb)) on conflict (shop_id) do update set results = shop_examples.results || excluded.results, updated_at = now()",
    [shopOf(shop), id, JSON.stringify(result)],
  );
}

/** The order of one visit, for the screen step that takes a name and number: it must be this shop's and this visit's. */
export async function findOrder(db, shop, orderId, sessionId) {
  const o = (await db.query("select order_id, pack, total from orders where shop_id = $1 and order_id = $2 and session_id = $3", [shopOf(shop), orderId, sessionId])).rows[0];
  if (!o) return null;
  const lines = (await db.query("select item_label, qty, unit_price from order_lines where order_id = $1 order by position", [orderId])).rows;
  return { orderId: o.order_id, pack: o.pack, total: o.total, lines: lines.map((l) => ({ label: l.item_label, qty: l.qty, unitPrice: l.unit_price })) };
}

/** Keeps the name and number of one order. The first answer stands: false when there was already one. */
export async function saveContact(db, shop, orderId, { name, phone }) {
  const r = await db.query("insert into order_contacts (shop_id, order_id, name, phone) values ($1, $2, $3, $4) on conflict do nothing", [shopOf(shop), orderId, name || null, phone || null]);
  return r.rowCount === 1;
}

export async function deleteContactsOlderThan(db, shop, cutoffMs) {
  return (await db.query("delete from order_contacts where shop_id = $1 and created_at < $2", [shopOf(shop), new Date(cutoffMs).toISOString()])).rowCount;
}

export async function deleteContactsOfShop(db, shop) {
  return (await db.query("delete from order_contacts where shop_id = $1", [shopOf(shop)])).rowCount;
}

/** A shop's newest orders with their lines, for the admin's Orders page. */
export async function listOrders(db, shop, limit = 100) {
  const orders = (await db.query("select order_id, session_id, pack, total, created_at, paid_at, kiosk_id, pay_method, paid_by from orders where shop_id = $1 order by created_at desc, order_id limit $2", [shopOf(shop), limit])).rows;
  if (!orders.length) return [];
  const lines = (await db.query("select order_id, position, item_label, qty, unit_price from order_lines where order_id = any($1) order by order_id, position", [orders.map((o) => o.order_id)])).rows;
  const contacts = (await db.query("select order_id, name, phone from order_contacts where shop_id = $1 and order_id = any($2)", [shopOf(shop), orders.map((o) => o.order_id)])).rows;
  return orders.map((o) => ({
    contact: contacts.find((c) => c.order_id === o.order_id) ?? null,
    orderId: o.order_id, sessionId: o.session_id, pack: o.pack, total: o.total, createdAt: o.created_at, paidAt: o.paid_at, kioskId: o.kiosk_id, payMethod: o.pay_method, paidBy: o.paid_by,
    lines: lines.filter((l) => l.order_id === o.order_id).map((l) => ({ label: l.item_label, qty: l.qty, unitPrice: l.unit_price })),
  }));
}

export async function markPaid(db, orderId, ts) {
  await db.query("update orders set paid_at = $2 where order_id = $1 and paid_at is null", [orderId, when(ts)]);
  await db.query("update seat_holds s set expires_at = null from orders o where o.order_id = $1 and s.order_id = o.order_id and s.shop_id = o.shop_id", [orderId]);
}

/** Staff took the money. Only a counter order of their own shop that is not yet paid; false when there is no such order. */
export async function markCounterPaid(db, shop, orderId, who, ts = Date.now()) {
  // An order for seats that were meanwhile given to somebody else cannot be paid: the customer has to choose again.
  const r = await db.query(
    `update orders o set paid_at = $3, paid_by = $4 where o.order_id = $1 and o.shop_id = $2 and o.pay_method = 'counter' and o.paid_at is null
       and (o.seat_count is null or o.seat_count <= (select count(*) from seat_holds s where s.shop_id = o.shop_id and s.order_id = o.order_id))`,
    [orderId, shopOf(shop), when(ts), who],
  );
  if (r.rowCount > 0) await sellSeats(db, orderId, shop);
  return r.rowCount > 0;
}

// --- seats of shows (migration 0010) ------------------------------------------------------------------------------------------------------------

/** Seats of one screening that are somebody else's: sold, or held or booked and not run out. */
export async function takenSeats(db, shop, show, sessionId, now = Date.now()) {
  const r = await db.query(
    "select seat from seat_holds where shop_id = $1 and show_key = $2 and (expires_at is null or expires_at > $3) and (session_id <> $4 or order_id is not null) order by seat",
    [shopOf(shop), show, when(now), sessionId],
  );
  return r.rows.map((x) => x.seat);
}

/** Makes exactly these seats this visit's until `until`. All or nothing: the primary key decides who was first. */
export async function holdSeats(db, shop, sessionId, show, seats, until, now = Date.now()) {
  const id = shopOf(shop);
  const wanted = [...new Set(seats)].sort(); // always taken in the same order, so two counters cannot block each other
  const client = isPool(db) ? await db.connect() : db;
  const release = client !== db;
  try {
    await client.query("begin");
    await client.query("delete from seat_holds where shop_id = $1 and session_id = $2 and order_id is null and expires_at is not null", [id, sessionId]);
    await client.query("delete from seat_holds where shop_id = $1 and show_key = $2 and seat = any($3::text[]) and expires_at <= $4", [id, show, wanted, when(now)]);
    const r = await client.query(
      "insert into seat_holds (shop_id, show_key, seat, session_id, expires_at) select $1, $2, s, $3, $4 from unnest($5::text[]) as s on conflict do nothing",
      [id, show, sessionId, when(until), wanted],
    );
    const all = r.rowCount === wanted.length;
    await client.query(all ? "commit" : "rollback");
    return all;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    if (release) client.release();
  }
}

export async function bookSeats(db, shop, sessionId, orderId, until) {
  await db.query("update seat_holds set order_id = $3, expires_at = $4 where shop_id = $1 and session_id = $2 and order_id is null and expires_at is not null", [shopOf(shop), sessionId, orderId, when(until)]);
}

export async function sellSeats(db, orderId, shop) {
  await db.query("update seat_holds set expires_at = null where shop_id = $2 and order_id = $1", [orderId, shopOf(shop)]);
}

export async function unbookSeats(db, shop, orderId) {
  await db.query("update seat_holds set order_id = null where shop_id = $1 and order_id = $2 and expires_at is not null", [shopOf(shop), orderId]);
}

export async function releaseSeats(db, shop, sessionId) {
  await db.query("delete from seat_holds where shop_id = $1 and session_id = $2 and order_id is null and expires_at is not null", [shopOf(shop), sessionId]);
}

export async function recordHandoff(db, h, { onlyNew = false } = {}) {
  await db.query(
    `insert into handoffs (session_id, pack, lang, requested_at, shop_id, kiosk_id) select $1, $2, $3, $4, $6, $7
     where not ($5 and exists (select 1 from handoffs x where x.session_id = $1 and x.requested_at = $4))`,
    [h.sessionId, h.pack, h.lang, when(h.ts), onlyNew, shopOf(h.shopId), h.kioskId ?? null],
  );
}

// --- the counter's work (the staff screen) ------------------------------------------------------------------------------------------------------

/** A call for staff stays on the screen this long; an order waiting to be paid or handed over, longer. */
const CALL_MINUTES = 30;
const BOARD_HOURS = 12;

/** What staff of one shop have to do now: who asked for help, which orders wait for money or to be handed over, and receipts that did not get through. */
export async function staffBoard(db, shop, now = Date.now()) {
  const id = shopOf(shop);
  const callsFrom = when(now - CALL_MINUTES * 60_000);
  const ordersFrom = when(now - BOARD_HOURS * 3_600_000);
  const calls = (await db.query(
    `select h.id, h.kiosk_id, h.lang, h.requested_at, h.claimed_by, k.name as counter from handoffs h left join kiosks k on k.id = h.kiosk_id
      where h.shop_id = $1 and h.resolved_at is null and h.requested_at >= $2 order by h.requested_at`, [id, callsFrom])).rows;
  // An order nobody paid on the screen was abandoned, so it is not work for anyone.
  const orders = (await db.query(
    `select o.order_id, o.total, o.created_at, o.paid_at, o.pay_method, k.name as counter from orders o left join kiosks k on k.id = o.kiosk_id
      where o.shop_id = $1 and o.created_at >= $2 and o.handed_at is null and (o.paid_at is not null or o.pay_method in ('counter', 'none')) order by o.created_at limit 100`, [id, ordersFrom])).rows;
  const lines = orders.length ? (await db.query("select order_id, item_label, qty from order_lines where order_id = any($1) order by order_id, position", [orders.map((o) => o.order_id)])).rows : [];
  const failed = (await db.query("select id, order_id, channel, last2, updated_at from messages where shop_id = $1 and state = 'failed' and updated_at >= $2 order by updated_at desc limit 20", [id, ordersFrom])).rows;
  return {
    calls: calls.map((c) => ({ id: Number(c.id), counter: c.counter ?? null, lang: c.lang, at: c.requested_at, claimedBy: c.claimed_by })),
    orders: orders.map((o) => ({
      orderId: o.order_id, total: o.total, at: o.created_at, counter: o.counter ?? null, payMethod: o.pay_method, paid: o.paid_at !== null,
      lines: lines.filter((l) => l.order_id === o.order_id).map((l) => ({ label: l.item_label, qty: l.qty })),
    })),
    failed: failed.map((m) => ({ id: m.id, orderId: m.order_id, channel: m.channel, last2: m.last2, at: m.updated_at })),
  };
}

/** "I'm coming": the first to say so keeps it. False when there is no such open call in this shop. */
export async function claimCall(db, shop, callId, who, ts = Date.now()) {
  const r = await db.query("update handoffs set claimed_by = $3, claimed_at = $4 where id = $1 and shop_id = $2 and claimed_by is null and resolved_at is null", [callId, shopOf(shop), who, when(ts)]);
  return r.rowCount > 0;
}

export async function resolveCall(db, shop, callId, ts = Date.now()) {
  const r = await db.query("update handoffs set resolved_at = $3 where id = $1 and shop_id = $2 and resolved_at is null", [callId, shopOf(shop), when(ts)]);
  return r.rowCount > 0;
}

/** The customer went back to the assistant: their call, if nobody is on the way yet, is over. */
export async function cancelCalls(db, sessionId, ts = Date.now()) {
  await db.query("update handoffs set resolved_at = $2 where session_id = $1 and resolved_at is null and claimed_by is null", [sessionId, when(ts)]);
}

export async function markHandedOver(db, shop, orderId, who, ts = Date.now()) {
  const r = await db.query(
    "update orders set handed_at = $3, handed_by = $4 where order_id = $1 and shop_id = $2 and handed_at is null and (paid_at is not null or pay_method = 'none')",
    [orderId, shopOf(shop), when(ts), who],
  );
  return r.rowCount > 0;
}

/** One row a message: written when first tried, and updated by each later try. */
export async function saveMessage(db, m) {
  await db.query(
    `insert into messages (id, shop_id, kiosk_id, order_id, channel, state, attempts, last2) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (id) do update set state = excluded.state, attempts = excluded.attempts, updated_at = now() where messages.attempts <= excluded.attempts`,
    [m.id, shopOf(m.shopId), m.kioskId ?? null, m.orderId, m.channel, m.state, m.attempts, m.last2],
  );
}

// --- shops -----------------------------------------------------------------------------------------------------------------------------------

const SHOP_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const shopRow = (r) => ({
  id: r.id, name: r.name, vertical: r.vertical, status: r.status, languages: r.languages, timezone: r.timezone, currency: r.currency,
  settings: r.settings, presets: r.presets ?? {}, draft: r.draft ?? null, templateVersion: r.template_version, tags: r.tags ?? [], onboarding: r.onboarding ?? {}, createdAt: r.created_at,
});

/** A new shop. The id is lowercase words joined by '-'. Throws when it is not, or when it is taken. */
export async function createShop(db, { id, name, vertical, languages, timezone, currency }) {
  if (!SHOP_ID.test(id ?? "")) throw new Error(`"${id}" is not a shop id: use lowercase words joined by '-'.`);
  if (!name?.trim()) throw new Error("A shop needs a name.");
  if (!vertical) throw new Error("A shop needs a vertical.");
  try {
    const r = await db.query(
      `insert into shops (id, name, vertical, languages, timezone, currency) values ($1, $2, $3, $4, coalesce($5, 'Asia/Kolkata'), coalesce($6, 'INR')) returning *`,
      [id, name.trim(), vertical, languages?.length ? languages : ["en"], timezone ?? null, currency ?? null],
    );
    return shopRow(r.rows[0]);
  } catch (err) {
    if (err.code === "23505") throw new Error(`There is already a shop "${id}".`);
    throw err;
  }
}

export async function getShop(db, id) {
  const r = (await db.query("select * from shops where id = $1", [id])).rows[0];
  return r ? shopRow(r) : null;
}

export async function listShops(db) {
  return (await db.query("select * from shops order by created_at, id")).rows.map(shopRow);
}

/** A shop with history is never deleted: it is suspended (its kiosks stop being served) and can be switched back on. */
export async function setShopStatus(db, id, status) {
  if (status !== "active" && status !== "suspended") throw new Error(`Unknown status "${status}".`);
  const r = await db.query("update shops set status = $2 where id = $1", [id, status]);
  if (!r.rowCount) throw new Error(`There is no shop "${id}".`);
}

// --- kiosks ----------------------------------------------------------------------------------------------------------------------------------

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const PAIRING_MS = 10 * 60 * 1000;
const kioskRow = (r) => ({
  id: r.id, shopId: r.shop_id, name: r.name, pack: r.pack, settings: r.settings, draft: r.draft ?? null, paired: r.paired_at !== null, pairedAt: r.paired_at, lastSeenAt: r.last_seen_at,
  pairingOpen: r.pair_code_hash !== null && r.pair_expires_at !== null && new Date(r.pair_expires_at) > new Date(),
});

/** Eight digits, from a secure source. The code is single use and lives ten minutes. */
const newCode = () => String(crypto.randomInt(0, 100_000_000)).padStart(8, "0");

/** Opens (or reopens) pairing: a new code, and any device paired before is signed out. Returns the code once; only its hash is kept. */
async function openPairing(db, kioskId) {
  for (let tries = 0; tries < 5; tries++) {
    const code = newCode();
    try {
      const r = await db.query(
        "update kiosks set pair_code_hash = $2, pair_expires_at = now() + ($3 || ' milliseconds')::interval, token_hash = null, paired_at = null where id = $1",
        [kioskId, sha256(code), String(PAIRING_MS)],
      );
      if (!r.rowCount) throw new Error(`There is no kiosk "${kioskId}".`);
      return { code, expiresAt: new Date(Date.now() + PAIRING_MS) };
    } catch (err) {
      if (err.code !== "23505") throw err; // the same code is already open for another kiosk: draw another
    }
  }
  throw new Error("Could not make a pairing code, try again.");
}

/** A new counter in a shop. It is not paired yet: the code returned is what the device enters. */
export async function createKiosk(db, { id, shopId, name, pack }) {
  if (!SHOP_ID.test(id ?? "")) throw new Error(`"${id}" is not a kiosk id: use lowercase words joined by '-'.`);
  if (!name?.trim()) throw new Error("A kiosk needs a name.");
  if (!pack) throw new Error("A kiosk needs a pack.");
  try {
    await db.query("insert into kiosks (id, shop_id, name, pack) values ($1, $2, $3, $4)", [id, shopId, name.trim(), pack]);
  } catch (err) {
    if (err.code === "23505") throw new Error(`There is already a kiosk "${id}".`);
    if (err.code === "23503") throw new Error(`There is no shop "${shopId}".`);
    throw err;
  }
  const pairing = await openPairing(db, id);
  return { kiosk: await getKiosk(db, id), ...pairing }; // read after the code is made, so the record says pairing is open
}

/** Signs the device out and makes a new code for the next one. */
export const repairKiosk = openPairing;

/** A device enters its code: if it is right, still open and unused, the kiosk is paired and the device gets its token (shown once; only its hash is kept). */
export async function pairKiosk(db, code) {
  if (!/^\d{8}$/.test(String(code ?? "").replace(/\s/g, ""))) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  const r = await db.query(
    `update kiosks set pair_code_hash = null, pair_expires_at = null, token_hash = $2, paired_at = now()
     where pair_code_hash = $1 and pair_expires_at > now() returning id, shop_id`,
    [sha256(String(code).replace(/\s/g, "")), sha256(token)],
  );
  return r.rows[0] ? { token, kioskId: r.rows[0].id, shopId: r.rows[0].shop_id } : null;
}

/** The kiosk and its shop for a device token, or null (unknown, or signed out). */
export async function kioskByToken(db, token) {
  const r = (
    await db.query(
      `select k.*, s.name as shop_name, s.vertical, s.status as shop_status, s.languages, s.timezone, s.currency, s.settings as shop_settings, s.template_version, s.tags, s.onboarding
       from kiosks k join shops s on s.id = k.shop_id where k.token_hash = $1`,
      [sha256(String(token ?? ""))],
    )
  ).rows[0];
  if (!r) return null;
  return {
    kiosk: kioskRow(r),
    shop: { id: r.shop_id, name: r.shop_name, vertical: r.vertical, status: r.shop_status, languages: r.languages, timezone: r.timezone, currency: r.currency, settings: r.shop_settings, templateVersion: r.template_version, tags: r.tags ?? [], onboarding: r.onboarding ?? {} },
  };
}

export async function getKiosk(db, id) {
  const r = (await db.query("select * from kiosks where id = $1", [id])).rows[0];
  return r ? kioskRow(r) : null;
}

export async function listKiosks(db, shopId) {
  const r = shopId ? await db.query("select * from kiosks where shop_id = $1 order by created_at, id", [shopId]) : await db.query("select * from kiosks order by shop_id, created_at, id");
  return r.rows.map(kioskRow);
}

/** Remembers that a kiosk is alive. Called in the background, and not more than once a minute per kiosk by the caller. */
export async function touchKiosk(db, id) {
  await db.query("update kiosks set last_seen_at = now() where id = $1", [id]);
}

/** Signs the device out for good and removes the kiosk. Its history stays (records keep the kiosk id as text). */
export async function deleteKiosk(db, id) {
  const r = await db.query("delete from kiosks where id = $1", [id]);
  if (!r.rowCount) throw new Error(`There is no kiosk "${id}".`);
  await db.query("delete from config_versions where kiosk_id = $1", [id]); // a new counter with the same name starts with no history
}

/** Replaces a shop's own settings (the caller has already checked and merged them). */
export async function setShopSettings(db, id, settings) {
  const r = await db.query("update shops set settings = $2::jsonb where id = $1", [id, JSON.stringify(settings ?? {})]);
  if (!r.rowCount) throw new Error(`There is no shop "${id}".`);
}

export async function setShopPresets(db, id, presets) {
  await db.query("update shops set presets = $2::jsonb where id = $1", [id, JSON.stringify(presets ?? {})]);
}

export async function setKioskSettings(db, id, settings) {
  const r = await db.query("update kiosks set settings = $2::jsonb where id = $1", [id, JSON.stringify(settings ?? {})]);
  if (!r.rowCount) throw new Error(`There is no kiosk "${id}".`);
}

// --- draft and published versions --------------------------------------------------------------------------------------------------------------

/** The unpublished changes of a shop or a counter; null for none. */
export async function setDraft(db, table, id, draft) {
  if (table !== "shops" && table !== "kiosks") throw new Error(`no drafts in ${table}`);
  await db.query(`update ${table} set draft = $2::jsonb where id = $1`, [id, draft === null ? null : JSON.stringify(draft)]);
}

const versionRow = (r) => ({ id: Number(r.id), shopId: r.shop_id, kioskId: r.kiosk_id, version: r.version, settings: r.settings, publishedAt: r.published_at, publishedBy: r.published_by });

export async function addVersion(db, shopId, kioskId, settings, by) {
  await db.query(
    `insert into config_versions (shop_id, kiosk_id, version, settings, published_by)
     select $1, $2, coalesce(max(version), 0) + 1, $3::jsonb, $4 from config_versions where shop_id = $1 and kiosk_id is not distinct from $2`,
    [shopId, kioskId, JSON.stringify(settings ?? {}), by],
  );
}

/** Newest first. kioskId null: the shop's own versions. */
export async function listVersions(db, shopId, kioskId, limit = 10) {
  const r = await db.query("select * from config_versions where shop_id = $1 and kiosk_id is not distinct from $2 order by version desc limit $3", [shopId, kioskId, limit]);
  return r.rows.map(versionRow);
}

export async function getVersion(db, id) {
  const r = (await db.query("select * from config_versions where id = $1", [id])).rows[0];
  return r ? versionRow(r) : null;
}

// --- people ----------------------------------------------------------------------------------------------------------------------------------

const userRow = (r) => ({ id: r.id, email: r.email, role: r.role, shopId: r.shop_id, disabled: r.disabled, createdAt: r.created_at, lastLoginAt: r.last_login_at });

/** A person who may sign in to the admin. The email is stored in lower case. A platform admin has no shop; a shop manager has one. */
export async function createUser(db, { email, passwordHash, role, shopId }) {
  const mail = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(mail)) throw new Error(`"${email}" is not an email address.`);
  if (role !== "platform_admin" && role !== "shop_manager" && role !== "staff") throw new Error(`Unknown role "${role}".`);
  if (role !== "platform_admin" && !shopId) throw new Error(role === "staff" ? "Counter staff need a shop." : "A shop manager needs a shop.");
  try {
    const r = await db.query("insert into users (email, password_hash, role, shop_id) values ($1, $2, $3, $4) returning *", [mail, passwordHash, role, role === "platform_admin" ? null : shopId]);
    return userRow(r.rows[0]);
  } catch (err) {
    if (err.code === "23505") throw new Error(`There is already a person with the email ${mail}.`);
    if (err.code === "23503") throw new Error(`There is no shop "${shopId}".`);
    throw err;
  }
}

/** The row to check a password against (with its hash), or null. */
export async function userForLogin(db, email) {
  const r = (await db.query("select * from users where email = $1", [String(email ?? "").trim().toLowerCase()])).rows[0];
  return r ? { ...userRow(r), passwordHash: r.password_hash } : null;
}

export async function getUser(db, id) {
  const r = (await db.query("select * from users where id = $1", [id])).rows[0];
  return r ? userRow(r) : null;
}

/** People of one shop, or everybody when no shop is named. */
export async function listUsers(db, shopId) {
  const r = shopId ? await db.query("select * from users where shop_id = $1 order by created_at, email", [shopId]) : await db.query("select * from users order by created_at, email");
  return r.rows.map(userRow);
}

export async function countUsers(db) {
  return (await db.query("select count(*)::int as n from users where not disabled")).rows[0].n;
}

export async function setUserDisabled(db, id, disabled) {
  const r = await db.query("update users set disabled = $2 where id = $1", [id, !!disabled]);
  if (!r.rowCount) throw new Error("There is no such person.");
}

export async function setUserPassword(db, id, passwordHash) {
  const r = await db.query("update users set password_hash = $2 where id = $1", [id, passwordHash]);
  if (!r.rowCount) throw new Error("There is no such person.");
}

export async function touchLogin(db, id) {
  await db.query("update users set last_login_at = now() where id = $1", [id]);
}

// --- a shop's records, for its admin ---------------------------------------------------------------------------------------------------------------

/** Removes a shop's saved conversations (the privacy delete). Returns how many turns went. */
export async function deleteTurnsOfShop(db, shop) {
  return (await db.query("delete from turns where shop_id = $1", [shopOf(shop)])).rowCount ?? 0;
}

/** Removes a shop's saved conversations older than a time (retention). Returns how many turns went. */
export async function deleteTurnsOlderThan(db, shop, cutoffMs) {
  return (await db.query("delete from turns where shop_id = $1 and ts < to_timestamp($2 / 1000.0)", [shopOf(shop), cutoffMs])).rowCount ?? 0;
}

/** The change log of one pack's catalog in a shop, newest first. */
export async function catalogHistory(db, shop, pack, limit = 50) {
  return (
    await db.query(
      "select id, item_id, change, old_price, new_price, before, after, changed_by, changed_at from catalog_history where shop_id = $1 and pack = $2 order by id desc limit $3",
      [shopOf(shop), pack, limit],
    )
  ).rows.map((r) => ({ id: Number(r.id), itemId: r.item_id, change: r.change, oldPrice: r.old_price, newPrice: r.new_price, before: r.before, after: r.after, by: r.changed_by, at: r.changed_at }));
}

/** One shop's counts for a stretch of time: conversations, orders and what was paid. Cost estimates are made from these by the caller. */
export async function shopUsage(db, shop, sinceMs) {
  const since = new Date(sinceMs);
  const t = (await db.query("select count(distinct session_id)::int as conversations, count(*)::int as turns, coalesce(sum(length(reply)), 0)::int as reply_chars, coalesce(sum(length(said)), 0)::int as said_chars from turns where shop_id = $1 and ts >= $2", [shopOf(shop), since])).rows[0];
  const o = (await db.query("select count(*)::int as orders, coalesce(sum(total) filter (where paid_at is not null), 0)::bigint as paid_total from orders where shop_id = $1 and created_at >= $2", [shopOf(shop), since])).rows[0];
  return { conversations: t.conversations, turns: t.turns, replyChars: t.reply_chars, saidChars: t.said_chars, orders: o.orders, paidTotal: Number(o.paid_total) };
}

/**
 * One shop since `sinceMs`, counter by counter, and its best sellers. Every row of the shop is in exactly one counter (or in "no counter", the screen that was
 * never paired), so the rows add up to the shop's own figures.
 */
export async function counterReport(db, shop, sinceMs) {
  const id = shopOf(shop);
  const since = new Date(sinceMs);
  const rows = (await db.query(
    `with chats as (select kiosk_id, count(distinct session_id)::int as chats from turns where shop_id = $1 and ts >= $2 group by kiosk_id),
          sales as (select kiosk_id, count(*)::int as orders, count(*) filter (where paid_at is not null)::int as paid,
                           coalesce(sum(total) filter (where paid_at is not null), 0)::bigint as taken,
                           coalesce(sum(total) filter (where paid_at is null and pay_method = 'counter'), 0)::bigint as owed
                    from orders where shop_id = $1 and created_at >= $2 group by kiosk_id),
          calls as (select kiosk_id, count(*)::int as calls from handoffs where shop_id = $1 and requested_at >= $2 group by kiosk_id),
          counters as (select id as kiosk_id from kiosks where shop_id = $1 union select kiosk_id from chats union select kiosk_id from sales union select kiosk_id from calls)
     select c.kiosk_id, k.name, coalesce(h.chats, 0) as chats, coalesce(s.orders, 0) as orders, coalesce(s.paid, 0) as paid, coalesce(s.taken, 0) as taken,
            coalesce(s.owed, 0) as owed, coalesce(a.calls, 0) as calls
     from counters c
       left join kiosks k on k.id = c.kiosk_id and k.shop_id = $1
       left join chats h on h.kiosk_id is not distinct from c.kiosk_id
       left join sales s on s.kiosk_id is not distinct from c.kiosk_id
       left join calls a on a.kiosk_id is not distinct from c.kiosk_id
     order by k.name nulls last, c.kiosk_id`,
    [id, since],
  )).rows;
  // A line's label may end in what was chosen ("(large)", "(C4 C5)") and a screening's in its time: sales are counted by the product.
  const items = (await db.query(
    `select regexp_replace(l.item_label, '(, \\d{1,2}:\\d{2} [ap]m.*| \\(.*\\))$', '') as label, sum(l.qty)::int as qty, sum(l.qty * l.unit_price)::bigint as taken
     from order_lines l join orders o on o.order_id = l.order_id where o.shop_id = $1 and o.created_at >= $2 and o.paid_at is not null
     group by 1 order by 3 desc, 1 limit 10`,
    [id, since],
  )).rows;
  return {
    counters: rows.map((r) => ({ kioskId: r.kiosk_id, name: r.name, chats: r.chats, orders: r.orders, paid: r.paid, taken: Number(r.taken), owed: Number(r.owed), calls: r.calls })),
    items: items.map((r) => ({ label: r.label, qty: r.qty, taken: Number(r.taken) })),
  };
}

/** Sets a shop's tags (the platform admin's labels). */
export async function setShopTags(db, id, tags) {
  const clean = [...new Set((tags ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  const r = await db.query("update shops set tags = $2 where id = $1", [id, clean]);
  if (!r.rowCount) throw new Error(`There is no shop "${id}".`);
  return clean;
}

// --- changes to many shops, and the checklist --------------------------------------------------------------------------------------------------------

/** Records one bulk change and what it did to each shop it reached. `results`: [{ shopId, status, message, before, after }]. */
export async function recordBulk(db, { id: given, actor, selector, change, results }) {
  const client = isPool(db) ? await db.connect() : db;
  const release = client !== db;
  try {
    await client.query("begin");
    const id = (await client.query("insert into bulk_batches (id, actor, selector, change) values (coalesce($4, gen_random_uuid()::text), $1, $2::jsonb, $3::jsonb) returning id", [actor, JSON.stringify(selector), JSON.stringify(change), given ?? null])).rows[0].id;
    for (const r of results) {
      await client.query(
        "insert into bulk_results (batch_id, shop_id, status, message, before, after) values ($1, $2, $3, $4, $5::jsonb, $6::jsonb)",
        [id, r.shopId, r.status, r.message ?? "", JSON.stringify(r.before ?? null), JSON.stringify(r.after ?? null)],
      );
    }
    await client.query("commit");
    return id;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    if (release) client.release();
  }
}

const batchRow = (r) => ({ id: r.id, createdAt: r.created_at, actor: r.actor, selector: r.selector, change: r.change });
const resultRow = (r) => ({ batchId: r.batch_id, shopId: r.shop_id, status: r.status, message: r.message, before: r.before, after: r.after, rolledBackAt: r.rolled_back_at });

export async function getBulk(db, id) {
  const b = (await db.query("select * from bulk_batches where id = $1", [id])).rows[0];
  if (!b) return null;
  const results = (await db.query("select * from bulk_results where batch_id = $1 order by shop_id", [id])).rows.map(resultRow);
  return { ...batchRow(b), results };
}

export async function listBulk(db, limit = 20) {
  const rows = (await db.query("select * from bulk_batches order by created_at desc, id limit $1", [limit])).rows;
  const out = [];
  for (const b of rows) out.push({ ...batchRow(b), results: (await db.query("select * from bulk_results where batch_id = $1 order by shop_id", [b.id])).rows.map(resultRow) });
  return out;
}

export async function markRolledBack(db, batchId, shopId) {
  const r = await db.query("update bulk_results set status = 'rolled_back', rolled_back_at = now() where batch_id = $1 and shop_id = $2 and status = 'applied'", [batchId, shopId]);
  if (!r.rowCount) throw new Error("That change was not applied to this shop, or has already been put back.");
}

export async function setOnboardingFlag(db, shopId, key, value) {
  const r = await db.query("update shops set onboarding = onboarding || jsonb_build_object($2::text, $3::boolean) where id = $1", [shopId, key, !!value]);
  if (!r.rowCount) throw new Error(`There is no shop "${shopId}".`);
}

/** Facts the checklist reads: counters paired, conversations held, people who have signed in. */
export async function onboardingFacts(db, shopId) {
  const k = (await db.query("select count(*)::int as total, count(*) filter (where paired_at is not null)::int as paired from kiosks where shop_id = $1", [shopId])).rows[0];
  const t = (await db.query("select count(*)::int as n from turns where shop_id = $1", [shopId])).rows[0];
  const u = (await db.query("select count(*)::int as n from users where shop_id = $1 and last_login_at is not null and not disabled", [shopId])).rows[0];
  const c = (await db.query("select count(*)::int as n from catalog_history where shop_id = $1 and changed_by not in ('template', 'template-update')", [shopId])).rows[0];
  return { kiosks: k.total, paired: k.paired, turns: t.n, signedIn: u.n, menuEdits: c.n };
}

/** The newest history row of each item of a pack in a shop: who last touched it. Lets a template update tell what the shop has changed. */
export async function lastTouch(db, shop, pack) {
  const r = await db.query(
    `select distinct on (item_id) item_id, change, after, changed_by from catalog_history where shop_id = $1 and pack = $2 order by item_id, id desc`,
    [shopOf(shop), pack],
  );
  return new Map(r.rows.map((x) => [x.item_id, { change: x.change, after: x.after, by: x.changed_by }]));
}

/** Sets the template version a shop has caught up with. */
export async function setTemplateVersion(db, id, version) {
  const r = await db.query("update shops set template_version = $2 where id = $1", [id, version]);
  if (!r.rowCount) throw new Error(`There is no shop "${id}".`);
}
