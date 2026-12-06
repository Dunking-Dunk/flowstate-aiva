// The database's own commands. Run from the repo root or apps/web:
//   npm run db:migrate --prefix apps/web      create or update the tables
//   npm run db:status --prefix apps/web       which migrations ran, and how many rows each table has
//   npm run db:import --prefix apps/web       copy what is in packs/ and data/ into the database (safe to run again)
//   npm run db:check --prefix apps/web        compare the files with the database (the "write to both, compare" step)
// DATABASE_URL says where. Without it, the local container from `make db` is used (127.0.0.1:5432).
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { catalogVersion, insertAudit, insertEvent, insertSettings, insertTurn, loadCatalogFile, migrate, migrationStatus, recordHandoff, recordOrder, sameItem, syncCatalog } from "../src/modules/postgres/data.mjs";

const cwd = process.cwd();
const root = fs.existsSync(path.join(cwd, "apps/web")) ? cwd : path.resolve(cwd, "../..");
const PACKS = process.env.PACKS_DIR ?? path.join(root, "packs");
const DATA = process.env.DATA_DIR ?? path.join(root, "data");
const MIGRATIONS = process.env.MIGRATIONS_DIR ?? path.join(root, "db/migrations");
const URL = process.env.DATABASE_URL?.trim() || "postgres://aiva:aiva_local_only@127.0.0.1:5432/aiva";
const PACK_IDS = fs.readdirSync(path.join(PACKS, "vertical"), { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(PACKS, "vertical", d.name, "pack.json"))).map((d) => d.name).sort();

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n") : []).filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const withRotated = (f) => [...lines(`${f}.1`), ...lines(f)]; // the rotated file holds the older lines
const catalogFile = (pack) => {
  const edited = path.join(DATA, "packs", pack, "catalog.json");
  return { file: readJson(fs.existsSync(edited) ? edited : path.join(PACKS, "vertical", pack, "catalog.json")), edited: fs.existsSync(edited) };
};
const count = async (db, table) => Number((await db.query(`select count(*) from ${table}`)).rows[0].count);

async function importAll(db) {
  for (const pack of PACK_IDS) {
    const { file, edited } = catalogFile(pack);
    const c = await syncCatalog(db, file, { by: "import" });
    console.log(`catalog ${pack} (${edited ? "the admin's copy" : "shipped"}): ${c.added} added, ${c.changed} changed, ${c.deleted} removed, ${c.same} unchanged`);
  }
  // Every row is checked against what is already there, so the import can run at any time, also while the app is writing: nothing is copied twice.
  const copy = async (label, table, rows, write) => {
    const before = await count(db, table);
    await db.query("begin");
    try {
      for (const r of rows) await write(r);
      await db.query("commit");
    } catch (err) {
      await db.query("rollback");
      throw err;
    }
    console.log(`${label}: ${(await count(db, table)) - before} new of ${rows.length} in the files (${table} now ${await count(db, table)})`);
  };
  const only = { onlyNew: true };
  const override = path.join(DATA, "config.override.json");
  if (fs.existsSync(override)) await copy("settings", "settings_versions", [readJson(override)], (o) => insertSettings(db, "imported", [], o, undefined, only));
  const audits = [
    ...lines(path.join(DATA, "config.audit.jsonl")).map((r) => ({ source: "config", what: r.what, pack: null, detail: { keys: r.keys }, ts: r.ts })),
    ...lines(path.join(DATA, "pack.audit.jsonl")).map((r) => ({ source: "pack", what: r.what, pack: r.pack, detail: { detail: r.detail }, ts: r.ts })),
  ];
  await copy("audit", "audit_log", audits, (a) => insertAudit(db, a.source, a.what, a.pack, a.detail, a.ts, only));
  await copy("conversations", "turns", withRotated(path.join(DATA, "conversations.jsonl")), (t) => insertTurn(db, t, only));
  const events = withRotated(path.join(DATA, "events.jsonl")).filter((e) => e.type && e.type !== "speech.partial");
  await copy("events", "events", events, (e) => insertEvent(db, e, only));
  // Orders and staff calls are rebuilt from the events: the cart of an old order is not in the log, so its lines stay empty (an order the app wrote itself keeps its lines).
  const created = events.filter((e) => e.type === "order.created");
  const paid = new Map(events.filter((e) => e.type === "payment.success").map((e) => [e.orderId, e.ts]));
  await copy("orders", "orders", created, async (e) => {
    await recordOrder(db, { orderId: e.orderId, sessionId: e.sessionId, pack: e.pack, total: e.total, ts: e.ts, lines: [] });
    if (paid.has(e.orderId)) await db.query("update orders set paid_at = $2 where order_id = $1 and paid_at is null", [e.orderId, new Date(paid.get(e.orderId))]);
  });
  await copy("handoffs", "handoffs", events.filter((e) => e.type === "handoff.requested"), (e) => recordHandoff(db, e, only));
}

async function check(db) {
  let bad = 0;
  for (const pack of PACK_IDS) {
    const { file } = catalogFile(pack);
    const stored = await loadCatalogFile(db, pack);
    if (!stored) { console.log(`catalog ${pack}: NOT in the database (run db:import)`); bad++; continue; }
    const mine = new Map(file.items.map((i) => [i.id, i]));
    const theirs = new Map(stored.items.map((i) => [i.id, i]));
    const diff = [];
    for (const [id, i] of mine) {
      const j = theirs.get(id);
      if (!j) diff.push(`${id}: only in the file`);
      else if (!sameItem(i, j)) diff.push(`${id}: differs (file ${i.price}, database ${j.price})`);
    }
    for (const id of theirs.keys()) if (!mine.has(id)) diff.push(`${id}: only in the database`);
    console.log(diff.length ? `catalog ${pack}: ${diff.length} difference(s)\n  ${diff.join("\n  ")}` : `catalog ${pack}: same (${mine.size} items, version ${await catalogVersion(db, pack)})`);
    bad += diff.length;
  }
  const fileTurns = withRotated(path.join(DATA, "conversations.jsonl")).length;
  const fileEvents = withRotated(path.join(DATA, "events.jsonl")).filter((e) => e.type && e.type !== "speech.partial").length;
  for (const [what, table, inFiles] of [["conversations", "turns", fileTurns], ["events", "events", fileEvents]]) {
    const n = await count(db, table);
    // Rows may be MORE than the file (the file rotates and can be cleared from the admin); fewer than the file means lines were not copied.
    console.log(`${what}: ${inFiles} in files, ${n} in the database${n < inFiles ? "  <- fewer: run db:import (it is safe at any time). A few seconds of difference is normal while the app is in use: the database copy is written a moment after the file." : ""}`);
    if (n < inFiles) bad++;
  }
  return bad;
}

const cmd = process.argv[2];
const db = new pg.Pool({ connectionString: URL, max: 2, connectionTimeoutMillis: 3000 });
try {
  if (cmd === "migrate") {
    const done = await migrate(db, MIGRATIONS, (l) => console.log(l));
    console.log(done.length ? `${done.length} migration(s) applied` : "already up to date");
  } else if (cmd === "status") {
    for (const m of await migrationStatus(db, MIGRATIONS)) console.log(`${m.applied ? "applied " : "PENDING "} ${m.name}`);
    for (const t of ["catalog_items", "catalog_history", "sessions", "turns", "events", "orders", "order_lines", "handoffs", "settings_versions", "audit_log"]) {
      try { console.log(`${t.padEnd(18)} ${await count(db, t)}`); } catch { console.log(`${t.padEnd(18)} (no table: run db:migrate)`); }
    }
  } else if (cmd === "import") {
    await migrate(db, MIGRATIONS, (l) => console.log(l));
    await importAll(db);
  } else if (cmd === "check") {
    process.exitCode = (await check(db)) ? 1 : 0;
  } else {
    console.log("usage: node scripts/db.mjs migrate | status | import | check");
    process.exitCode = 2;
  }
} catch (err) {
  console.error(`db ${cmd}: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
