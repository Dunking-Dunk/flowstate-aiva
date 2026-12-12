import type { DataSettings } from "./dataPolicy";
import { accepted, sendOrderMessage, sendWebhook, type OrderPayload } from "./destinations";
import type { SafeResult } from "./safeFetch";
import type { BusEvent } from "./types";

type Hook = NonNullable<DataSettings["webhook"]>;
type Line = OrderPayload["lines"][number];

/** How long to wait before each new try after a failure the other side may recover from. Four tries in all, about a minute and a quarter. */
export const RETRY_DELAYS_MS = [2_000, 10_000, 60_000];

/** A failure worth trying again: the service did not answer, or said it was busy or broken. A wrong address, a blocked host or a refusal (4xx) will not get better. */
export function retryable(r: SafeResult): boolean {
  if (!r.ok) return r.reason === "timeout" || r.reason === "unreachable";
  return r.status >= 500 || r.status === 429;
}

export interface Deps {
  send?: typeof sendWebhook;
  message?: typeof sendOrderMessage;
  sleep?: (ms: number) => Promise<void>;
  delays?: number[];
  audit: (what: "order.sent" | "order.send_failed", detail: Record<string, unknown>) => void;
}

/** Whether there is anywhere to send an order: an address, a phone or a mailbox. */
export const hasDestination = (hook: Hook): boolean => !!(hook.url || hook.whatsapp || hook.email);

/**
 * Sends one order to each place the shop chose, each with its own tries. Never throws: each outcome goes to `audit`, naming the way it went (never the number or
 * mailbox). Retries live in this process only: a restart drops the ones waiting.
 */
export async function deliver(hook: Hook, payload: OrderPayload, deps: Deps): Promise<void> {
  const send = deps.send ?? sendWebhook;
  const message = deps.message ?? sendOrderMessage;
  const ways: [string, () => Promise<SafeResult>][] = [];
  if (hook.url) ways.push(["address", () => send(hook, payload)]);
  if (hook.whatsapp) ways.push(["whatsapp", () => message("whatsapp", hook.whatsapp!, payload)]);
  if (hook.email) ways.push(["email", () => message("email", hook.email!, payload)]);
  await Promise.all(ways.map(([via, attempt]) => keepTrying(via, attempt, payload, deps)));
}

async function keepTrying(via: string, attempt: () => Promise<SafeResult>, payload: OrderPayload, deps: Deps): Promise<void> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const delays = deps.delays ?? RETRY_DELAYS_MS;
  let tries = 0;
  for (;;) {
    tries++;
    let r: SafeResult;
    try {
      r = await attempt();
    } catch (err) {
      r = { ok: false, reason: "unreachable", detail: (err as Error).message, ms: 0 };
    }
    const detail = { orderId: payload.orderId, event: payload.event, via, tries, ...(r.ok ? { status: r.status } : { reason: r.reason, detail: r.detail }) };
    if (accepted(r)) return deps.audit("order.sent", detail);
    if (!retryable(r) || tries > delays.length) return deps.audit("order.send_failed", detail);
    await sleep(delays[tries - 1]);
  }
}

/** Orders placed and not yet paid, for shops that send an order only once it is paid. Bounded, oldest first out. */
const waiting = new Map<string, OrderPayload>();
const WAITING_MAX = 1000;
export const waitingCount = () => waiting.size;
export const forgetWaiting = () => waiting.clear();

/**
 * The customer typed a name or number for an order. An order still waiting to be paid takes them along when it goes; one already sent is followed by them.
 */
export function contactOut(args: { shop: string; order: { orderId: string; pack: string; total: number; lines: Line[] }; customer: { name?: string; phone?: string }; hook: Hook | undefined; deps: Deps; now?: Date }): void {
  const { shop, order, customer, hook, deps } = args;
  if (!hook?.enabled || !hasDestination(hook)) return;
  const held = waiting.get(`${shop}|${order.orderId}`);
  if (held) held.customer = customer;
  else void deliver(hook, { event: "order.contact", shop, ...order, customer, at: (args.now ?? new Date()).toISOString() }, deps);
}

/**
 * What a turn's events mean for the shop's order destination. "placed" (the standard) sends the order as soon as it exists. "paid" holds it and sends it, with
 * the same lines, when its payment succeeds; an order that is never paid is never sent. A repeated event sends nothing twice.
 */
export function orderOut(args: { shop: string; pack: string; events: BusEvent[]; lines: Line[]; hook: Hook | undefined; deps: Deps; now?: Date }): void {
  const { shop, pack, events, lines, hook, deps } = args;
  if (!hook?.enabled || !hasDestination(hook)) return;
  const when = args.now ?? new Date();
  const mode = hook.sendOn ?? "placed";
  for (const e of events) {
    if (e.type === "order.created") {
      const payload: OrderPayload = { event: "order.created", shop, orderId: e.orderId, pack, total: e.total, lines, at: when.toISOString() };
      if (mode === "placed") void deliver(hook, payload, deps);
      else {
        waiting.set(`${shop}|${e.orderId}`, { ...payload, event: "order.paid" });
        if (waiting.size > WAITING_MAX) waiting.delete(waiting.keys().next().value as string);
      }
    } else if (e.type === "payment.success" && mode === "paid") {
      const held = waiting.get(`${shop}|${e.orderId}`);
      if (!held) continue;
      waiting.delete(`${shop}|${e.orderId}`);
      void deliver(hook, { ...held, at: when.toISOString() }, deps);
    }
  }
}
