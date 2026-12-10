import type { SeatPort } from "@/core/ports";
import { bookSeats, holdSeats, releaseSeats, sellSeats, takenSeats, unbookSeats } from "./data.mjs";
import { getPool, guarded, readOrNull } from "./pool";

/**
 * Seats in Postgres, shared by every counter of a shop. A hold that cannot be checked (the database is down) is refused: better to sell nothing than one seat
 * twice.
 */
export class PostgresSeats implements SeatPort {
  constructor(private readonly shop: string) {}

  async taken(show: string, sessionId: string): Promise<string[]> {
    const pool = getPool();
    return (pool && (await readOrNull(() => takenSeats(pool, this.shop, show, sessionId), "read seats"))) || [];
  }

  async hold(sessionId: string, show: string, seats: string[], until: number): Promise<boolean> {
    const pool = getPool();
    if (!pool) return false;
    return (await readOrNull(() => holdSeats(pool, this.shop, sessionId, show, seats, until), "hold seats")) === true;
  }

  async book(sessionId: string, orderId: string, until: number): Promise<void> {
    const pool = getPool();
    if (pool) await guarded(() => bookSeats(pool, this.shop, sessionId, orderId, until), "book seats");
  }

  async sell(orderId: string): Promise<void> {
    const pool = getPool();
    if (pool) await guarded(() => sellSeats(pool, orderId, this.shop), "sell seats");
  }

  async unbook(orderId: string): Promise<void> {
    const pool = getPool();
    if (pool) await guarded(() => unbookSeats(pool, this.shop, orderId), "unbook seats");
  }

  async release(sessionId: string): Promise<void> {
    const pool = getPool();
    if (pool) await guarded(() => releaseSeats(pool, this.shop, sessionId), "release seats");
  }
}
