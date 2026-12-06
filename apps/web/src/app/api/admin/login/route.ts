import { NextResponse } from "next/server";
import { SESSION_COOKIE, makeUserSession, signIn } from "@/core/accounts";
import { ADMIN_COOKIE, LoginLimiter, adminProtected, makeSessionCookie, overHttps, pinMatches } from "@/core/adminAuth";
import { clientId } from "@/core/rateLimit";

export const dynamic = "force-dynamic";

const holder = globalThis as typeof globalThis & { __aivaLoginLimiter?: LoginLimiter };
const limiter = (holder.__aivaLoginLimiter ??= new LoginLimiter());

const cookie = (req: Request) => ({ httpOnly: true, sameSite: "strict" as const, secure: overHttps(req), path: "/" });

/**
 * POST { pin } or { email, password } -> sets the admin session cookie. The PIN is the platform admin's own bootstrap; an email and password is a person
 * (the platform admin or a shop manager). Five wrong tries a minute lock that client out for a minute, whichever way they sign in.
 */
export async function POST(req: Request) {
  const client = clientId(req);
  if (limiter.blocked(client)) return NextResponse.json({ error: "too_many_tries" }, { status: 429, headers: { "Retry-After": "60" } });

  let body: { pin?: unknown; email?: unknown; password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  if (typeof body.email === "string" && typeof body.password === "string") {
    const user = await signIn(body.email.slice(0, 200), body.password.slice(0, 200));
    if (!user) {
      limiter.fail(client);
      return NextResponse.json({ error: "wrong_login" }, { status: 401 }); // the same answer for an unknown email and a wrong password
    }
    limiter.ok(client);
    const { value, maxAgeSec } = makeUserSession(user.id);
    const res = NextResponse.json({ ok: true, role: user.role, shopId: user.shopId });
    res.cookies.set(SESSION_COOKIE, value, { ...cookie(req), maxAge: maxAgeSec });
    return res;
  }

  if (!adminProtected()) return NextResponse.json({ error: "no_pin_set" }, { status: 400 });
  if (!pinMatches(body.pin)) {
    limiter.fail(client);
    return NextResponse.json({ error: "wrong_pin" }, { status: 401 });
  }
  limiter.ok(client);
  const { value, maxAgeSec } = makeSessionCookie();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, value, { ...cookie(req), maxAge: maxAgeSec });
  return res;
}
