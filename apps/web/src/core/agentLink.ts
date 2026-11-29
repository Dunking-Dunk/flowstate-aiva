import crypto from "node:crypto";

/**
 * The link between this app and the live voice agent (services/agent). Server-side only.
 *
 * - The agent proves itself with the LiveKit secret both already have (`Authorization: Bearer <secret>`).
 *   Browsers never see it, and these endpoints are not for browsers.
 * - The agent sends a heartbeat every few seconds; "the agent is running" means one arrived recently. That is
 *   how /api/health, the admin and the kiosk know whether a room is worth trying.
 */
const HEARTBEAT_MAX_AGE_MS = 45_000;

type Env = Record<string, string | undefined>;

const secretOf = (env: Env): string => env.LIVEKIT_API_SECRET?.trim() ?? "";

export function agentAuthorized(req: Request, env: Env = process.env): boolean {
  const secret = secretOf(env);
  const given = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  if (!secret || !given) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

export interface AgentBeat {
  at: number;
  /** Rooms the worker is serving right now (a count, nothing about who). */
  rooms: number;
  version: string;
}

const holder = globalThis as typeof globalThis & { __aivaAgentBeat?: AgentBeat };

export function recordHeartbeat(body: unknown, now: number = Date.now()): AgentBeat {
  const b = (body ?? {}) as { rooms?: unknown; version?: unknown };
  const beat: AgentBeat = {
    at: now,
    rooms: typeof b.rooms === "number" && b.rooms >= 0 && b.rooms < 100000 ? Math.floor(b.rooms) : 0,
    version: typeof b.version === "string" ? b.version.slice(0, 40) : "",
  };
  holder.__aivaAgentBeat = beat;
  return beat;
}

/** The agent reports that the language model answered 429 (out of quota or too fast). Shown in the admin; forgotten after half an hour. */
const LIMIT_MAX_AGE_MS = 30 * 60_000;
const limitHolder = globalThis as typeof globalThis & { __aivaLlmLimitedAt?: number };
export const recordLlmLimit = (now: number = Date.now()): void => {
  limitHolder.__aivaLlmLimitedAt = now;
};
export const llmLimitedAt = (now: number = Date.now()): number | undefined => {
  const at = limitHolder.__aivaLlmLimitedAt;
  return at !== undefined && now - at < LIMIT_MAX_AGE_MS ? at : undefined;
};

export const lastHeartbeat = (): AgentBeat | undefined => holder.__aivaAgentBeat;

/** True when the worker has reported in recently. */
export function agentAlive(now: number = Date.now()): boolean {
  const beat = holder.__aivaAgentBeat;
  return beat !== undefined && now - beat.at <= HEARTBEAT_MAX_AGE_MS;
}

/** Test helper. */
export const forgetAgent = (): void => {
  delete holder.__aivaAgentBeat;
};
