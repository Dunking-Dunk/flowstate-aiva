/** Runs once when the server starts (Next.js calls register). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production" || process.env.AIVA_WARMUP === "off") return;
  const { warmUp } = await import("@/core/warmup");
  void warmUp(); // in the background: the server answers its health check while this runs
}
