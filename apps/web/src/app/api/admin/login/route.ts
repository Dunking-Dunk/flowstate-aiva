import { NextResponse } from "next/server";
import { ADMIN_COOKIE, LoginLimiter, adminProtected, makeSessionCookie, overHttps, pinMatches } from "@/core/adminAuth";
import { clientId } from "@/core/rateLimit";

export const dynamic = "force-dynamic";

const holder = globalThis as typeof globalThis & { __aivaLoginLimiter?: LoginLimiter };
const limiter = (holder.__aivaLoginLimiter ??= new LoginLimiter());

/** POST { pin } -> sets the admin session cookie. Five wrong PINs a minute lock that client out for a minute. */
export async function POST(req: Request) {
  if (!adminProtected()) return NextResponse.json({ error: "no_pin_set" }, { status: 400 });
  const client = clientId(req);
  if (limiter.blocked(client)) return NextResponse.json({ error: "too_many_tries" }, { status: 429, headers: { "Retry-After": "60" } });

  let pin: unknown;
  try {
    pin = ((await req.json()) as { pin?: unknown }).pin;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!pinMatches(pin)) {
    limiter.fail(client);
    return NextResponse.json({ error: "wrong_pin" }, { status: 401 });
  }
  limiter.ok(client);
  const { value, maxAgeSec } = makeSessionCookie();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, value, { httpOnly: true, sameSite: "strict", secure: overHttps(req), path: "/", maxAge: maxAgeSec });
  return res;
}
