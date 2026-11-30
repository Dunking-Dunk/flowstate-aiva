import crypto from "node:crypto";

/**
 * Admin protection (PLAN 4.7, 6.7). Server-side only.
 *
 * With `ADMIN_PIN` set, the dashboard and every admin API need a login: the PIN is checked once and
 * a signed cookie (12 hours) carries the session. With it unset the admin is open and says so on
 * screen (local demo mode): anyone who can reach the page can change settings, so a public link
 * must set it. The PIN is never logged or put in the cookie, and is sent to a browser only when the
 * server is told to publish it (SHOW_ADMIN_PIN, for a demo a reviewer must be able to open).
 */
export const ADMIN_COOKIE = "aiva_admin";
const SESSION_MS = 12 * 60 * 60 * 1000;

type Env = Record<string, string | undefined>;

/** Whether the browser reached us over HTTPS, directly or through a proxy that says so. The admin cookie is then sent over HTTPS only. */
export const overHttps = (req: Request): boolean =>
  (req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? new URL(req.url).protocol.replace(":", "")) === "https";

export const adminPin = (env: Env = process.env): string => env.ADMIN_PIN?.trim() ?? "";
export const adminProtected = (env: Env = process.env): boolean => adminPin(env) !== "";
/** The PIN to print on the kiosk's setup note: only with SHOW_ADMIN_PIN on, otherwise "". Anyone who opens the kiosk then has the admin. */
export const shownPin = (env: Env = process.env): string => (/^(1|true|yes|on)$/i.test(env.SHOW_ADMIN_PIN?.trim() ?? "") ? adminPin(env) : "");

// Signed with a key made from the PIN, so changing the PIN signs everyone out.
const key = (env: Env) => crypto.createHash("sha256").update(`aiva-admin-session|${adminPin(env)}`).digest();
const sign = (payload: string, env: Env) => crypto.createHmac("sha256", key(env)).update(payload).digest("hex");

const same = (a: string, b: string): boolean => {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
};

export const pinMatches = (given: unknown, env: Env = process.env): boolean =>
  adminProtected(env) && typeof given === "string" && same(given, adminPin(env));

export function makeSessionCookie(env: Env = process.env, now: number = Date.now()): { value: string; maxAgeSec: number } {
  const expires = String(now + SESSION_MS);
  return { value: `${expires}.${sign(expires, env)}`, maxAgeSec: SESSION_MS / 1000 };
}

export function sessionValid(cookie: string | undefined, env: Env = process.env, now: number = Date.now()): boolean {
  if (!adminProtected(env) || !cookie) return false;
  const [expires, mac] = cookie.split(".");
  if (!expires || !mac || !/^\d+$/.test(expires) || Number(expires) < now) return false;
  return same(mac, sign(expires, env));
}

/** Whether this request may use the admin: always when no PIN is set, else only with a valid session. */
export function adminAllowed(cookie: string | undefined, env: Env = process.env, now: number = Date.now()): boolean {
  return !adminProtected(env) || sessionValid(cookie, env, now);
}

export function cookieFromHeader(header: string | null | undefined, name: string = ADMIN_COOKIE): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

/** A guess limit per client: five wrong PINs in a minute lock that client for a minute. */
export class LoginLimiter {
  private fails = new Map<string, { count: number; since: number }>();
  constructor(
    private max = 5,
    private windowMs = 60_000,
    private now: () => number = Date.now,
  ) {}

  blocked(client: string): boolean {
    const f = this.fails.get(client);
    if (!f) return false;
    if (this.now() - f.since > this.windowMs) {
      this.fails.delete(client);
      return false;
    }
    return f.count >= this.max;
  }

  fail(client: string): void {
    const f = this.fails.get(client);
    if (!f || this.now() - f.since > this.windowMs) this.fails.set(client, { count: 1, since: this.now() });
    else f.count++;
    if (this.fails.size > 1000) this.fails.delete(this.fails.keys().next().value!);
  }

  ok(client: string): void {
    this.fails.delete(client);
  }
}
