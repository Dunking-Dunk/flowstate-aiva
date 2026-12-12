import { describe, expect, it } from "vitest";
import { CustomToolSchema, ToolsSettingsSchema, TestToolSchema, cleanArgs, declarationOf, flattenPaths, getPath, liveTools, pickFacts } from "@/core/customTools";

const tool = (over: Record<string, unknown> = {}) => ({
  name: "check_stock",
  description: "Ask the warehouse how many units of a product are in stock.",
  url: "https://stock.example.com/api/stock",
  params: [{ name: "product", type: "string", description: "the product", required: true }, { name: "branch", type: "string", values: ["north", "south"] }, { name: "limit", type: "integer" }],
  returns: [{ path: "stock.count", label: "Units in stock" }],
  ...over,
});

describe("custom tool definition", () => {
  it("accepts a well formed tool and fills the defaults", () => {
    const t = CustomToolSchema.parse(tool());
    expect(t).toMatchObject({ enabled: true, method: "GET", timeoutMs: 3000, headers: [] });
  });

  it("refuses names that clash with a built-in tool, and bad names", () => {
    expect(CustomToolSchema.safeParse(tool({ name: "add_to_cart" })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ name: "Check Stock" })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ name: "ab" })).success).toBe(false);
  });

  it("refuses an address with a password, a non-web address, and a timeout above 3 seconds", () => {
    expect(CustomToolSchema.safeParse(tool({ url: "https://user:pw@stock.example.com/x" })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ url: "ftp://stock.example.com/x" })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ url: "not a url" })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ timeoutMs: 5000 })).success).toBe(false);
  });

  it("needs at least one field the assistant may use, and no duplicate labels or parameters", () => {
    expect(CustomToolSchema.safeParse(tool({ returns: [] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ returns: [{ path: "a", label: "X" }, { path: "b", label: "x" }] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ params: [{ name: "a", type: "string" }, { name: "a", type: "integer" }] })).success).toBe(false);
  });

  it("only ever stores the NAME of a secret, and only names with the TOOL_SECRET_ prefix", () => {
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK", prefix: "Bearer " }] })).success).toBe(true);
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "Authorization", secret: "DATABASE_URL" }] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "Authorization", secret: "sk-live-abc123" }] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "Host", secret: "TOOL_SECRET_X" }] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "X-Key", secret: "TOOL_SECRET_X", prefix: "Bearer \r\nX-Evil: 1" }] })).success).toBe(false);
    expect(CustomToolSchema.safeParse(tool({ headers: [{ name: "X-Key", value: "plain" }] })).success).toBe(false); // a plain value has no field to live in
  });

  it("the Test button may send a tool that has no name and no chosen fields yet", () => {
    const { name: _n, description: _d, returns: _r, ...rest } = tool();
    expect(TestToolSchema.safeParse(rest).success).toBe(true);
  });

  it("a shop's tools: two with one name are refused; only the web look-up can be switched off", () => {
    expect(ToolsSettingsSchema.safeParse({ custom: true, list: [tool(), tool()] }).success).toBe(false);
    expect(ToolsSettingsSchema.safeParse({ off: ["explain"] }).success).toBe(true);
    expect(ToolsSettingsSchema.safeParse({ off: ["screen"] }).success).toBe(false);
  });

  it("customers get a tool only while the master switch and the tool's own switch are on", () => {
    const list = [CustomToolSchema.parse(tool()), CustomToolSchema.parse(tool({ name: "other_tool", enabled: false }))];
    expect(liveTools(undefined)).toEqual([]);
    expect(liveTools({ list })).toEqual([]); // no master switch
    expect(liveTools({ custom: false, list })).toEqual([]);
    expect(liveTools({ custom: true, list }).map((t) => t.name)).toEqual(["check_stock"]);
  });

  it("what the agent is told never includes the address, the headers or the secrets", () => {
    const t = CustomToolSchema.parse(tool({ headers: [{ name: "Authorization", secret: "TOOL_SECRET_STOCK" }] }));
    const text = JSON.stringify(declarationOf(t));
    expect(text).not.toMatch(/stock\.example\.com|TOOL_SECRET|Authorization/);
    expect(declarationOf(t).params.map((p) => p.name)).toEqual(["product", "branch", "limit"]);
  });
});

describe("what the assistant sends", () => {
  const t = CustomToolSchema.parse(tool());

  it("keeps declared parameters, drops the rest, and converts a numeric string", () => {
    expect(cleanArgs(t, { product: " Nova 55 ", branch: "north", limit: "5", evil: "x" })).toEqual({ ok: true, values: { product: "Nova 55", branch: "north", limit: 5 } });
  });

  it("refuses a missing required value, a value outside the list, a fraction for a whole number, and text for a number", () => {
    expect(cleanArgs(t, {})).toMatchObject({ ok: false });
    expect(cleanArgs(t, { product: "x", branch: "east" })).toMatchObject({ ok: false });
    expect(cleanArgs(t, { product: "x", limit: 2.5 })).toMatchObject({ ok: false });
    expect(cleanArgs(t, { product: "x", limit: "many" })).toMatchObject({ ok: false });
    expect(cleanArgs(t, null)).toMatchObject({ ok: false }); // a missing required one
  });

  it("cuts a long text to 200 characters", () => {
    const r = cleanArgs(t, { product: "a".repeat(500) });
    expect(r.ok && String(r.values.product).length).toBe(200);
  });
});

describe("what the service answers", () => {
  const answer = { stock: { count: 4, branch: "south" }, items: [{ price: 4990, note: "line one\nline two" }], secret: "do not pass", nothing: null };

  it("finds a value by its path, with dots or brackets", () => {
    expect(getPath(answer, "stock.count")).toBe(4);
    expect(getPath(answer, "items.0.price")).toBe(4990);
    expect(getPath(answer, "items[0].price")).toBe(4990);
    expect(getPath(answer, "stock.missing.deeper")).toBeUndefined();
    expect(getPath(null, "a")).toBeUndefined();
  });

  it("passes ONLY the chosen fields, under their labels, as short single lines", () => {
    const facts = pickFacts(answer, [{ path: "stock.count", label: "Units" }, { path: "items.0.note", label: "Note" }, { path: "gone", label: "Missing" }, { path: "nothing", label: "Null" }]);
    expect(facts).toEqual({ Units: 4, Note: "line one line two" });
    expect(JSON.stringify(facts)).not.toContain("do not pass");
  });

  it("cuts a long value and turns an object into text instead of passing it on", () => {
    const f = pickFacts({ a: "x".repeat(900), b: { c: 1 } }, [{ path: "a", label: "A" }, { path: "b", label: "B" }]);
    expect(String(f.A).length).toBe(200);
    expect(f.B).toBe('{"c":1}');
  });

  it("lists every simple value with its path for the admin to choose from", () => {
    const paths = flattenPaths(answer);
    expect(paths).toContainEqual({ path: "stock.count", value: "4" });
    expect(paths).toContainEqual({ path: "items.0.price", value: "4990" });
    expect(paths.some((p) => p.path === "nothing")).toBe(false);
    expect(flattenPaths({ list: Array.from({ length: 50 }, (_, i) => ({ v: i })) }).length).toBe(3); // an array shows its first three
  });
});
