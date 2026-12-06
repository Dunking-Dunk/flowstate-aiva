import { migrate } from "./data.mjs";
import { MIGRATIONS_DIR, getPool } from "./pool";

const WAITS_MS = [0, 3_000, 6_000, 12_000, 24_000];

/**
 * Brings the database's tables up to date. It tries again a few times: at start-up the database container may still be starting, and the app itself is busy
 * for several seconds warming up (a connection attempt made then can time out). A failure in the end is logged and the app goes on with its files:
 * the database is a second copy, not a requirement.
 */
export async function applyMigrations(waits: number[] = WAITS_MS): Promise<boolean> {
  const pool = getPool();
  if (!pool) return false;
  let last = "";
  for (const wait of waits) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const applied = await migrate(pool, MIGRATIONS_DIR);
      if (applied.length) console.log(`Postgres: applied ${applied.join(", ")}`);
      return true;
    } catch (err) {
      last = (err as Error).message;
    }
  }
  console.error(`Postgres: could not apply the migrations (${last}). The app keeps using its files.`);
  return false;
}
