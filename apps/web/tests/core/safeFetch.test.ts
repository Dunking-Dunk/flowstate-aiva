import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allowedHostsFrom, isPrivateAddress, refusal, safeRequest, type SafeOptions } from "@/core/safeFetch";

describe("private addresses", () => {
  it.each([
    "127.0.0.1", "127.8.8.8", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fc00::1", "fd12::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "not-an-address",
  ])("%s is refused", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("%s is allowed", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe("the approved host list", () => {
  it("is read from TOOL_ALLOWED_HOSTS, lower case, ignoring anything that is not a host name", () => {
    expect(allowedHostsFrom({ TOOL_ALLOWED_HOSTS: " Stock.Example.com, api.shop.in ,, bad host,*.evil.com" })).toEqual(["stock.example.com", "api.shop.in"]);
    expect(allowedHostsFrom({})).toEqual([]);
  });
});

describe("what is refused before any connection", () => {
  const o = { allowedHosts: ["stock.example.com"], allowPrivate: false };
  it("needs https, an approved host, no password, no numeric address, the normal port", () => {
    expect(refusal("https://stock.example.com/x", o)).toBeNull();
    expect(refusal("http://stock.example.com/x", o)).toMatch(/https/);
    expect(refusal("https://other.example.com/x", o)).toMatch(/not an approved host/);
    expect(refusal("https://u:p@stock.example.com/x", o)).toMatch(/name or password/);
    expect(refusal("https://169.254.169.254/latest/meta-data", { ...o, allowedHosts: ["169.254.169.254"] })).toMatch(/numbers/);
    expect(refusal("https://[::1]/x", { ...o, allowedHosts: ["::1"] })).toMatch(/numbers/);
    expect(refusal("https://stock.example.com:8443/x", o)).toMatch(/port/);
    expect(refusal("nonsense", o)).toMatch(/not valid/);
  });
  it("nothing is approved by default, so nothing can be called", () => {
    expect(refusal("https://stock.example.com/x", { allowedHosts: [], allowPrivate: false })).toMatch(/not an approved host/);
  });
});

describe("a real request", () => {
  let server: http.Server;
  let base = "";
  const seen: { method?: string; url?: string; headers?: http.IncomingHttpHeaders; body: string }[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        if (req.url?.startsWith("/redirect")) return void res.writeHead(302, { location: "http://127.0.0.1:1/" }).end();
        if (req.url?.startsWith("/slow")) return void setTimeout(() => res.end("{}"), 1500);
        if (req.url?.startsWith("/big")) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text: "x".repeat(50_000) }));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, echo: req.url }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://stock.test:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const toLocal = ((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: "127.0.0.1", family: 4 }])) as unknown as SafeOptions["lookup"];
  const opts = (over: Partial<SafeOptions> = {}): SafeOptions => ({ method: "GET", timeoutMs: 1000, maxBytes: 20_000, allowedHosts: ["stock.test"], allowPrivate: true, lookup: toLocal, ...over });

  it("gets an answer, sends the headers and body it was given", async () => {
    const r = await safeRequest(`${base}/a?x=1`, opts({ headers: { authorization: "Bearer k" } }));
    expect(r).toMatchObject({ ok: true, status: 200 });
    expect(r.ok && JSON.parse(r.body)).toEqual({ ok: true, echo: "/a?x=1" });
    expect(seen.at(-1)?.headers?.authorization).toBe("Bearer k");
    await safeRequest(`${base}/post`, opts({ method: "POST", body: '{"a":1}' }));
    expect(seen.at(-1)).toMatchObject({ method: "POST", body: '{"a":1}' });
    expect(seen.at(-1)?.headers?.["content-type"]).toBe("application/json");
  });

  it("a name that points at an internal address is refused when private addresses are not allowed (also the cloud metadata address)", async () => {
    const r = await safeRequest("https://stock.example.com/x", opts({ allowPrivate: false, allowedHosts: ["stock.example.com"] }));
    expect(r).toMatchObject({ ok: false, reason: "blocked" });
    const meta = (((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: "169.254.169.254", family: 4 }])) as unknown) as SafeOptions["lookup"];
    expect(await safeRequest("https://stock.example.com/x", opts({ allowPrivate: false, allowedHosts: ["stock.example.com"], lookup: meta }))).toMatchObject({ ok: false, reason: "blocked" });
  });

  it("one bad address among the good ones is enough to refuse (a name that answers with two)", async () => {
    const mixed = (((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }])) as unknown) as SafeOptions["lookup"];
    expect(await safeRequest("https://stock.example.com/x", opts({ allowPrivate: false, allowedHosts: ["stock.example.com"], lookup: mixed }))).toMatchObject({ ok: false, reason: "blocked" });
  });

  it("does not follow a redirect", async () => {
    const before = seen.length;
    expect(await safeRequest(`${base}/redirect`, opts())).toMatchObject({ ok: false, reason: "redirect" });
    expect(seen.length).toBe(before + 1); // only the first request was made
  });

  it("gives up after the timeout", async () => {
    const r = await safeRequest(`${base}/slow`, opts({ timeoutMs: 500 }));
    expect(r).toMatchObject({ ok: false, reason: "timeout" });
  });

  it("cuts an answer at the size limit and says so", async () => {
    const r = await safeRequest(`${base}/big`, opts({ maxBytes: 1000 }));
    expect(r.ok && r.truncated).toBe(true);
    expect(r.ok && r.body.length).toBeLessThanOrEqual(1000);
  });

  it("a host that is not on the list is never contacted", async () => {
    const before = seen.length;
    expect(await safeRequest(`${base}/x`, opts({ allowedHosts: ["other.test"] }))).toMatchObject({ ok: false, reason: "blocked" });
    expect(seen.length).toBe(before);
  });

  it("a header Node refuses (a line break) is a refusal, not an exception, and nothing is sent", async () => {
    const before = seen.length;
    const r = await safeRequest(`${base}/x`, opts({ headers: { authorization: "Bearer a\r\nX-Evil: 1" } }));
    expect(r).toMatchObject({ ok: false, reason: "blocked" });
    expect(seen.length).toBe(before);
  });

  it("an unreachable host is reported, not thrown", async () => {
    const gone = (((_h: string, _o: unknown, cb: (e: Error) => void) => cb(new Error("ENOTFOUND"))) as unknown) as SafeOptions["lookup"];
    expect(await safeRequest(`${base}/x`, opts({ lookup: gone }))).toMatchObject({ ok: false, reason: "unreachable" });
  });
});
