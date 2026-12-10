import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ADMIN_COOKIE, adminAllowed, adminProtected, cookieFromHeader } from "./adminAuth";
import { ConfigError } from "./config";
import { DATA_DIR } from "./paths";
import { sharedMap } from "./shared";
import { countUsers, createUser, getUser, getShop, userForLogin, touchLogin, setUserPassword, type UserRow } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";

/**
 * People who sign in to the admin (docs/PLATFORM-PLAN.md, workstream D). Server-side only.
 *
 * Email and password, kept as a scrypt hash with its own salt (Node's built-in, no new dependency). A session is a signed cookie that carries only WHO (the user id
 * and an expiry): the role and the shop are read from the database on every request, so removing or switching off a person, or suspending a shop, takes effect at
 * once and a cookie can never claim more than the row says. The admin PIN stays as the platform's own bootstrap, so a fresh install needs no accounts.
 */
export const SESSION_COOKIE = "aiva_session";
const SESSION_MS = 12 * 60 * 60 * 1000;
export const MIN_PASSWORD = 10;

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
// N=2^15 is the usual interactive cost: about 100 ms, 32 MB. The cost is stored with the hash, so it can be raised later.
const COST = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new ConfigError(`A password needs at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new ConfigError("That password is too long.");
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 32, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(password, Buffer.from(salt, "base64"), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 128 * 1024 * 1024 });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// A hash to compare against when the email is unknown, so "no such person" and "wrong password" take the same time.
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= hashPassword("not-a-real-password"));

// --- the signing secret ---------------------------------------------------------------------------------------------------------------------------

let secret: Buffer | undefined;
/** SESSION_SECRET when set; else a random one made once and kept in data/ (so sessions survive a restart and every process of this install agrees). */
function sessionSecret(): Buffer {
  if (secret) return secret;
  const env = process.env.SESSION_SECRET?.trim();
  if (env) return (secret = crypto.createHash("sha256").update(env).digest());
  const file = path.join(DATA_DIR, "session.secret");
  try {
    secret = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
    if (secret.length === 32) return secret;
  } catch {
    // not made yet
  }
  secret = crypto.randomBytes(32);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, secret.toString("hex"), { mode: 0o600, flag: "wx" });
  } catch {
    // another process made it first: use theirs
    try {
      const theirs = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
      if (theirs.length === 32) secret = theirs;
    } catch {
      // read-only disk: this process's own secret, so sessions end when it restarts
    }
  }
  return secret;
}
/** For tests: forget the secret read so far. */
export function resetSessionSecret(): void {
  secret = undefined;
}

const sign = (payload: string) => crypto.createHmac("sha256", sessionSecret()).update(`aiva-user-session|${payload}`).digest("hex");

export function makeUserSession(userId: string, now: number = Date.now()): { value: string; maxAgeSec: number } {
  const payload = `${userId}.${now + SESSION_MS}`;
  return { value: `${payload}.${sign(payload)}`, maxAgeSec: SESSION_MS / 1000 };
}

/** The user id a session cookie proves, or null (bad signature, expired, malformed). */
export function userOfSession(cookie: string | undefined, now: number = Date.now()): string | null {
  if (!cookie) return null;
  const parts = cookie.split(".");
  if (parts.length !== 3) return null;
  const [id, expires, mac] = parts;
  if (!/^\d+$/.test(expires) || Number(expires) < now) return null;
  const want = sign(`${id}.${expires}`);
  const a = Buffer.from(mac), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}

// --- who is asking --------------------------------------------------------------------------------------------------------------------------------

export type Role = "platform_admin" | "shop_manager" | "staff";
export interface Actor {
  role: Role;
  /** The one shop a manager or a staff member belongs to; null for the platform admin. */
  shopId: string | null;
  userId: string | null;
  email: string | null;
  /** pin: the admin PIN. user: a signed-in person. open: no PIN and no people yet (a local install). */
  via: "pin" | "user" | "open";
}

/** For the change log: who did it. */
export function actorLabel(actor: Actor): string {
  if (actor.via === "user") return `${actor.role === "platform_admin" ? "platform" : actor.role === "staff" ? "staff" : "manager"}:${actor.email}`;
  return actor.via === "pin" ? "platform:pin" : "platform:open";
}

const peopleCache = () => sharedMap<string, { at: number; n: number }>("peopleCount");
/** Whether any person can sign in. Looked at every few seconds, not every request. A closed admin must not open because the database blinked: unknown counts as yes. */
async function anyPeople(): Promise<boolean> {
  const pool = getPool();
  if (!pool) return false;
  const hot = peopleCache().get("n");
  if (hot && Date.now() - hot.at < 5_000) return hot.n > 0;
  const read = await readOrNull(async () => ({ n: await countUsers(pool) }), "count users");
  if (!read) return true;
  peopleCache().set("n", { at: Date.now(), n: read.n });
  return read.n > 0;
}
export function forgetPeople(): void {
  peopleCache().clear();
}

export interface Credentials {
  pin?: string;
  session?: string;
}
export const credentialsOf = (req: Request): Credentials => {
  const header = req.headers.get("cookie");
  return { pin: cookieFromHeader(header, ADMIN_COOKIE), session: cookieFromHeader(header, SESSION_COOKIE) };
};

export type ActorResult = { ok: true; actor: Actor } | { ok: false; status: 401 | 403 | 503; error: "login_required" | "shop_suspended" | "shop_unavailable" };

/** From the cookies: a valid PIN session is the platform admin; a valid person session is that person (re-read from the database); no PIN and no people is the open local install. */
export async function resolveActor(c: Credentials): Promise<ActorResult> {
  if (adminProtected() && adminAllowed(c.pin)) return { ok: true, actor: { role: "platform_admin", shopId: null, userId: null, email: null, via: "pin" } };
  const id = userOfSession(c.session);
  if (id) {
    const pool = getPool();
    const read = pool ? await readOrNull(async () => ({ u: await getUser(pool, id) }), "read user") : null;
    if (!read) return { ok: false, status: 503, error: "shop_unavailable" };
    const user = read.u;
    if (user && !user.disabled) {
      if (user.role !== "platform_admin" && user.shopId) {
        const shop = await readOrNull(async () => ({ s: await getShop(pool!, user.shopId!) }), "read shop");
        if (!shop) return { ok: false, status: 503, error: "shop_unavailable" };
        if (!shop.s) return { ok: false, status: 401, error: "login_required" };
        if (shop.s.status !== "active") return { ok: false, status: 403, error: "shop_suspended" };
      }
      return { ok: true, actor: { role: user.role, shopId: user.shopId, userId: user.id, email: user.email, via: "user" } };
    }
  }
  if (!adminProtected() && !(await anyPeople())) return { ok: true, actor: { role: "platform_admin", shopId: null, userId: null, email: null, via: "open" } };
  return { ok: false, status: 401, error: "login_required" };
}

// --- signing in and managing people ---------------------------------------------------------------------------------------------------------------

/** The person for a right email and password, else null. Either way it takes about as long, so the answer does not say which was wrong. */
export async function signIn(email: string, password: string): Promise<UserRow | null> {
  const pool = getPool();
  if (!pool) return null;
  const row = await userForLogin(pool, email);
  const ok = await verifyPassword(password, row?.passwordHash ?? (await decoyHash()));
  if (!row || !ok || row.disabled) return null;
  await touchLogin(pool, row.id).catch(() => {});
  const { passwordHash: _hash, ...user } = row;
  return user;
}

const needPool = () => {
  const pool = getPool();
  if (!pool) throw new ConfigError("People need the database: set DATABASE_URL.");
  return pool;
};

/** A new person. The platform's own demo shop is run by the platform admin, so no manager is made for it. */
export async function addUser(input: { email: string; password: string; role: Role; shopId?: string | null }): Promise<UserRow> {
  const pool = needPool();
  if (input.role !== "platform_admin" && (!input.shopId || input.shopId === "demo")) {
    throw new ConfigError(input.shopId === "demo" ? "The demo shop is run by the platform admin. Make a shop of your own first." : "A shop manager needs a shop.");
  }
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await createUser(pool, { email: input.email, passwordHash, role: input.role, shopId: input.shopId });
    forgetPeople();
    return user;
  } catch (err) {
    throw err instanceof ConfigError ? err : new ConfigError((err as Error).message);
  }
}

export async function resetPassword(userId: string, password: string): Promise<void> {
  const pool = needPool();
  try {
    await setUserPassword(pool, userId, await hashPassword(password));
  } catch (err) {
    throw err instanceof ConfigError ? err : new ConfigError((err as Error).message);
  }
}
