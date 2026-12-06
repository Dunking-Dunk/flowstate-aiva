import path from "node:path";
import { Pool } from "pg";

/**
 * The one connection pool to Postgres, shared by every copy of this module in the process (Next.js bundles each route on its own, so it sits on globalThis).
 * The database is OPTIONAL: with no DATABASE_URL nothing here connects and the app keeps using its files, as before.
 * A customer's turn never waits on the database for long: every call has a short limit, and after a failure the database is treated as down for a while
 * (a circuit breaker), so a database outage costs the turn nothing but the copy.
 */
const holder = globalThis as typeof globalThis & { __aivaPg?: Pool; __aivaPgDownUntil?: number; __aivaPgLogged?: Map<string, number> };

export const dbUrl = (): string => process.env.DATABASE_URL?.trim() ?? "";
export const dbEnabled = (): boolean => dbUrl() !== "";

/** Where the .sql files are. Docker copies them next to the app (see the Dockerfile); in development they sit at the repo root. */
export const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), "../../db/migrations");

const DOWN_FOR_MS = 15_000;
const QUERY_LIMIT_MS = 4_000;

export function getPool(): Pool | null {
  if (!dbEnabled()) return null;
  if (!holder.__aivaPg) {
    const pool = new Pool({ connectionString: dbUrl(), max: 6, connectionTimeoutMillis: 2_000, idleTimeoutMillis: 30_000, statement_timeout: QUERY_LIMIT_MS });
    // An idle connection that the server closed is reported here; the pool replaces it. It must not crash the process.
    pool.on("error", (err) => note("pool", err));
    holder.__aivaPg = pool;
  }
  return holder.__aivaPg;
}

/** True for a while after a database call failed: callers skip the database instead of waiting for it again. */
export const dbDown = (): boolean => (holder.__aivaPgDownUntil ?? 0) > Date.now();

function note(what: string, err: unknown): void {
  holder.__aivaPgDownUntil = Date.now() + DOWN_FOR_MS;
  const logged = (holder.__aivaPgLogged ??= new Map());
  if (Date.now() - (logged.get(what) ?? 0) < 30_000) return; // one line per kind every 30 s, so an outage does not flood the log
  logged.set(what, Date.now());
  console.error(`Postgres (${what}): ${(err as Error).message}`);
}

/** Runs a database write and waits for it, but never throws: a failure is logged once in a while and the circuit opens. For code that must keep an order. */
export async function guarded(work: () => Promise<unknown>, what: string): Promise<void> {
  if (!dbEnabled() || dbDown()) return;
  try {
    await work();
  } catch (err) {
    note(what, err);
  }
}

/** Runs a database write in the background: its failure is logged and never reaches the customer. */
export function inBackground(work: () => Promise<unknown>, what: string): void {
  void guarded(work, what);
}

/** A read the turn waits for, with a short limit; null when the database is down, slow or fails. */
export async function readOrNull<T>(work: () => Promise<T>, what: string, limitMs = 1_500): Promise<T | null> {
  if (!dbEnabled() || dbDown()) return null;
  try {
    return await Promise.race([work(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`slower than ${limitMs} ms`)), limitMs).unref())]);
  } catch (err) {
    note(what, err);
    return null;
  }
}

/** For the health check: can we reach the database, and how long did it take. */
export async function pingDb(): Promise<{ ok: boolean; ms: number; error?: string }> {
  const pool = getPool();
  if (!pool) return { ok: false, ms: 0, error: "DATABASE_URL is not set" };
  const t = Date.now();
  try {
    await pool.query("select 1");
    return { ok: true, ms: Date.now() - t };
  } catch (err) {
    return { ok: false, ms: Date.now() - t, error: (err as Error).message };
  }
}
