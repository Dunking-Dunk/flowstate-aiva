import type { SessionStore } from "./ports";
import type { Session } from "./types";

/**
 * Real SessionStore (PLAN 5.7): in memory, one server instance. Stores and returns copies.
 * The 30 s reset deletes a session; `maxIdleMs` is only a backstop for kiosks that vanish.
 */
export class MemorySessionStore implements SessionStore {
  private sessions = new Map<string, { session: Session; savedAt: number }>();

  constructor(
    private maxIdleMs = 10 * 60 * 1000,
    private now: () => number = Date.now,
  ) {}

  async get(id: string): Promise<Session | null> {
    this.sweep();
    const entry = this.sessions.get(id);
    return entry ? structuredClone(entry.session) : null;
  }

  async set(session: Session): Promise<void> {
    this.sweep();
    this.sessions.set(session.id, { session: structuredClone(session), savedAt: this.now() });
  }

  async delete(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  get size(): number {
    return this.sessions.size;
  }

  private sweep(): void {
    const cutoff = this.now() - this.maxIdleMs;
    for (const [id, entry] of this.sessions) {
      if (entry.savedAt < cutoff) this.sessions.delete(id);
    }
  }
}
