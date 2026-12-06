/** Runs once when the server starts (Next.js calls register). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL?.trim()) {
    // With a database configured the tables are created or brought up to date here (plain SQL files, in order; safe to run from two copies at once).
    const { applyMigrations } = await import("@/modules/postgres/start");
    void applyMigrations();
  }
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production" || process.env.AIVA_WARMUP === "off") return;
  const { warmUp } = await import("@/core/warmup");
  void warmUp(); // in the background: the server answers its health check while this runs
}
