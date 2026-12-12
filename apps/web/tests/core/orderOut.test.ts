import { beforeEach, describe, expect, it } from "vitest";
import { forgetWaiting, orderOut, retryable, waitingCount, deliver } from "@/core/orderOut";
import { accepted, orderText, sendOrderMessage, type OrderPayload } from "@/core/destinations";
import type { SafeResult } from "@/core/safeFetch";
import type { BusEvent } from "@/core/types";

const ok = (status: number): SafeResult => ({ ok: true, status, body: "", truncated: false, ms: 1 });
const fail = (reason: "blocked" | "timeout" | "redirect" | "unreachable"): SafeResult => ({ ok: false, reason, detail: reason, ms: 1 });
const lines = [{ label: "Nova 55", qty: 1, unitPrice: 100 }];
const created: BusEvent = { type: "order.created", orderId: "AIVA-1", total: 100 };
const paid: BusEvent = { type: "payment.success", orderId: "AIVA-1" };
const hook = (extra: Record<string, unknown> = {}) => ({ enabled: true, url: "https://orders.example.com/o", ...extra });

function rig(answers: SafeResult[]) {
  const sent: OrderPayload[] = [];
  const audits: [string, Record<string, unknown>][] = [];
  const slept: number[] = [];
  const deps = {
    send: (async (_h: unknown, p: OrderPayload) => (sent.push(p), answers[Math.min(sent.length - 1, answers.length - 1)])) as never,
    sleep: async (ms: number) => void slept.push(ms),
    audit: (what: string, detail: Record<string, unknown>) => void audits.push([what, detail]),
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { sent, audits, slept, deps: deps as never, settle };
}

beforeEach(forgetWaiting);

describe("an order told as a message", () => {
  const order: OrderPayload = { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 3490, lines: [{ label: "Nova mixer", qty: 2, unitPrice: 1745 }], at: "x" };
  const env = { WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_TEMPLATE: "order", RESEND_API_KEY: "k", EMAIL_FROM: "aiva@example.com" };
  const answering = (status: number) => {
    const calls: { url: string; body: any }[] = [];
    const fetcher = (async (url: string, init: { body: string }) => (calls.push({ url, body: JSON.parse(init.body) }), { ok: status < 300, status, json: async () => ({}) })) as never;
    return { calls, fetcher };
  };
  it("says what was ordered, to the shop's number and mailbox", async () => {
    expect(orderText(order)).toBe("New order, payment not yet confirmed AIVA-1\n2 x Nova mixer (Rs 1,745)\nTotal Rs 3,490");
    const a = answering(200);
    expect(accepted(await sendOrderMessage("whatsapp", "9876543210", order, { env, fetcher: a.fetcher }))).toBe(true);
    expect(accepted(await sendOrderMessage("email", "shop@example.com", { ...order, event: "order.paid" }, { env, fetcher: a.fetcher }))).toBe(true);
    expect(a.calls[0].body.to).toBe("919876543210");
    expect(a.calls[0].body.template.components[0].parameters[2].text).toContain("2 x Nova mixer");
    expect(a.calls[1].body).toMatchObject({ to: ["shop@example.com"], subject: "Paid order AIVA-1" });
  });
  it("a busy service is worth another try, a refusal or a missing key is not", async () => {
    const busy = await sendOrderMessage("email", "shop@example.com", order, { env, fetcher: answering(503).fetcher });
    const refused = await sendOrderMessage("whatsapp", "9876543210", order, { env, fetcher: answering(401).fetcher });
    const unset = await sendOrderMessage("whatsapp", "9876543210", order, { env: {}, fetcher: answering(200).fetcher });
    expect([busy, refused, unset].map(retryable)).toEqual([true, false, false]);
    expect(unset).toMatchObject({ ok: false, detail: "WhatsApp is not set up on the server" });
  });
});

describe("which failures are tried again", () => {
  it("only the ones the other side may recover from", () => {
    expect([ok(200), ok(204)].map(retryable)).toEqual([false, false]);
    expect([ok(500), ok(503), ok(429)].map(retryable)).toEqual([true, true, true]);
    expect([ok(400), ok(401), ok(404)].map(retryable)).toEqual([false, false, false]);
    expect([fail("timeout"), fail("unreachable")].map(retryable)).toEqual([true, true]);
    expect([fail("blocked"), fail("redirect")].map(retryable)).toEqual([false, false]);
  });
});

describe("delivering an order", () => {
  it("one accepted try is one send and one 'sent' note", async () => {
    const r = rig([ok(200)]);
    await deliver(hook(), { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 1, lines, at: "x" }, r.deps);
    expect(r.sent.length).toBe(1);
    expect(r.audits).toEqual([["order.sent", expect.objectContaining({ tries: 1, status: 200 })]]);
    expect(r.slept).toEqual([]);
  });
  it("tries again after a busy answer, with growing waits, and stops when it is accepted", async () => {
    const r = rig([ok(503), fail("timeout"), ok(200)]);
    await deliver(hook(), { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 1, lines, at: "x" }, r.deps);
    expect(r.sent.length).toBe(3);
    expect(r.slept).toEqual([2000, 10000]);
    expect(r.audits).toEqual([["order.sent", expect.objectContaining({ tries: 3 })]]);
  });
  it("gives up after four tries and says so, once", async () => {
    const r = rig([fail("unreachable")]);
    await deliver(hook(), { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 1, lines, at: "x" }, r.deps);
    expect(r.sent.length).toBe(4);
    expect(r.slept).toEqual([2000, 10000, 60000]);
    expect(r.audits).toEqual([["order.send_failed", expect.objectContaining({ tries: 4, reason: "unreachable" })]]);
  });
  it("does not try again after a refusal or a wrong address", async () => {
    for (const answer of [ok(401), fail("blocked")]) {
      const r = rig([answer]);
      await deliver(hook(), { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 1, lines, at: "x" }, r.deps);
      expect(r.sent.length).toBe(1);
      expect(r.audits[0][0]).toBe("order.send_failed");
    }
  });
  it("a sender that throws is a failure to try again, never a crash", async () => {
    const r = rig([ok(200)]);
    let n = 0;
    const deps = { ...(r.deps as object), send: (async () => { if (++n === 1) throw new Error("boom"); return ok(200); }) as never } as never;
    await deliver(hook(), { event: "order.created", shop: "s", orderId: "AIVA-1", pack: "p", total: 1, lines, at: "x" }, deps);
    expect(n).toBe(2);
  });
});

describe("when an order is sent", () => {
  it("placed (the standard): at once, and a later payment sends nothing more", async () => {
    const r = rig([ok(200)]);
    orderOut({ shop: "s", pack: "p", events: [created], lines, hook: hook(), deps: r.deps });
    await r.settle();
    expect(r.sent.map((p) => p.event)).toEqual(["order.created"]);
    orderOut({ shop: "s", pack: "p", events: [paid], lines: [], hook: hook(), deps: r.deps });
    await r.settle();
    expect(r.sent.length).toBe(1);
  });
  it("paid: nothing at first, then once the payment succeeds, with the lines the order had, and not twice", async () => {
    const r = rig([ok(200)]);
    const h = hook({ sendOn: "paid" });
    orderOut({ shop: "s", pack: "p", events: [created], lines, hook: h, deps: r.deps });
    await r.settle();
    expect(r.sent.length).toBe(0);
    expect(waitingCount()).toBe(1);
    orderOut({ shop: "s", pack: "p", events: [paid], lines: [], hook: h, deps: r.deps });
    await r.settle();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ event: "order.paid", orderId: "AIVA-1", total: 100, lines });
    orderOut({ shop: "s", pack: "p", events: [paid], lines: [], hook: h, deps: r.deps });
    await r.settle();
    expect(r.sent.length).toBe(1);
    expect(waitingCount()).toBe(0);
  });
  it("paid: another shop's payment of the same order number sends nothing, and an unpaid order is never sent", async () => {
    const r = rig([ok(200)]);
    const h = hook({ sendOn: "paid" });
    orderOut({ shop: "a", pack: "p", events: [created], lines, hook: h, deps: r.deps });
    orderOut({ shop: "b", pack: "p", events: [paid], lines: [], hook: h, deps: r.deps });
    await r.settle();
    expect(r.sent.length).toBe(0);
  });
  it("a phone and a mailbox are told too, each with its own tries, and neither is written down", async () => {
    const r = rig([ok(200)]);
    const told: [string, string][] = [];
    let mail = 0;
    const deps = { ...(r.deps as object), message: (async (channel: string, to: string) => (told.push([channel, to]), channel === "email" && ++mail === 1 ? ok(503) : ok(200))) as never } as never;
    orderOut({ shop: "s", pack: "p", events: [created], lines, hook: hook({ whatsapp: "9876543210", email: "shop@example.com" }), deps });
    await r.settle();
    expect(r.sent.length).toBe(1);
    expect(told.map((t) => t[0])).toEqual(["whatsapp", "email", "email"]);
    expect(r.audits.map(([what, d]) => `${what} ${d.via} ${d.tries}`).sort()).toEqual(["order.sent address 1", "order.sent email 2", "order.sent whatsapp 1"]);
    expect(JSON.stringify(r.audits)).not.toMatch(/9876543210|shop@example/);
  });
  it("a phone alone is a destination", async () => {
    const r = rig([ok(200)]);
    let n = 0;
    orderOut({ shop: "s", pack: "p", events: [created], lines, hook: { enabled: true, whatsapp: "9876543210" }, deps: { ...(r.deps as object), message: (async () => (n++, ok(200))) as never } as never });
    await r.settle();
    expect([n, r.sent.length]).toEqual([1, 0]);
  });
  it("off or with nowhere to send: nothing is held or sent", async () => {
    const r = rig([ok(200)]);
    for (const h of [undefined, hook({ enabled: false }), { enabled: true }]) orderOut({ shop: "s", pack: "p", events: [created], lines, hook: h as never, deps: r.deps });
    await r.settle();
    expect(r.sent.length).toBe(0);
    expect(waitingCount()).toBe(0);
  });
});
