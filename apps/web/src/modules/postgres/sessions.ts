import type { SessionStore } from "@/core/ports";
import { MemorySessionStore } from "@/core/sessionStore";
import type { Session } from "@/core/types";
import { deleteSession, extendSession, loadSession, saveSession } from "./data.mjs";
import { getPool, guarded, readOrNull } from "./pool";

/**
 * Sessions that survive a restart. The hot copy stays in memory exactly as before; every save is written to Postgres BEHIND the turn (the customer never
 * waits for it), and the database is read only for a session the memory does not know (after a restart, or another copy of the app took the turn).
 * Writes for one session run in order, so a late save can never bring back a session that was just deleted.
 */
export class PostgresSessionStore implements SessionStore {
  private memory: MemorySessionStore;
  private chain = new Map<string, Promise<unknown>>();

  constructor(private maxIdleMs = 10 * 60 * 1000) {
    this.memory = new MemorySessionStore(maxIdleMs);
  }

  /** Queues one write for a session behind the earlier ones. `work` never throws (see guarded). */
  private later(id: string, work: () => Promise<void>): void {
    const next = (this.chain.get(id) ?? Promise.resolve()).then(work);
    this.chain.set(id, next);
    void next.then(() => {
      if (this.chain.get(id) === next) this.chain.delete(id);
    });
  }

  async get(id: string): Promise<Session | null> {
    const hot = await this.memory.get(id);
    if (hot) return hot;
    const pool = getPool();
    if (!pool) return null;
    const stored = await readOrNull(() => loadSession<Session>(pool, id), "read session");
    if (stored) await this.memory.set(stored);
    return stored;
  }

  async set(session: Session): Promise<void> {
    await this.memory.set(session);
    const pool = getPool();
    if (pool) {
      const snapshot = structuredClone(session); // the engine keeps changing its object; what is written is what was saved now
      this.later(session.id, () => guarded(() => saveSession(pool, snapshot, this.maxIdleMs), "save session"));
    }
  }

  hold(id: string, keepMs: number): void {
    this.memory.hold(id, keepMs);
    const pool = getPool();
    if (pool) this.later(id, () => guarded(() => extendSession(pool, id, keepMs), "hold session"));
  }

  async delete(id: string): Promise<void> {
    await this.memory.delete(id);
    const pool = getPool();
    if (pool) this.later(id, () => guarded(() => deleteSession(pool, id), "delete session"));
  }

  get size(): number {
    return this.memory.size;
  }
}
