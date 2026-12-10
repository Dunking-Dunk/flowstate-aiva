import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import type { ReceiptPort } from "@/core/ports";
import type { PaymentState } from "@/core/providers";
import { TAP, emailTap, phoneTap } from "@/core/taps";
import { turnRecord } from "@/modules/analytics/conversations";
import { loadCatalog } from "@/modules/catalog/catalog";
import { ReceiptNotify, emailConfig, whatsappConfig } from "@/modules/notify/providers";
import { DemoPayment } from "@/modules/payment/demo";
import { Payments } from "@/modules/payment/payments";
import { publicBase, readReceipt, saveReceipt } from "@/modules/payment/receipts";
import { paidOrderFromWebhook, signedByStripe, stripeConfig, type Fetcher } from "@/modules/payment/stripe";

/** Real payments and receipts: each only with its keys, and "paid" only when the provider or staff say so. No test reaches a real service. */
const KEY = { secretKey: "sk_test_x", webhookSecret: "whsec_x" };

/** A stand-in for Stripe, Meta and Resend: it records what was asked and answers as told. */
function fake(state: () => PaymentState = () => "waiting", fails: () => boolean = () => false) {
  const calls: { url: string; method: string; body: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", body: String(init?.body ?? "") });
    if (fails()) return new Response(JSON.stringify({ error: { message: "no" } }), { status: 400 });
    if (url.endsWith("/checkout/sessions")) return Response.json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    if (url.includes("/checkout/sessions/")) return Response.json(state() === "paid" ? { status: "complete", payment_status: "paid" } : { status: state() === "expired" ? "expired" : "open", payment_status: "unpaid" });
    return Response.json({ ok: true });
  };
  return { calls, fetcher };
}

function counter(method: "demo" | "stripe" | "counter", stripe: ReturnType<typeof fake>, opts: { receipts?: ReceiptPort } = {}) {
  const ports = { ...createMockPorts(), catalog: loadCatalog("home-appliances"), payment: new Payments(method, new DemoPayment(), KEY, "http://x/pay/done", stripe.fetcher), ...(opts.receipts ? { receipts: opts.receipts } : {}) };
  const h = createHarness(createEngine({ ports, defaultPack: "home-appliances", upsell: false }).handleTurn, { lang: "en" });
  const confirm = async () => {
    await h.say("I need a mixer grinder");
    await h.handle({ source: "typed", ui: { action: "add", id: "mixer-zest-750" } });
    return h.handle({ source: "tap", tap: { kind: "button", value: TAP.yes } });
  };
  const tap = (value: string) => h.handle({ source: "tap", tap: { kind: "button", value } });
  const check = () => h.handle({ source: "tap", system: "payment_check" });
  return { h, ports, confirm, tap, check };
}

const events = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

describe("paying by phone", () => {
  it("shows Stripe's page as the code, for the exact total in paise", async () => {
    const stripe = fake();
    const { confirm } = counter("stripe", stripe);
    const paying = await confirm();
    expect(paying.view.state).toBe("PAY");
    expect(paying.view.paymentQr).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    expect(paying.view.pay).toEqual({ method: "stripe", test: true });
    expect(paying.reply.text).toContain("test");
    expect(new URLSearchParams(stripe.calls[0].body).get("line_items[0][price_data][unit_amount]")).toBe("499000");
  });

  it("is paid only when Stripe says so: not by the demo button, a sentence or an early check", async () => {
    let state: PaymentState = "waiting";
    const { h, confirm, tap, check } = counter("stripe", fake(() => state));
    await confirm();
    expect((await tap(TAP.paySuccess)).view.state).toBe("PAY");
    expect((await h.say("I have paid, it is done")).view.state).toBe("PAY");
    expect((await check()).view.state).toBe("PAY");
    state = "paid";
    const paid = await check();
    expect(paid.view.state).toBe("BILL");
    expect(events(paid)).toContain("payment.success");
  });

  it("closes the payment when the customer goes back, but never loses one already made", async () => {
    let state: PaymentState = "waiting";
    const stripe = fake(() => state);
    const first = counter("stripe", stripe);
    await first.confirm();
    expect((await first.tap(TAP.back)).view.state).toBe("CONFIRM");
    expect(stripe.calls.some((c) => c.url.endsWith("/cs_test_1/expire"))).toBe(true);

    const second = counter("stripe", fake(() => state));
    await second.confirm();
    state = "paid";
    expect((await second.tap(TAP.back)).view.state).toBe("BILL");
  });

  it("sends the customer to the counter when Stripe cannot take it", async () => {
    const { confirm } = counter("stripe", fake(undefined, () => true));
    const r = await confirm();
    expect(r.view.pay).toEqual({ method: "counter", fallback: true });
    expect(r.view.paymentQr).toBeUndefined();
  });

  it("records a payment that arrived just before the visit was dropped", async () => {
    let state: PaymentState = "waiting";
    const { h, confirm } = counter("stripe", fake(() => state));
    await confirm();
    state = "paid";
    expect(events(await h.handle({ source: "tap", system: "idle_30s" }))).toContain("payment.success");
  });

  it("believes a webhook only with Stripe's signature, and recent", () => {
    const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: { payment_status: "paid", metadata: { order_id: "AIVA-123456" } } } });
    const t = 1_700_000_000;
    const header = `t=${t},v1=${crypto.createHmac("sha256", "whsec_x").update(`${t}.${payload}`).digest("hex")}`;
    expect(signedByStripe(KEY, payload, header, t * 1000)).toBe(true);
    expect(paidOrderFromWebhook(payload)).toBe("AIVA-123456");
    expect(signedByStripe(KEY, payload + " ", header, t * 1000)).toBe(false);
    expect(signedByStripe(KEY, payload, header, (t + 600) * 1000)).toBe(false);
    expect(signedByStripe({ secretKey: "sk_test_x" }, payload, header, t * 1000)).toBe(false);
  });

  it("needs a real-looking key", () => {
    expect(stripeConfig({})).toBeNull();
    expect(stripeConfig({ STRIPE_SECRET_KEY: "pk_test_abc" })).toBeNull();
    expect(stripeConfig({ STRIPE_SECRET_KEY: "sk_test_abc" })?.secretKey).toBe("sk_test_abc");
  });
});

describe("paying at the counter", () => {
  it("shows an order number, takes no payment, and says the money is still to be taken", async () => {
    const { confirm, tap } = counter("counter", fake());
    const paying = await confirm();
    expect(paying.view.pay).toEqual({ method: "counter" });
    expect(paying.reply.text).toContain("AIVA-");
    const done = await tap(TAP.atCounter);
    expect(done.view.state).toBe("BILL");
    expect(done.view.receipt?.unpaid).toBe(true);
    expect(events(done)).not.toContain("payment.success");
  });
});

describe("receipts", () => {
  const receipts = (channels: { whatsapp: boolean; email: boolean }): ReceiptPort => ({ channels: () => channels, save: async () => "https://shop.example/r/abc" });
  const bill = async (channels: { whatsapp: boolean; email: boolean }, send: ReceiptNotify) => {
    const c = counter("demo", fake(), { receipts: receipts(channels) });
    c.ports.notify = send as never;
    await c.confirm();
    return { ...c, shown: await c.tap(TAP.paySuccess) };
  };

  it("is configured only when every value it needs is there", () => {
    expect(whatsappConfig({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" })).toBeNull();
    expect(whatsappConfig({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_TEMPLATE: "receipt" })?.language).toBe("en");
    expect(emailConfig({ RESEND_API_KEY: "re_x" })).toBeNull();
    expect(emailConfig({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.in" })).not.toBeNull();
  });

  it("sends a WhatsApp template and an email, each to its own service", async () => {
    const out = fake();
    const notify = new ReceiptNotify({ token: "t", phoneNumberId: "123", template: "receipt", language: "en" }, { apiKey: "re_x", from: "a@b.in" }, out.fetcher);
    expect(await notify.send("whatsapp", "9876543210", { orderId: "AIVA-1", total: 40, message: "two\nlines" })).toEqual({ simulated: false });
    expect(await notify.send("email", "someone@example.com", { orderId: "AIVA-1", total: 40 })).toEqual({ simulated: false });
    expect(out.calls[0].url).toContain("graph.facebook.com");
    expect(out.calls[0].body).toContain("919876543210");
    expect(out.calls[0].body).not.toContain("\\n");
    expect(out.calls[1].url).toBe("https://api.resend.com/emails");
    expect(await new ReceiptNotify().send("email", "someone@example.com", { orderId: "AIVA-1", total: 40 })).toEqual({ simulated: true });
  });

  it("emails the receipt when email is set up, and keeps the address out of what is written down", async () => {
    const out = fake();
    const { h, shown, tap } = await bill({ whatsapp: false, email: true }, new ReceiptNotify(null, { apiKey: "re_x", from: "a@b.in" }, out.fetcher));
    expect(shown.view.receipt).toMatchObject({ email: true, url: "https://shop.example/r/abc" });
    const sent = await tap(emailTap("Someone@Example.com"));
    expect(sent.events).toContainEqual({ type: "bill.sent", channel: "email", simulated: false });
    expect(out.calls[0].body).toContain("someone@example.com");
    const written = JSON.stringify(turnRecord({ sessionId: h.sessionId, lang: "en", source: "tap", tap: { kind: "button", value: emailTap("someone@example.com") } }, sent, "home-appliances"));
    expect(written).not.toContain("someone@");
  });

  it("ignores an email address where email is not set up, or that is not one", async () => {
    const { tap } = await bill({ whatsapp: false, email: false }, new ReceiptNotify());
    expect((await tap(emailTap("someone@example.com"))).view.state).toBe("BILL");
    const on = await bill({ whatsapp: false, email: true }, new ReceiptNotify());
    expect((await on.tap(emailTap("not an address"))).view.state).toBe("BILL");
  });

  it("says so, and stays, when a real send fails", async () => {
    const { tap } = await bill({ whatsapp: true, email: false }, new ReceiptNotify({ token: "t", phoneNumberId: "123", template: "r", language: "en" }, null, fake(undefined, () => true).fetcher));
    const r = await tap(phoneTap("9876543210"));
    expect(r.view.state).toBe("BILL");
    expect(r.view.receipt?.failed).toBe(true);
    expect(events(r)).not.toContain("bill.sent");
  });

  it("gives a receipt page only at an address a phone can open, and for a week", async () => {
    expect(publicBase({})).toBeNull();
    expect(publicBase({ PUBLIC_URL: "http://localhost:3000" })).toBeNull();
    expect(publicBase({ PUBLIC_URL: "https://shop.example/path" })).toBe("https://shop.example");
    const url = saveReceipt({ orderId: "AIVA-1", lines: [], total: 40, unpaid: false, createdAt: 1_000 }, "https://shop.example");
    const token = url.split("/r/")[1];
    expect((await readReceipt(token, 2_000))?.orderId).toBe("AIVA-1");
    expect(await readReceipt(token, 1_000 + 8 * 86_400_000)).toBeNull();
    expect(await readReceipt("x".repeat(24), 2_000)).toBeNull();
  });
});
