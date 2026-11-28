import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LoginLimiter,
  adminAllowed,
  adminProtected,
  cookieFromHeader,
  makeSessionCookie,
  pinMatches,
  sessionValid,
} from "@/core/adminAuth";
import { RateLimiter, clientId } from "@/core/rateLimit";
import { MemorySessionStore } from "@/core/sessionStore";
import { appendRecord, readRecords, rotateIfLarge } from "@/modules/analytics/logger";
import { maskRecord } from "@/modules/analytics/records";
import type { Session } from "@/core/types";

const env = { ADMIN_PIN: "correct-horse" };

describe("admin login", () => {
  it("is open with no PIN, protected with one (blank counts as none)", () => {
    expect(adminProtected({})).toBe(false);
    expect(adminProtected({ ADMIN_PIN: "   " })).toBe(false);
    expect(adminProtected(env)).toBe(true);
    expect(adminAllowed(undefined, {})).toBe(true);
    expect(adminAllowed(undefined, env)).toBe(false);
  });

  it("accepts only the right PIN", () => {
    expect(pinMatches("correct-horse", env)).toBe(true);
    expect(pinMatches("correct-horsf", env)).toBe(false);
    expect(pinMatches("", env)).toBe(false);
    expect(pinMatches(undefined, env)).toBe(false);
    expect(pinMatches(1234, env)).toBe(false);
    expect(pinMatches("anything", {})).toBe(false); // no PIN set: nothing to match
  });

  it("a session cookie works, expires, and cannot be forged or reused after the PIN changes", () => {
    const now = 1_000_000;
    const { value } = makeSessionCookie(env, now);
    expect(sessionValid(value, env, now + 1000)).toBe(true);
    expect(sessionValid(value, env, now + 13 * 60 * 60 * 1000)).toBe(false); // after 12 hours
    const [exp, mac] = value.split(".");
    expect(sessionValid(`${Number(exp) + 99999999}.${mac}`, env, now)).toBe(false); // a longer life, same signature
    expect(sessionValid(`${exp}.${"0".repeat(mac.length)}`, env, now)).toBe(false);
    expect(sessionValid("garbage", env, now)).toBe(false);
    expect(sessionValid(undefined, env, now)).toBe(false);
    expect(sessionValid(value, { ADMIN_PIN: "a-new-pin" }, now)).toBe(false); // new PIN signs everyone out
  });

  it("never puts the PIN in the cookie", () => {
    expect(makeSessionCookie(env).value).not.toContain("correct-horse");
  });

  it("reads the cookie from a header", () => {
    expect(cookieFromHeader("a=1; aiva_admin=abc.def; b=2")).toBe("abc.def");
    expect(cookieFromHeader("a=1")).toBeUndefined();
    expect(cookieFromHeader(null)).toBeUndefined();
  });

  it("locks a client out after five wrong PINs, for a minute", () => {
    let t = 0;
    const l = new LoginLimiter(5, 60_000, () => t);
    for (let i = 0; i < 5; i++) {
      expect(l.blocked("a")).toBe(false);
      l.fail("a");
    }
    expect(l.blocked("a")).toBe(true);
    expect(l.blocked("b")).toBe(false); // another client is not affected
    t = 61_000;
    expect(l.blocked("a")).toBe(false);
    l.fail("a");
    l.ok("a"); // a right PIN clears the count
    expect(l.blocked("a")).toBe(false);
  });
});

describe("request limit", () => {
  it("allows the limit, refuses the rest, and starts again after the window", () => {
    let t = 0;
    const r = new RateLimiter(3, 60_000, () => t);
    expect([1, 2, 3, 4].map(() => r.allow("x"))).toEqual([true, true, true, false]);
    expect(r.allow("y")).toBe(true); // clients are counted apart
    expect(r.retryAfterSec("x")).toBe(60);
    t = 60_000;
    expect(r.allow("x")).toBe(true);
  });

  it("names the client by the first forwarded address", () => {
    const req = (h: Record<string, string>) => new Request("http://x", { headers: h });
    expect(clientId(req({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientId(req({}))).toBe("local");
  });
});

describe("memory and disk stay bounded", () => {
  const session = (id: string): Session => ({
    id, pack: "ticketing", lang: "en", state: "IDLE", slots: {}, cart: [],
    questionsAsked: 0, misses: 0, upsellShown: false, startedAt: 0, lastActivity: 0,
  });

  it("the session store drops the oldest sessions past its cap", async () => {
    const store = new MemorySessionStore(10 * 60_000, () => 0, 3);
    for (const id of ["a", "b", "c", "d", "e"]) await store.set(session(id));
    expect(store.size).toBe(3);
    expect(await store.get("a")).toBeNull();
    expect(await store.get("e")).not.toBeNull();
  });

  it("saving a session again keeps it among the newest", async () => {
    const store = new MemorySessionStore(10 * 60_000, () => 0, 2);
    await store.set(session("a"));
    await store.set(session("b"));
    await store.set(session("a")); // a is now the newest
    await store.set(session("c"));
    expect(await store.get("a")).not.toBeNull();
    expect(await store.get("b")).toBeNull();
  });

  it("the event log is rotated once it passes the limit, and nothing is lost", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-log-"));
    const file = path.join(dir, "events.jsonl");
    for (let i = 0; i < 10; i++) appendRecord({ type: "turn.state", sessionId: `s${i}`, ts: i, pack: "ticketing", lang: "en", state: "IDLE" }, file);
    expect(rotateIfLarge(file, 10_000_000)).toBe(false); // under the limit
    expect(rotateIfLarge(file, 100)).toBe(true);
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(readRecords(`${file}.1`)).toHaveLength(10);
    appendRecord({ type: "turn.state", sessionId: "new", ts: 1, pack: "ticketing", lang: "en", state: "IDLE" }, file);
    expect(readRecords(file)).toHaveLength(1);
  });
});

describe("what is written to the log", () => {
  const masked = (text: string) => (maskRecord({ type: "speech.final", text, confidence: 1 } as never) as { text: string }).text;

  it("hides email addresses", () => {
    expect(masked("mera mail a.b+c@example.co.in hai")).toBe("mera mail [email] hai");
    expect(masked("raj@gmail.com aur priya@work.org")).toBe("[email] aur [email]");
  });

  it("still hides long digit runs and keeps ordinary text", () => {
    expect(masked("number 9876543210 hai")).toBe("number xxxxxxxx10 hai");
    expect(masked("two tickets to Central")).toBe("two tickets to Central");
    expect(masked("a@b")).toBe("a@b"); // not an address
  });
});
