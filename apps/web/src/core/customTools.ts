import { z } from "zod";

/**
 * A tool the store added: the assistant may call one of the store's own web services (stock, a booking system, a loyalty lookup) while it talks.
 * The definition is checked here, the same way for the admin that saves it and for the server that runs it. Nothing in this file touches the network.
 *
 * What the assistant may say from the answer is ONLY the fields listed in `returns`: the rest of the answer is dropped before the model sees it,
 * so a service cannot hand the assistant a number or an instruction nobody chose to allow.
 */

/** Names the built-in tools already use. A custom tool may not take one: the model would have two tools with one name. */
export const RESERVED_TOOL_NAMES = [
  "show_catalog", "show_items", "compare", "focus", "back_to_list", "add_to_cart", "show_extras", "add_extra", "remove_from_cart", "set_quantity", "checkout",
  "product_details", "set_details", "look_up", "stay_silent", "set_trip", "show_stations", "route_info", "nearest_station", "suggest_places", "buy_ticket",
];

export const PARAM_TYPES = ["string", "integer", "number", "boolean"] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

export const ToolParamSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/, "a parameter name is lower-case letters, digits and _"),
  type: z.enum(PARAM_TYPES),
  description: z.string().trim().max(120).default(""),
  required: z.boolean().default(false),
  /** For a string: the only values the assistant may send. */
  values: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});
export type ToolParam = z.infer<typeof ToolParamSchema>;

/** A header whose value is a secret: only the NAME of an environment variable is stored, never the secret. It is read at call time. */
export const SECRET_PREFIX = "TOOL_SECRET_";
export const ToolHeaderSchema = z.strictObject({
  name: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/, "a header name is letters, digits and -")
    .refine((n) => !/^(host|content-length|connection|transfer-encoding|cookie|authority)$/i.test(n), "that header cannot be set"),
  secret: z.string().regex(new RegExp(`^${SECRET_PREFIX}[A-Z0-9_]{1,50}$`), `name an environment variable that starts with ${SECRET_PREFIX}`),
  /** Put in front of the secret, e.g. "Bearer ". */
  prefix: z.string().max(20).regex(/^[\x20-\x7e]*$/, "the text in front of a secret is plain characters").optional(),
});

export const ToolReturnSchema = z.strictObject({
  /** Where the value is in the answer: items.0.price */
  path: z.string().regex(/^[A-Za-z0-9_-]+([.[][A-Za-z0-9_\]-]*)*$/, "a path looks like stock.count or items.0.price").max(120),
  /** What it is called to the assistant: "units in stock". */
  label: z.string().trim().min(1).max(40),
});
export type ToolReturn = z.infer<typeof ToolReturnSchema>;

const ToolBase = z.strictObject({
    name: z
      .string()
      .regex(/^[a-z][a-z0-9_]{2,39}$/, "a tool name is lower-case letters, digits and _, at least 3 characters")
      .refine((n) => !RESERVED_TOOL_NAMES.includes(n), "that name is used by a built-in tool"),
    description: z.string().trim().min(10, "say in a sentence when the assistant should use it").max(300),
    enabled: z.boolean().default(true),
    method: z.enum(["GET", "POST"]).default("GET"),
    url: z.string().trim().url().max(300),
    headers: z.array(ToolHeaderSchema).max(5).default([]),
    params: z.array(ToolParamSchema).max(6).default([]),
    timeoutMs: z.number().int().min(500).max(3000).default(3000),
    returns: z.array(ToolReturnSchema).min(1, "choose at least one field the assistant may use from the answer").max(12),
});

function checkTool(t: { params: { name: string }[]; returns: { label: string }[]; url: string }, ctx: z.RefinementCtx): void {
  {
    const names = t.params.map((p) => p.name);
    if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", path: ["params"], message: "two parameters have the same name" });
    const labels = t.returns.map((r) => r.label.toLowerCase());
    if (new Set(labels).size !== labels.length) ctx.addIssue({ code: "custom", path: ["returns"], message: "two fields have the same label" });
    try {
      const u = new URL(t.url);
      if (u.protocol !== "https:" && u.protocol !== "http:") ctx.addIssue({ code: "custom", path: ["url"], message: "the address must start with https://" });
      if (u.username || u.password) ctx.addIssue({ code: "custom", path: ["url"], message: "put no name or password in the address: use a secret header" });
    } catch {
      /* the url check above already said it */
    }
  }
}

export const CustomToolSchema = ToolBase.superRefine(checkTool);
export type CustomTool = z.infer<typeof CustomToolSchema>;

/** What the Test button sends: a tool that is not finished (no name yet, no fields chosen yet), checked as far as it goes. */
export const TestToolSchema = ToolBase.partial({ name: true, description: true }).extend({ returns: z.array(ToolReturnSchema).max(12).default([]) }).superRefine((t, ctx) => checkTool(t, ctx));
export type TestTool = z.infer<typeof TestToolSchema>;

/** What a shop keeps: a master switch, the tools, and which optional built-in tools are off. */
export const ToolsSettingsSchema = z
  .strictObject({
    /** One switch for every custom tool of this shop. Read on every call, so turning it off stops them at once. */
    custom: z.boolean(),
    list: z
      .array(CustomToolSchema)
      .max(8)
      .superRefine((tools, ctx) => {
        const names = tools.map((t) => t.name);
        if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", message: "two tools have the same name" });
      }),
    /** Built-in tools a store may turn off. Only the web look-up for now: the others are what makes the screen work. */
    off: z.array(z.enum(["explain"])).max(1),
  })
  .partial();
export type ToolsSettings = z.infer<typeof ToolsSettingsSchema>;

/** What the voice agent is told about a tool: how to call it. Never the address, the headers or the secret names. */
export interface AgentToolDeclaration {
  name: string;
  description: string;
  params: { name: string; type: ParamType; description: string; required: boolean; values?: string[] }[];
}

export function declarationOf(tool: CustomTool): AgentToolDeclaration {
  return {
    name: tool.name,
    description: tool.description,
    params: tool.params.map((p) => ({ name: p.name, type: p.type, description: p.description, required: p.required, ...(p.values?.length ? { values: p.values } : {}) })),
  };
}

/** The tools a shop's customers may use right now: the master switch on, the tool on. */
export function liveTools(settings: ToolsSettings | undefined): CustomTool[] {
  if (!settings || settings.custom !== true) return [];
  return (settings.list ?? []).filter((t) => t.enabled !== false);
}

// --- what the assistant sends -------------------------------------------------------------------------------------------------------------

export type ArgsResult = { ok: true; values: Record<string, string | number | boolean> } | { ok: false; message: string };

/** The arguments the model sent, held to the tool's own parameters: unknown ones dropped, wrong types and missing required ones refused. */
export function cleanArgs(tool: Pick<CustomTool, "params">, raw: unknown): ArgsResult {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const values: Record<string, string | number | boolean> = {};
  for (const p of tool.params) {
    const v = given[p.name];
    if (v === undefined || v === null || v === "") {
      if (p.required) return { ok: false, message: `"${p.name}" is needed` };
      continue;
    }
    if (p.type === "string") {
      if (typeof v !== "string" && typeof v !== "number") return { ok: false, message: `"${p.name}" must be text` };
      const s = String(v).trim().slice(0, 200);
      if (p.values?.length && !p.values.includes(s)) return { ok: false, message: `"${p.name}" must be one of ${p.values.join(", ")}` };
      values[p.name] = s;
    } else if (p.type === "boolean") {
      if (typeof v !== "boolean") return { ok: false, message: `"${p.name}" must be true or false` };
      values[p.name] = v;
    } else {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      if (!Number.isFinite(n) || (p.type === "integer" && !Number.isInteger(n))) return { ok: false, message: `"${p.name}" must be ${p.type === "integer" ? "a whole number" : "a number"}` };
      values[p.name] = n;
    }
  }
  return { ok: true, values };
}

// --- what the service answers -------------------------------------------------------------------------------------------------------------

/** The value at `a.b.0.c` or `a.b[0].c`, or undefined. */
export function getPath(data: unknown, path: string): unknown {
  let at: unknown = data;
  for (const part of path.replace(/\[(\w+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}

const MAX_VALUE_CHARS = 200;
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_VALUE_CHARS);

/** Only the chosen fields, under their labels. A field the answer does not have is left out; a nested value is cut to one short line of text. */
export function pickFacts(data: unknown, returns: ToolReturn[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const r of returns) {
    const v = getPath(data, r.path);
    if (v === undefined || v === null) continue;
    out[r.label] = typeof v === "number" || typeof v === "boolean" ? v : clean(typeof v === "string" ? v : JSON.stringify(v));
  }
  return out;
}

/** Every simple value in an answer with where it is, for the admin to tick the ones the assistant may use. Arrays show their first three entries. */
export function flattenPaths(data: unknown, limit = 60): { path: string; value: string }[] {
  const out: { path: string; value: string }[] = [];
  const walk = (v: unknown, path: string, depth: number): void => {
    if (out.length >= limit || depth > 5) return;
    if (v === null || v === undefined) return;
    if (typeof v === "object") {
      const entries: [string, unknown][] = Array.isArray(v) ? v.slice(0, 3).map((x, i) => [String(i), x]) : Object.entries(v as Record<string, unknown>);
      for (const [k, x] of entries) {
        if (/^[A-Za-z0-9_-]+$/.test(k)) walk(x, path ? `${path}.${k}` : k, depth + 1);
      }
      return;
    }
    if (path) out.push({ path, value: clean(String(v)).slice(0, 80) });
  };
  walk(data, "", 0);
  return out;
}
