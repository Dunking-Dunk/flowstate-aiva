import { SECRET_PREFIX } from "./customTools";
import type { DataSettings } from "./dataPolicy";
import { allowedHostsFrom, safeRequest, type SafeResult } from "./safeFetch";

/**
 * Sends a finished order, as JSON, to the shop's own system (admin > Data > Send orders to). Same rules as a tool: an approved host, https, no redirects, a short
 * timeout, the secret read by name from the server's environment. What is sent is the order only (lines and total): never a customer's name, number or words.
 */
export interface OrderPayload {
  event: "order.created" | "test";
  shop: string;
  orderId: string;
  pack: string;
  total: number;
  lines: { label: string; qty: number; unitPrice: number }[];
  at: string;
}

type Webhook = NonNullable<DataSettings["webhook"]>;
type Env = Record<string, string | undefined>;

export async function sendWebhook(hook: Webhook, payload: OrderPayload, deps: { env?: Env; request?: typeof safeRequest } = {}): Promise<SafeResult> {
  const env = deps.env ?? process.env;
  const headers: Record<string, string> = {};
  if (!hook.url) return { ok: false, reason: "blocked", detail: "no address is set", ms: 0 };
  if (hook.secret) {
    const secret = hook.secret.startsWith(SECRET_PREFIX) ? env[hook.secret] : undefined;
    if (!secret) return { ok: false, reason: "blocked", detail: `${hook.secret} is not set on the server`, ms: 0 };
    headers[hook.headerName || "Authorization"] = `${hook.prefix ?? ""}${secret}`;
  }
  return (deps.request ?? safeRequest)(hook.url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeoutMs: 4000,
    maxBytes: 2048,
    allowedHosts: allowedHostsFrom(env),
    allowPrivate: env.AIVA_TOOLS_ALLOW_PRIVATE === "1",
  });
}

/** Whether the destination answered as accepted (any 2xx). */
export const accepted = (r: SafeResult): boolean => r.ok && r.status >= 200 && r.status < 300;
