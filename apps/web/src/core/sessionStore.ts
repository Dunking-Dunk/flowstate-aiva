import type { SessionStore } from "./ports";
import type { Session } from "./types";

/**
 * Real SessionStore (PLAN 5.7): in memory, one server instance. Stores and returns copies.
 * The 30 s reset deletes a session; `maxIdleMs` is only a backstop for kiosks that vanish.
 * hold() lengthens it for a shopper who is waiting for staff, until the next save.
 */
export class MemorySessionStore implements SessionStore {
  private sessions = new Map<string, { session: Session; savedAt: number; keepMs: number }>();

  constructor(
    private maxIdleMs = 10 * 60 * 1000,
    private now: () => number = Date.now,
    /** Most sessions kept at once; the oldest go first, so a flood cannot use up the memory. */
    private maxSessions = 2000,
  ) {}

  async get(id: string): Promise<Session | null> {
    this.sweep();
    const entry = this.sessions.get(id);
    return entry ? structuredClone(entry.session) : null;
  }

  async set(session: Session): Promise<void> {
    this.sweep();
    this.sessions.delete(session.id); // re-insert, so the Map stays in order of last save
    this.sessions.set(session.id, { session: structuredClone(session), savedAt: this.now(), keepMs: this.maxIdleMs });
    while (this.sessions.size > this.maxSessions) this.sessions.delete(this.sessions.keys().next().value!);
  }

  hold(id: string, keepMs: number): void {
    const entry = this.sessions.get(id);
    if (entry) entry.keepMs = keepMs;
  }

  async delete(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  get size(): number {
    return this.sessions.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, entry] of this.sessions) {
      if (now - entry.savedAt > entry.keepMs) this.sessions.delete(id);
    }
  }
}
