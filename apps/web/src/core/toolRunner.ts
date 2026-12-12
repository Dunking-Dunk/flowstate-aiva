import { cleanArgs, flattenPaths, pickFacts, SECRET_PREFIX, type CustomTool } from "./customTools";
import { allowedHostsFrom, safeRequest, type SafeOptions } from "./safeFetch";

/**
 * Runs one custom tool: checks the arguments, builds the request, makes it through safeRequest and returns only the fields the admin allowed.
 * It knows nothing of shops, sessions or the database: the caller passes the tool and the arguments, and gets a result. Secrets are read from the
 * environment by name at the moment of the call and are never part of a result.
 */

export const MAX_ANSWER_BYTES = 20 * 1024;
export const MAX_IN_FLIGHT_PER_KEY = 4;

type Env = Record<string, string | undefined>;

export type ToolFailure = "bad_arguments" | "blocked" | "timeout" | "redirect" | "unreachable" | "secret_missing" | "http_error" | "unreadable" | "empty" | "busy";
export type ToolRun =
  | { ok: true; ms: number; status: number; facts: Record<string, string | number | boolean> }
  | { ok: false; reason: ToolFailure; detail: string; ms: number; status?: number };

export interface RunDeps {
  env?: Env;
  request?: typeof safeRequest;
  /** Replaces the environment's approved list (the tests). */
  allowedHosts?: string[];
}

const inFlight = new Map<string, number>();

/** Words for an admin or a log. The assistant is only ever told that the information could not be fetched, not why. */
export const FAILURE_TEXT: Record<ToolFailure, string> = {
  bad_arguments: "the assistant sent values the tool does not accept",
  blocked: "the address is not allowed",
  timeout: "the service did not answer in time",
  redirect: "the service redirected, which is not followed",
  unreachable: "the service could not be reached",
  secret_missing: "a secret named in the headers is not set on the server",
  http_error: "the service answered with an error",
  unreadable: "the answer is not JSON",
  empty: "none of the chosen fields were in the answer",
  busy: "too many calls to this shop's services at once",
};

function build(tool: Callable, values: Record<string, string | number | boolean>, env: Env): { url: string; headers: Record<string, string>; body?: string } | { missing: string } {
  const headers: Record<string, string> = {};
  for (const h of tool.headers) {
    const secret = h.secret.startsWith(SECRET_PREFIX) ? env[h.secret] : undefined;
    if (!secret) return { missing: h.secret };
    headers[h.name] = `${h.prefix ?? ""}${secret}`;
  }
  if (tool.method === "GET") {
    const u = new URL(tool.url);
    for (const [k, v] of Object.entries(values)) u.searchParams.set(k, String(v));
    return { url: u.toString(), headers };
  }
  return { url: tool.url, headers, body: JSON.stringify(values) };
}

type Callable = Pick<CustomTool, "method" | "url" | "headers" | "params" | "timeoutMs">;

async function call(tool: Callable, rawArgs: unknown, deps: RunDeps): Promise<{ fail: ToolRun } | { status: number; json: unknown; ms: number; raw: string; truncated: boolean }> {
  const env = deps.env ?? process.env;
  const args = cleanArgs(tool, rawArgs);
  if (!args.ok) return { fail: { ok: false, reason: "bad_arguments", detail: args.message, ms: 0 } };
  const built = build(tool, args.values, env);
  if ("missing" in built) return { fail: { ok: false, reason: "secret_missing", detail: built.missing, ms: 0 } };
  const options: SafeOptions = {
    method: tool.method,
    headers: built.headers,
    body: built.body,
    timeoutMs: tool.timeoutMs,
    maxBytes: MAX_ANSWER_BYTES,
    allowedHosts: deps.allowedHosts ?? allowedHostsFrom(env),
    allowPrivate: env.AIVA_TOOLS_ALLOW_PRIVATE === "1",
  };
  const r = await (deps.request ?? safeRequest)(built.url, options);
  if (!r.ok) return { fail: { ok: false, reason: r.reason, detail: r.detail, ms: r.ms } };
  if (r.status < 200 || r.status >= 300) return { fail: { ok: false, reason: "http_error", detail: `status ${r.status}`, ms: r.ms, status: r.status } };
  let json: unknown;
  try {
    json = JSON.parse(r.body);
  } catch {
    return { fail: { ok: false, reason: "unreadable", detail: r.truncated ? "the answer was longer than the limit" : "not JSON", ms: r.ms, status: r.status } };
  }
  return { status: r.status, json, ms: r.ms, raw: r.body, truncated: r.truncated };
}

/** `key` limits how many calls may run at once for one shop. */
export async function runCustomTool(tool: CustomTool, rawArgs: unknown, key: string, deps: RunDeps = {}): Promise<ToolRun> {
  if ((inFlight.get(key) ?? 0) >= MAX_IN_FLIGHT_PER_KEY) return { ok: false, reason: "busy", detail: FAILURE_TEXT.busy, ms: 0 };
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
  try {
    const got = await call(tool, rawArgs, deps);
    if ("fail" in got) return got.fail;
    const facts = pickFacts(got.json, tool.returns);
    if (Object.keys(facts).length === 0) return { ok: false, reason: "empty", detail: FAILURE_TEXT.empty, ms: got.ms, status: got.status };
    return { ok: true, ms: got.ms, status: got.status, facts };
  } finally {
    const left = (inFlight.get(key) ?? 1) - 1;
    if (left <= 0) inFlight.delete(key);
    else inFlight.set(key, left);
  }
}

export type ToolTest =
  | { ok: true; ms: number; status: number; raw: unknown; paths: { path: string; value: string }[]; facts: Record<string, string | number | boolean>; truncated: boolean }
  | { ok: false; reason: ToolFailure; detail: string; ms: number; status?: number };

/**
 * For the admin's Test button: the same request the assistant would make, but the whole answer comes back (cut for the screen) with every value in it listed,
 * so the admin can tick the ones the assistant may use. `tool.returns` may still be empty here.
 */
export async function testCustomTool(tool: Callable & { returns?: CustomTool["returns"] }, rawArgs: unknown, key: string, deps: RunDeps = {}): Promise<ToolTest> {
  if ((inFlight.get(key) ?? 0) >= MAX_IN_FLIGHT_PER_KEY) return { ok: false, reason: "busy", detail: FAILURE_TEXT.busy, ms: 0 };
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
  try {
    const got = await call(tool, rawArgs, deps);
    if ("fail" in got) return got.fail as ToolTest;
    return { ok: true, ms: got.ms, status: got.status, raw: got.json, paths: flattenPaths(got.json), facts: pickFacts(got.json, tool.returns ?? []), truncated: got.truncated };
  } finally {
    const left = (inFlight.get(key) ?? 1) - 1;
    if (left <= 0) inFlight.delete(key);
    else inFlight.set(key, left);
  }
}
