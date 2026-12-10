import { NextResponse } from "next/server";
import { z } from "zod";
import { LangSchema } from "@/core/config";
import { agentAuthorized } from "@/core/agentLink";
import { runTurn } from "@/core/platform";
import { RateLimiter, clientId } from "@/core/rateLimit";
import { ShopMismatch, ShopUnavailable, identify, identityFor } from "@/core/shops";

export const dynamic = "force-dynamic";

// A limit per client, to stop a script from running up the model bill or filling the disk.
// One kiosk sends a live partial about every 600 ms while someone talks, so the default is generous.
const holder = globalThis as typeof globalThis & { __aivaTurnLimiter?: RateLimiter };
const limiter = (holder.__aivaTurnLimiter ??= new RateLimiter(Number(process.env.TURN_RATE_PER_MIN) || 600));

const TurnInputSchema = z.object({
  sessionId: z.string().min(1).max(100),
  lang: LangSchema,
  source: z.enum(["voice", "typed", "tap"]),
  pack: z.string().max(60).optional(),
  // The kiosk shows nothing on an error, so a long message is shortened, not refused.
  text: z.string().max(5000).transform((s) => s.slice(0, 500)).optional(),
  sttConfidence: z.number().optional(),
  tap: z.object({ kind: z.enum(["option", "chip", "button"]), value: z.string().max(100) }).optional(),
  partial: z.boolean().optional(),
  noLlm: z.boolean().optional(),
  ui: z
    .discriminatedUnion("action", [
      z.object({
        action: z.literal("list"),
        kind: z.enum(["main", "stations", "extras"]).optional(),
        filters: z
          .object({
            size: z.number().optional(),
            maxPrice: z.number().optional(),
            brand: z.string().max(40).optional(),
            panel: z.string().max(20).optional(),
            line: z.string().max(20).optional(),
            text: z.string().max(40).optional(),
            category: z.string().max(40).optional(),
            ids: z.array(z.string().max(60)).min(1).max(30).optional(),
          })
          .optional(),
      }),
      z.object({ action: z.literal("compare"), ids: z.array(z.string().max(60)).min(2).max(4) }),
      z.object({ action: z.literal("focus"), id: z.string().max(60) }),
      z.object({ action: z.literal("back") }),
      z.object({ action: z.literal("add"), id: z.string().max(60), qty: z.number().int().min(1).max(20).optional() }),
      z.object({ action: z.literal("remove"), id: z.string().max(60) }),
      z.object({ action: z.literal("quantity"), id: z.string().max(60), qty: z.number().int().min(0).max(20) }),
      z.object({ action: z.literal("checkout") }),
      z.object({ action: z.literal("extra"), id: z.string().max(60) }),
      z.object({ action: z.literal("set"), slots: z.record(z.string().max(40), z.union([z.string().max(60), z.number()])) }),
    ])
    .optional(),
  system: z.enum(["idle_8s", "idle_30s", "greet", "payment_check"]).optional(),
});

// Only the voice agent (it proves itself with the LiveKit secret) may say which shop a turn is for; a browser's shop is its paired kiosk's, from its cookie.
const AgentShopSchema = z.object({ shopId: z.string().max(60).optional(), kioskId: z.string().max(60).optional(), preview: z.boolean().optional() });

/** POST /api/turn  body: TurnInput  ->  TurnResult. Platform wiring (Part 3). */
export async function POST(req: Request) {
  const client = clientId(req);
  if (!limiter.allow(client)) {
    return NextResponse.json({ error: "slow_down" }, { status: 429, headers: { "Retry-After": String(limiter.retryAfterSec(client)) } });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input = TurnInputSchema.safeParse(body);
  if (!input.success) {
    const fields = input.error.issues.map((i) => i.path.join("."));
    return NextResponse.json({ error: "invalid_input", fields }, { status: 400 });
  }

  const named = agentAuthorized(req) ? (AgentShopSchema.safeParse(body).data ?? {}) : null;
  const who = named ? await identityFor(named.shopId, named.kioskId) : await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  if (named?.preview) who.identity.preview = true;

  try {
    return NextResponse.json(await runTurn(input.data, who.identity));
  } catch (err) {
    if (err instanceof ShopMismatch) return NextResponse.json({ error: "wrong_shop" }, { status: 403 });
    if (err instanceof ShopUnavailable) return NextResponse.json({ error: err.reason }, { status: err.reason === "shop_unavailable" ? 503 : err.reason === "shop_suspended" ? 403 : 401 });
    // The message may name server paths, so it is logged and not sent to the screen.
    console.error("Turn failed:", err);
    return NextResponse.json({ error: "turn_failed" }, { status: 500 });
  }
}
