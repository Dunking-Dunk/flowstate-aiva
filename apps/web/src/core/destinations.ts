import { ReceiptNotify, emailConfig, whatsappConfig } from "@/modules/notify/providers";
import type { Fetcher } from "@/modules/payment/stripe";
import { SECRET_PREFIX } from "./customTools";
import type { DataSettings } from "./dataPolicy";
import { allowedHostsFrom, safeRequest, type SafeResult } from "./safeFetch";

/**
 * Sends a finished order, as JSON, to the shop's own system (admin > Data > Send orders to). Same rules as a tool: an approved host, https, no redirects, a short
 * timeout, the secret read by name from the server's environment. What is sent is the order only (lines and total): never a customer's name, number or words.
 */
export interface OrderPayload {
  event: "order.created" | "order.paid" | "order.contact" | "test";
  shop: string;
  orderId: string;
  pack: string;
  total: number;
  lines: { label: string; qty: number; unitPrice: number }[];
  at: string;
  /** Only when the shop asks for it and the customer typed it on the screen. */
  customer?: { name?: string; phone?: string };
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

export type MessageChannel = "whatsapp" | "email";

/** What the shop reads on its phone or in its mailbox: the order number, the lines and the total. */
export function orderText(p: OrderPayload): string {
  const rupees = (n: number) => `Rs ${n.toLocaleString("en-IN")}`;
  const head = p.event === "test" ? "Test order (no customer)" : p.event === "order.paid" ? "Paid order" : p.event === "order.contact" ? "Customer details for order" : "New order, payment not yet confirmed";
  const who = [p.customer?.name && `Name ${p.customer.name}`, p.customer?.phone && `Phone ${p.customer.phone}`].filter((l): l is string => !!l);
  return [`${head} ${p.orderId}`, ...who, ...p.lines.map((l) => `${l.qty} x ${l.label} (${rupees(l.unitPrice)})`), `Total ${rupees(p.total)}`].join("\n");
}

/**
 * Tells the shop of an order by WhatsApp or email, through the same accounts the receipts use (the server's keys). WhatsApp fills the approved template's three
 * places: order number, total, what was bought. The answer is in the same shape as the address's, so one retry rule covers all three.
 */
export async function sendOrderMessage(channel: MessageChannel, to: string, payload: OrderPayload, deps: { env?: Env; fetcher?: Fetcher } = {}): Promise<SafeResult> {
  const env = deps.env ?? process.env;
  const started = Date.now();
  const notify = new ReceiptNotify(whatsappConfig(env), emailConfig(env), deps.fetcher ?? fetch);
  const subject = `${payload.event === "test" ? "Test order" : payload.event === "order.paid" ? "Paid order" : payload.event === "order.contact" ? "Customer for order" : "New order"} ${payload.orderId}`;
  try {
    const r = await notify.send(channel, to, { orderId: payload.orderId, total: payload.total, message: orderText(payload), subject, messageId: `${payload.shop}-${payload.orderId}-${payload.event}` });
    if (r.simulated) return { ok: false, reason: "blocked", detail: `${channel === "whatsapp" ? "WhatsApp" : "Email"} is not set up on the server`, ms: Date.now() - started };
    return { ok: true, status: 200, body: "", truncated: false, ms: Date.now() - started };
  } catch (err) {
    const e = err as Error & { status?: number };
    if (typeof e.status === "number") return { ok: true, status: e.status, body: "", truncated: false, ms: Date.now() - started };
    return { ok: false, reason: e.name === "TimeoutError" || e.name === "AbortError" ? "timeout" : "unreachable", detail: e.message, ms: Date.now() - started };
  }
}

/** Whether the destination answered as accepted (any 2xx). */
export const accepted = (r: SafeResult): boolean => r.ok && r.status >= 200 && r.status < 300;
