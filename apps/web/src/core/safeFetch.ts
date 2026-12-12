import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/**
 * One web request to an address an admin typed, made as safely as a server can: only to hosts the platform approved, never to a private or internal
 * address (checked at the moment the connection is made, so a name that changes its answer cannot slip through), no redirects, no cookies, and hard limits
 * on time and size. This file imports nothing of the app (no database, no sessions) so it can move to a service of its own.
 */

export interface SafeOptions {
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxBytes: number;
  /** Host names the platform approved (lower case, exact). Empty means nothing may be called. */
  allowedHosts: string[];
  /** Development only: lets an approved host be a private address, and lets the address be http. Never set this on a real install. */
  allowPrivate?: boolean;
  /** For tests. */
  lookup?: typeof dns.lookup;
}

export type SafeResult =
  | { ok: true; status: number; body: string; truncated: boolean; ms: number }
  | { ok: false; reason: "blocked" | "timeout" | "redirect" | "unreachable"; detail: string; ms: number };

/** Addresses a request from here must never reach: this machine, the local network, link-local (cloud metadata), carrier-grade NAT, multicast, reserved. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase();
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip) ?? /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (mapped) {
      if (mapped.length === 2) return isPrivateAddress(mapped[1]);
      const hi = parseInt(mapped[1], 16);
      const lo = parseInt(mapped[2], 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    // Unique-local, link-local, multicast, and the forms that carry an IPv4 address inside (NAT64 64:ff9b::/96, 6to4 2002::/16, Teredo 2001::/32): the inner address could be internal.
    return /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || ip.startsWith("ff") || ip.startsWith("64:ff9b:") || ip.startsWith("2002:") || /^2001:0{0,3}:/.test(ip);
  }
  return true; // not an address we understand: treat it as unsafe
}

/** The hosts the platform approved: TOOL_ALLOWED_HOSTS, comma separated. */
export function allowedHostsFrom(env: Record<string, string | undefined> = process.env): string[] {
  return (env.TOOL_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[a-z0-9.-]+$/.test(h));
}

const fail = (reason: "blocked" | "timeout" | "redirect" | "unreachable", detail: string, started: number): SafeResult => ({ ok: false, reason, detail, ms: Date.now() - started });

/** Checks an address before any connection; returns the reason it is refused, or null. */
export function refusal(raw: string, opts: Pick<SafeOptions, "allowedHosts" | "allowPrivate">): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "the address is not valid";
  }
  if (u.protocol !== "https:" && !(opts.allowPrivate && u.protocol === "http:")) return "the address must be https";
  if (u.username || u.password) return "the address must not hold a name or password";
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !opts.allowPrivate) return "an address of numbers is not allowed: use the host's name";
  if (!opts.allowedHosts.includes(host)) return `${host} is not an approved host`;
  if (!opts.allowPrivate && u.port && u.port !== "443") return "only the standard https port is allowed";
  return null;
}

export function safeRequest(rawUrl: string, opts: SafeOptions): Promise<SafeResult> {
  const started = Date.now();
  const why = refusal(rawUrl, opts);
  if (why) return Promise.resolve(fail("blocked", why, started));
  const url = new URL(rawUrl);
  const doLookup = opts.lookup ?? dns.lookup;

  // The connection uses exactly the address this function checked: the name is not looked up a second time.
  const lookup = ((hostname: string, options: dns.LookupOptions, cb: (...args: unknown[]) => void) => {
    doLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return cb(err);
      const list = addresses as unknown as dns.LookupAddress[];
      if (!list.length) return cb(new Error("no address"));
      if (!opts.allowPrivate && list.some((a) => isPrivateAddress(a.address))) return cb(new Error("blocked: that name points to an internal address"));
      if (options?.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  }) as unknown as typeof dns.lookup;

  return new Promise<SafeResult>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (r: SafeResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const client = url.protocol === "https:" ? https : http;
    const headers: Record<string, string> = { accept: "application/json, text/plain;q=0.8", "user-agent": "aiva-tools/1", ...(opts.headers ?? {}) };
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(opts.body));
    }
    let req: http.ClientRequest;
    try {
      req = client.request(
        { protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ""), port: url.port || undefined, path: `${url.pathname}${url.search}`, method: opts.method, headers, lookup, agent: false },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            return done(fail("redirect", `the service answered with a redirect (${status}); redirects are not followed`, started));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > opts.maxBytes) {
              truncated = true;
              chunks.push(c.subarray(0, Math.max(0, c.length - (size - opts.maxBytes))));
              res.destroy();
              return;
            }
            chunks.push(c);
          });
          const finish = (): void => done({ ok: true, status, body: Buffer.concat(chunks).toString("utf8"), truncated, ms: Date.now() - started });
          res.on("end", finish);
          res.on("close", finish);
          res.on("error", () => finish());
        },
      );
    } catch (e) {
      // A header that is not valid (a line break in a secret, say) is refused by Node before anything is sent.
      return resolve(fail("blocked", `the request is not valid: ${(e as Error).message}`, started));
    }
    timer = setTimeout(() => {
      req.destroy();
      done(fail("timeout", `no answer within ${opts.timeoutMs / 1000} s`, started));
    }, opts.timeoutMs);
    req.on("error", (e) => done(/^blocked/.test(e.message) ? fail("blocked", e.message.replace(/^blocked: /, ""), started) : fail("unreachable", e.message, started)));
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}
