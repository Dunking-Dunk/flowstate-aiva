import { describe, expect, it } from "vitest";
import { CustomToolSchema } from "@/core/customTools";
import { MAX_IN_FLIGHT_PER_KEY, runCustomTool, testCustomTool } from "@/core/toolRunner";
import type { SafeResult } from "@/core/safeFetch";

const tool = (over: Record<string, unknown> = {}) =>
  CustomToolSchema.parse({
    name: "check_stock",
    description: "Ask the warehouse how many units of a product are in stock.",
    url: "https://stock.example.com/api/stock",
    params: [{ name: "product", type: "string", required: true }],
    returns: [{ path: "stock.count", label: "Units in stock" }],
    ...over,
  });

const answer = (body: unknown, status = 200): SafeResult => ({ ok: true, status, body: typeof body === "string" ? body : JSON.stringify(body), truncated: false, ms: 12 });
const deps = (r: SafeResult | (() => Promise<SafeResult>), env: Record<string, string> = {}) => {
  const calls: { url: string; options: unknown }[] = [];
  return {
    calls,
    deps: {
      env,
      allowedHosts: ["stock.example.com"],
      request: (async (url: string, options: unknown) => {
        calls.push({ url, options });
        return typeof r === "function" ? r() : r;
      }) as never,
    },
  };
};

describe("running a custom tool", () => {
  it("returns only the chosen fields, and puts the arguments in the query for GET", async () => {
    const d = deps(answer({ stock: { count: 4, cost_price: 31000 }, secret: "x" }));
    const r = await runCustomTool(tool(), { product: "Nova 55" }, "shop-a", d.deps);
    expect(r).toMatchObject({ ok: true, facts: { "Units in stock": 4 } });
    expect(JSON.stringify(r)).not.toMatch(/cost_price|31000|"x"/);
    expect(d.calls[0].url).toBe("https://stock.example.com/api/stock?product=Nova+55");
  });

  it("sends a JSON body for POST, with the secret header built from the environment", async () => {
    const d = deps(answer({ stock: { count: 1 } }), { TOOL_SECRET_STOCK: "k-123" });
    const t = tool({ method: "POST", headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK", prefix: "Bearer " }] });
    await runCustomTool(t, { product: "Nova 55" }, "shop-a", d.deps);
    expect(d.calls[0].options).toMatchObject({ method: "POST", body: '{"product":"Nova 55"}', headers: { Authorization: "Bearer k-123" } });
    expect(d.calls[0].url).toBe("https://stock.example.com/api/stock");
  });

  it("never lets a secret into the result or the detail, and says plainly when it is not set", async () => {
    const d = deps(answer({ stock: { count: 1 } }), {});
    const r = await runCustomTool(tool({ headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK" }] }), { product: "x" }, "shop-a", d.deps);
    expect(r).toMatchObject({ ok: false, reason: "secret_missing" });
    expect(d.calls.length).toBe(0);
    const ok = await runCustomTool(tool({ headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK" }] }), { product: "x" }, "shop-a", deps(answer({ stock: { count: 1 } }), { TOOL_SECRET_STOCK: "sekret-value" }).deps);
    expect(JSON.stringify(ok)).not.toContain("sekret-value");
  });

  it("does not call the service when the assistant's arguments are not acceptable", async () => {
    const d = deps(answer({}));
    expect(await runCustomTool(tool(), {}, "shop-a", d.deps)).toMatchObject({ ok: false, reason: "bad_arguments" });
    expect(d.calls.length).toBe(0);
  });

  it.each([
    ["an http error", answer({}, 500), "http_error"],
    ["an answer that is not JSON", answer("<html>no</html>"), "unreadable"],
    ["an answer without the chosen fields", answer({ other: 1 }), "empty"],
    ["a blocked address", { ok: false, reason: "blocked", detail: "x", ms: 0 } as SafeResult, "blocked"],
    ["a timeout", { ok: false, reason: "timeout", detail: "x", ms: 3000 } as SafeResult, "timeout"],
    ["a redirect", { ok: false, reason: "redirect", detail: "x", ms: 5 } as SafeResult, "redirect"],
  ])("%s is a failure with a reason", async (_n, r, reason) => {
    expect(await runCustomTool(tool(), { product: "x" }, "shop-a", deps(r).deps)).toMatchObject({ ok: false, reason });
  });

  it("allows only a few calls at once for one shop, and frees the room afterwards (also after a failure)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const slow = deps(async () => (await gate, answer({ stock: { count: 1 } })));
    const running = Array.from({ length: MAX_IN_FLIGHT_PER_KEY }, () => runCustomTool(tool(), { product: "x" }, "busy-shop", slow.deps));
    expect(await runCustomTool(tool(), { product: "x" }, "busy-shop", slow.deps)).toMatchObject({ ok: false, reason: "busy" });
    expect(await runCustomTool(tool(), { product: "x" }, "another-shop", deps(answer({ stock: { count: 1 } })).deps)).toMatchObject({ ok: true }); // another shop is not held up
    release();
    expect((await Promise.all(running)).every((r) => r.ok)).toBe(true);
    expect(await runCustomTool(tool(), { product: "x" }, "busy-shop", deps(answer({ stock: { count: 1 } })).deps)).toMatchObject({ ok: true });
    const boom = deps(async () => {
      throw new Error("boom");
    });
    await runCustomTool(tool(), { product: "x" }, "boom-shop", boom.deps).catch(() => undefined);
    expect(await runCustomTool(tool(), { product: "x" }, "boom-shop", deps(answer({ stock: { count: 1 } })).deps)).toMatchObject({ ok: true });
  });
});

describe("the admin's Test button", () => {
  it("returns the whole answer with every value listed, before any field is chosen", async () => {
    const { returns: _r, ...rest } = tool();
    const r = await testCustomTool(rest, { product: "Nova 55" }, "test:a", deps(answer({ stock: { count: 4 }, name: "Nova" })).deps);
    expect(r).toMatchObject({ ok: true, raw: { stock: { count: 4 }, name: "Nova" }, facts: {} });
    expect(r.ok && r.paths).toContainEqual({ path: "stock.count", value: "4" });
  });
  it("reports the same failures as a live call", async () => {
    const r = await testCustomTool(tool(), { product: "x" }, "test:a", deps({ ok: false, reason: "timeout", detail: "slow", ms: 3000 }).deps);
    expect(r).toMatchObject({ ok: false, reason: "timeout" });
  });
});
