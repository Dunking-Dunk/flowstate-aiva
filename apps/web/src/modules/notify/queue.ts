import crypto from "node:crypto";
import type { NotificationModule } from "@/core/providers";
import { sharedMap } from "@/core/shared";
import { saveMessage } from "@/modules/postgres/data.mjs";
import { getPool, inBackground } from "@/modules/postgres/pool";

/**
 * Sending a receipt with retries. The first try happens while the customer is there, so a wrong number or address is said at once. If the service is busy or
 * unreachable instead, the message waits and is tried again later, and the customer is not kept waiting.
 *
 * The number or address is held in memory only, for as long as it is being tried: a restart loses what is waiting. What is written down for staff is the order,
 * the channel, how it went, and (for a phone) the last two digits.
 */
export const RETRY_AFTER_MS = [10_000, 60_000, 300_000, 900_000];
const MOST_WAITING = 200;

export type MessageState = "sent" | "queued" | "failed";
export interface MessageLog {
  id: string;
  shopId?: string;
  kioskId?: string;
  orderId: string;
  channel: "whatsapp" | "email" | "sms";
  state: MessageState;
  attempts: number;
  last2: string | null;
}

/** A refusal that trying again cannot change: a bad address, a bad key, a template that is not approved. Busy, down or unreachable are worth another try. */
export function isFinal(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return typeof status === "number" && status >= 400 && status < 500 && ![408, 409, 429].includes(status);
}

const writeLog = (entry: MessageLog): void => {
  const pool = getPool();
  if (pool) inBackground(() => saveMessage(pool, entry), "write message");
};

const waiting = () => sharedMap<string, true>("messagesWaiting");

export interface QueueOptions {
  delays?: number[];
  log?: (entry: MessageLog) => void;
}

export class QueuedNotify implements NotificationModule {
  constructor(
    private readonly inner: NotificationModule,
    private readonly where: { shopId?: string; kioskId?: string } = {},
    private readonly options: QueueOptions = {},
  ) {}

  async send(channel: "whatsapp" | "email" | "sms", to: string, payload: { orderId: string; total: number; message?: string }): Promise<{ simulated: boolean; queued?: boolean }> {
    const delays = this.options.delays ?? RETRY_AFTER_MS;
    const log = this.options.log ?? writeLog;
    const entry = { id: crypto.randomUUID(), ...this.where, orderId: payload.orderId, channel, last2: channel === "email" ? null : to.slice(-2) };
    const once = () => this.inner.send(channel, to, { ...payload, messageId: entry.id });
    try {
      const sent = await once();
      if (!sent.simulated) log({ ...entry, state: "sent", attempts: 1 });
      return sent;
    } catch (err) {
      if (isFinal(err) || waiting().size >= MOST_WAITING || delays.length === 0) {
        log({ ...entry, state: "failed", attempts: 1 });
        throw err;
      }
    }
    waiting().set(entry.id, true);
    log({ ...entry, state: "queued", attempts: 1 });
    const again = (attempt: number): void => {
      const timer = setTimeout(() => {
        void once().then(
          () => {
            waiting().delete(entry.id);
            log({ ...entry, state: "sent", attempts: attempt });
          },
          (err) => {
            console.error(`receipt: try ${attempt} of order ${entry.orderId} by ${channel} failed:`, (err as Error).message);
            const last = isFinal(err) || attempt > delays.length;
            log({ ...entry, state: last ? "failed" : "queued", attempts: attempt });
            if (last) waiting().delete(entry.id);
            else again(attempt + 1);
          },
        );
      }, delays[attempt - 2]);
      timer.unref?.(); // a waiting message does not keep the server from stopping
    };
    again(2);
    return { simulated: false, queued: true };
  }
}
