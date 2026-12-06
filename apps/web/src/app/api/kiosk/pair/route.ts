import { NextResponse } from "next/server";
import { z } from "zod";
import { RateLimiter, clientId } from "@/core/rateLimit";
import { kioskCookie, pairDevice } from "@/core/shops";

export const dynamic = "force-dynamic";

// A code has eight digits and lives ten minutes; this keeps a script from trying them.
const holder = globalThis as typeof globalThis & { __aivaPairLimiter?: RateLimiter };
const limiter = () => (holder.__aivaPairLimiter ??= new RateLimiter(Number(process.env.PAIR_RATE_PER_MIN) || 10));

/**
 * POST { code } -> pairs this device to the kiosk the code was made for, and sets its cookie. Wrong, used and expired codes all answer the same, so a guess learns nothing.
 * The device token is never in the response body: only the cookie (HttpOnly) carries it.
 */
export async function POST(req: Request) {
  const client = clientId(req);
  if (!limiter().allow(client)) return NextResponse.json({ error: "slow_down" }, { status: 429, headers: { "Retry-After": String(limiter().retryAfterSec(client)) } });
  const body = z.object({ code: z.string().max(20) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const paired = await pairDevice(body.data.code);
  if (!paired) return NextResponse.json({ error: "invalid_code" }, { status: 400 });
  const res = NextResponse.json({ ok: true, kioskId: paired.kioskId, shopId: paired.shopId });
  res.headers.set("Set-Cookie", kioskCookie(paired.token, req));
  return res;
}
