/**
 * A request limit per client (PLAN 5.4: rate limit on the live link). Server-side only, in memory.
 * One kiosk is one client and sends a live partial about every 600 ms while someone talks, so the
 * default is generous (600 a minute); it exists to stop a script, not a shopper.
 */
export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();

  constructor(
    private max = 600,
    private windowMs = 60_000,
    private now: () => number = Date.now,
  ) {}

  /** Counts this request; false means the client is over the limit for now. */
  allow(client: string): boolean {
    const t = this.now();
    const h = this.hits.get(client);
    if (!h || t - h.start >= this.windowMs) {
      this.hits.set(client, { start: t, count: 1 });
      if (this.hits.size > 5000) this.hits.delete(this.hits.keys().next().value!);
      return true;
    }
    h.count++;
    return h.count <= this.max;
  }

  retryAfterSec(client: string): number {
    const h = this.hits.get(client);
    return h ? Math.max(1, Math.ceil((h.start + this.windowMs - this.now()) / 1000)) : 1;
  }
}

/** The caller's address as far as the server can tell. Behind a proxy the first forwarded address is used. */
export function clientId(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || req.headers.get("x-real-ip") || "local";
}
