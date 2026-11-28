import { appendRecord, attachJsonlLogger } from "@/modules/analytics/logger";
import { createRegistry } from "./builtins";
import { loadConfig, type AppConfig } from "./config";
import { bus } from "./events";
import { MemorySessionStore } from "./sessionStore";
import type { FlowState, TurnInput, TurnResult } from "./types";

/**
 * Composition root (server only): one session store and one set of log subscribers per
 * process. Kept on globalThis because Next.js can load a module more than once.
 */
interface Platform {
  sessions: MemorySessionStore;
  lastState: Map<string, FlowState>;
}

const holder = globalThis as typeof globalThis & { __aivaPlatform?: Platform };

export function getPlatform(): Platform {
  if (!holder.__aivaPlatform) {
    holder.__aivaPlatform = { sessions: new MemorySessionStore(), lastState: new Map() };
    attachJsonlLogger(bus);
  }
  return holder.__aivaPlatform;
}

/** Loads and checks the whole configuration; throws ConfigError when it is wrong. */
export function checkConfig(): AppConfig {
  const config = loadConfig();
  createRegistry().resolve(config);
  return config;
}

/** Publishes a turn's events and records any new flow state for the funnel. */
export function recordTurn(input: TurnInput, result: TurnResult, config: AppConfig): void {
  const { lastState } = getPlatform();
  const logging = config.modules["analytics.jsonl"]?.enabled !== false;
  const ctx = { sessionId: result.sessionId, pack: config.activePack, lang: input.lang };
  const closed = result.events.some((e) => e.type === "session.closed");

  if (logging && !input.partial && lastState.get(ctx.sessionId) !== result.view.state) {
    lastState.set(ctx.sessionId, result.view.state);
    appendRecord({ type: "turn.state", ...ctx, ts: Date.now(), state: result.view.state });
    // Abandoned sessions never close; drop the oldest so the map cannot grow forever.
    if (lastState.size > 1000) lastState.delete(lastState.keys().next().value!);
  }
  for (const event of result.events) {
    if (logging) bus.emit(event, ctx);
  }
  if (closed) lastState.delete(ctx.sessionId);
}
