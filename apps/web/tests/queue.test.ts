import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationModule } from "@/core/providers";
import { ReceiptNotify } from "@/modules/notify/providers";
import { QueuedNotify, type MessageLog } from "@/modules/notify/queue";

/** Receipts are retried when the service is busy or unreachable, said at once when it refuses, and what is written down never holds the whole number. */
const order = { orderId: "AIVA-123456", total: 500, message: "hello" };
const refused = (status: number) => Object.assign(new Error(`x ${status}`), { status });

function queue(answers: (Error | "ok")[]) {
  const sent: { to: string; id?: string }[] = [];
  const log: MessageLog[] = [];
  const inner: NotificationModule = {
    send: async (_channel, to, payload) => {
      sent.push({ to, id: payload.messageId });
      const answer = answers.shift() ?? "ok";
      if (answer !== "ok") throw answer;
      return { simulated: false };
    },
  };
  return { sent, log, notify: new QueuedNotify(inner, { shopId: "s" }, { delays: [1000, 5000], log: (e) => log.push({ ...e }) }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a receipt that goes through", () => {
  it("is sent once and noted", async () => {
    const q = queue(["ok"]);
    expect(await q.notify.send("whatsapp", "9876543210", order)).toEqual({ simulated: false });
    expect(q.log).toMatchObject([{ state: "sent", attempts: 1, last2: "10", shopId: "s" }]);
    expect(JSON.stringify(q.log)).not.toContain("9876543210");
  });
});

describe("a service that is busy or unreachable", () => {
  it("is tried again later, under the same message id, until it works", async () => {
    const q = queue([refused(503), new Error("timeout"), "ok"]);
    expect(await q.notify.send("email", "a@b.in", order)).toEqual({ simulated: false, queued: true });
    expect(q.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(q.sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(q.sent).toHaveLength(3);
    expect(new Set(q.sent.map((s) => s.id)).size).toBe(1);
    expect(q.log.map((e) => [e.state, e.attempts])).toEqual([["queued", 1], ["queued", 2], ["sent", 3]]);
    expect(JSON.stringify(q.log)).not.toContain("a@b.in");
  });

  it("is given up on after the last try, and staff can see that", async () => {
    const q = queue([refused(429), refused(500), refused(500), "ok"]);
    await q.notify.send("whatsapp", "9876543210", order);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.sent).toHaveLength(3);
    expect(q.log.at(-1)).toMatchObject({ state: "failed", attempts: 3 });
  });
});

describe("a service that refuses", () => {
  it("is said at once and not tried again", async () => {
    const q = queue([refused(400)]);
    await expect(q.notify.send("whatsapp", "9876543210", order)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.sent).toHaveLength(1);
    expect(q.log).toMatchObject([{ state: "failed", attempts: 1 }]);
  });

  it("carries the status from the real senders, and the email's id", async () => {
    const calls: RequestInit[] = [];
    const real = new ReceiptNotify(null, { apiKey: "re_x", from: "a@x.in" }, async (_url, init) => {
      calls.push(init!);
      return new Response("{}", { status: 422 });
    });
    await expect(real.send("email", "a@b.in", { ...order, messageId: "m-9" })).rejects.toMatchObject({ status: 422 });
    expect((calls[0].headers as Record<string, string>)["Idempotency-Key"]).toBe("m-9");
  });
});
