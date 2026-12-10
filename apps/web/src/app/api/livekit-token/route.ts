import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";
import { NextResponse } from "next/server";
import { z } from "zod";
import { LangSchema } from "@/core/config";
import { resolveModes, hasAll } from "@/core/modes";
import { checkConfig, getPlatform } from "@/core/platform";
import { RateLimiter, clientId } from "@/core/rateLimit";
import { liveRuntime } from "@/core/runtime";
import { configFor, identify, shopKey } from "@/core/shops";

export const dynamic = "force-dynamic";

/** The name the agent worker registers under (services/agent). Explicit dispatch uses it. */
// The name the token asks LiveKit to dispatch. Two workers registered under one name in the same LiveKit project share the customers, so give each deployment
// its own name (LIVEKIT_AGENT_NAME) when more than one agent may be running (a laptop and a server, an old copy).
const AGENT_NAME = process.env.LIVEKIT_AGENT_NAME?.trim() || "aiva";
const TOKEN_TTL = "15m";

// A script minting rooms would cost agent minutes, so this is tighter than /api/turn. One kiosk needs one per customer.
const holder = globalThis as typeof globalThis & { __aivaTokenLimiter?: RateLimiter };
const limiter = (holder.__aivaTokenLimiter ??= new RateLimiter(Number(process.env.TOKEN_RATE_PER_MIN) || 20));

const BodySchema = z.object({
  // The kiosk's own session id; it becomes the room name, so it must be plain.
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  // "auto": the agent hears in any language and detects which (Tier 1 with a Sarvam key); otherwise one of the five.
  lang: z.union([LangSchema, z.literal("auto")]),
});

/**
 * POST { sessionId, lang } -> { url, token, room }. Signs a short-lived token to join ONE room, `aiva-<session>-<language>`,
 * and asks LiveKit to send the voice agent into it when it is created. The browser never gets a key.
 * Answers 503 with a reason when live voice is not available, and the kiosk then keeps using browser speech.
 */
export async function POST(req: Request) {
  const client = clientId(req);
  if (!limiter.allow(client)) {
    return NextResponse.json({ error: "slow_down" }, { status: 429, headers: { "Retry-After": "60" } });
  }

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { sessionId, lang } = body.data;

  const who = await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  const { identity } = who;

  let config;
  try {
    config = configFor(identity, () => checkConfig());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }

  // One place decides whether live voice can run: keys, the setting, and a worker that has reported in.
  const modes = resolveModes(process.env, config, liveRuntime());
  if (lang === "auto" && !hasAll(process.env, "sarvam")) {
    return NextResponse.json({ error: "auto_language_unavailable" }, { status: 400 }); // detection needs Sarvam's recogniser
  }
  const agent = modes.capabilities.agent;
  if (agent.status !== "ok") {
    const reason = { key_not_set: "key_not_set", disabled: "disabled", unavailable: "agent_not_running", ok: "ok" }[agent.status];
    return NextResponse.json({ error: reason }, { status: 503 });
  }

  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env as Record<string, string>;
  // One room per customer and language: changing language starts a fresh room, so the agent is dispatched again with the new language.
  const room = `aiva-${sessionId}-${lang}`;
  // A customer already in a session keeps the pack they started with; a new one gets the active pack. A session of another shop is not ours to join.
  const known = await getPlatform().sessions.get(sessionId);
  if (known && known.state !== "END" && shopKey(known) !== shopKey(identity)) return NextResponse.json({ error: "wrong_shop" }, { status: 403 });
  const pack = known && shopKey(known) === shopKey(identity) ? known.pack : config.activePack;

  const token = new AccessToken(LIVEKIT_API_KEY.trim(), LIVEKIT_API_SECRET.trim(), { identity: `kiosk-${sessionId}`, name: "Kiosk", ttl: TOKEN_TTL });
  token.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true });
  token.roomConfig = new RoomConfiguration({
    // Closes the room soon after the customer leaves, which ends the agent's job and its billing.
    emptyTimeout: 30,
    departureTimeout: 20,
    // mode: "gemini" lets Gemini answer what the rules do not understand (under guardrails); "brain" is the brain alone.
    agents: [new RoomAgentDispatch({ agentName: AGENT_NAME, metadata: JSON.stringify({ sessionId, lang, pack, ...(identity.shopId ? { shop: identity.shopId, kiosk: identity.kioskId } : {}), ...(identity.preview ? { preview: true } : {}), mode: modes.capabilities.chat.status === "ok" ? "gemini" : "brain", avatar: modes.avatarVideo, hearing: config.speech.hearing, voice: config.speech.voice, here: config.kioskStation }) })],
  });

  return NextResponse.json({ url: LIVEKIT_URL.trim(), token: await token.toJwt(), room });
}
