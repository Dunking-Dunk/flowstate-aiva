import type { SeatPort } from "@/core/ports";
import { sharedMap } from "@/core/shared";

/** Seats without a database: kept in this process, so a restart forgets them. With DATABASE_URL set, Postgres keeps them (modules/postgres/seats.ts). */
interface Hold {
  sessionId: string;
  orderId?: string;
  /** null: sold. */
  until: number | null;
}

export class MemorySeats implements SeatPort {
  private readonly holds: Map<string, Hold>;
  private readonly prefix: string;

  constructor(shop: string, private readonly now: () => number = Date.now, holds: Map<string, Hold> = sharedMap<string, Hold>("seatHolds")) {
    this.holds = holds;
    this.prefix = `${shop}|`;
  }

  private mine(match: (h: Hold) => boolean): [string, Hold][] {
    return [...this.holds].filter(([k, h]) => k.startsWith(this.prefix) && match(h));
  }

  private live(key: string): Hold | undefined {
    const h = this.holds.get(key);
    if (h && h.until !== null && h.until <= this.now()) {
      this.holds.delete(key);
      return undefined;
    }
    return h;
  }

  async taken(show: string, sessionId: string): Promise<string[]> {
    const head = `${this.prefix}${show}|`;
    return [...this.holds.keys()].filter((k) => k.startsWith(head)).filter((k) => {
      const h = this.live(k);
      return h && (h.sessionId !== sessionId || h.orderId !== undefined);
    }).map((k) => k.slice(head.length));
  }

  async hold(sessionId: string, show: string, seats: string[], until: number): Promise<boolean> {
    const keys = seats.map((s) => `${this.prefix}${show}|${s}`);
    if (keys.some((k) => { const h = this.live(k); return h && (h.sessionId !== sessionId || h.orderId !== undefined); })) return false;
    await this.release(sessionId);
    for (const k of keys) this.holds.set(k, { sessionId, until });
    return true;
  }

  async book(sessionId: string, orderId: string, until: number): Promise<void> {
    for (const [, h] of this.mine((x) => x.sessionId === sessionId && x.orderId === undefined && x.until !== null)) {
      h.orderId = orderId;
      h.until = until;
    }
  }

  async sell(orderId: string): Promise<void> {
    for (const [, h] of this.mine((x) => x.orderId === orderId)) h.until = null;
  }

  async unbook(orderId: string): Promise<void> {
    for (const [, h] of this.mine((x) => x.orderId === orderId && x.until !== null)) delete h.orderId;
  }

  async release(sessionId: string): Promise<void> {
    for (const [k] of this.mine((x) => x.sessionId === sessionId && x.orderId === undefined && x.until !== null)) this.holds.delete(k);
  }
}
