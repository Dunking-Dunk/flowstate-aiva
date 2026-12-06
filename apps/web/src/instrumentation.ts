/**
 * Runs once when the server starts (Next.js calls register).
 * Everything that needs Node (the database driver, the disk) sits inside ONE check of the runtime, so the bundler for the edge runtime drops it whole. An early
 * `return` for the other cases is not enough: the imports after it are still followed, and the database driver cannot be built for the edge.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.DATABASE_URL?.trim()) {
      // With a database configured the tables are created or brought up to date here (plain SQL files, in order; safe to run from two copies at once).
      const { applyMigrations } = await import("@/modules/postgres/start");
      void applyMigrations();
    }
    if (process.env.NODE_ENV === "production" && process.env.AIVA_WARMUP !== "off") {
      const { warmUp } = await import("@/core/warmup");
      void warmUp(); // in the background: the server answers its health check while this runs
    }
  }
}
