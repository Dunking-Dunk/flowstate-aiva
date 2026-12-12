import { describe, expect, it } from "vitest";
import { capturing, DataSettingsSchema } from "@/core/dataPolicy";
import { orderText } from "@/core/destinations";
import { contactOut, forgetWaiting, orderOut } from "@/core/orderOut";

describe("what the screen asks for", () => {
  it("nothing unless the shop asks, and only the known choices", () => {
    expect(capturing(undefined)).toBeUndefined();
    expect(capturing({ capture: { name: "off" } })).toBeUndefined();
    expect(capturing({ capture: { phone: "required" } })).toEqual({ name: "off", phone: "required" });
    expect(DataSettingsSchema.safeParse({ capture: { email: "ask" } }).success).toBe(false);
  });
});

describe("telling the shop who ordered", () => {
  const lines = [{ label: "Nova 55", qty: 1, unitPrice: 100 }];
  const order = { orderId: "AIVA-9", pack: "p", total: 100, lines };
  const customer = { name: "Asha", phone: "9876543210" };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const rig = () => {
    const sent: any[] = [];
    const deps = { send: (async (_h: unknown, p: unknown) => (sent.push(p), { ok: true, status: 200, body: "", truncated: false, ms: 1 })) as never, audit: () => {} };
    return { sent, deps };
  };
  it("follows an order already sent", async () => {
    forgetWaiting();
    const r = rig();
    contactOut({ shop: "s", order, customer, hook: { enabled: true, url: "https://x.example.com" }, deps: r.deps });
    await settle();
    expect(r.sent).toMatchObject([{ event: "order.contact", orderId: "AIVA-9", total: 100, customer }]);
    expect(orderText(r.sent[0])).toContain("Customer details for order AIVA-9\nName Asha\nPhone 9876543210");
  });
  it("goes with an order that is still waiting to be paid, and nothing goes before that", async () => {
    forgetWaiting();
    const r = rig();
    const hook = { enabled: true, url: "https://x.example.com", sendOn: "paid" as const };
    orderOut({ shop: "s", pack: "p", events: [{ type: "order.created", orderId: "AIVA-9", total: 100 }], lines, hook, deps: r.deps });
    contactOut({ shop: "s", order, customer, hook, deps: r.deps });
    await settle();
    expect(r.sent).toHaveLength(0);
    orderOut({ shop: "s", pack: "p", events: [{ type: "payment.success", orderId: "AIVA-9" }], lines: [], hook, deps: r.deps });
    await settle();
    expect(r.sent).toMatchObject([{ event: "order.paid", customer }]);
  });
});
