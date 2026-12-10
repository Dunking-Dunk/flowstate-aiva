import type { PaymentModule, PaymentStart, PaymentState } from "@/core/providers";
import { DemoPayment } from "./demo";
import { checkoutState, createCheckout, expireCheckout, isTestKey, type Fetcher, type StripeConfig } from "./stripe";

/**
 * How one counter takes money: "demo" (a button, no money), "stripe" (when STRIPE_SECRET_KEY is set) or "counter" (staff take it and mark the order).
 * The method is fixed when an order is confirmed and travels with it, so a setting changed in the middle of a visit does not change how that visit pays.
 */
export class Payments implements PaymentModule {
  constructor(
    private readonly method: "demo" | "stripe" | "counter" | "none",
    private readonly demo: DemoPayment = new DemoPayment(),
    private readonly stripe: StripeConfig | null = null,
    private readonly returnUrl: string = "",
    private readonly fetcher: Fetcher = fetch,
  ) {}

  async createQr(order: { orderId: string; total: number }): Promise<PaymentStart> {
    if (this.method === "none") return { method: "none", demo: false, qr: "" };
    if (!Number.isFinite(order.total) || order.total <= 0) throw new Error(`cannot charge ${order.total}`);
    if (this.method === "counter") return { method: "counter", demo: false, qr: "" };
    if (this.method === "stripe" && this.stripe) {
      try {
        const session = await createCheckout(this.stripe, { ...order, returnUrl: this.returnUrl }, this.fetcher);
        return { method: "stripe", demo: false, test: isTestKey(this.stripe.secretKey), qr: session.url, ref: session.ref };
      } catch (err) {
        // Down, a refused amount (Stripe has a smallest charge), a bad key: the customer can still pay a person.
        console.error("payment: Stripe could not start a payment:", (err as Error).message);
        return { method: "counter", demo: false, qr: "", fallback: true };
      }
    }
    return { ...(await this.demo.createQr(order)), method: "demo" };
  }

  async simulateSuccess(orderId: string): Promise<void> {
    await this.demo.simulateSuccess(orderId);
  }

  async status(ref: string): Promise<PaymentState> {
    if (!this.stripe) return "failed";
    try {
      return await checkoutState(this.stripe, ref, this.fetcher);
    } catch (err) {
      console.error("payment: Stripe status failed:", (err as Error).message);
      return "waiting"; // asked again shortly; never "paid" on a guess
    }
  }

  async cancel(ref: string): Promise<void> {
    if (this.stripe) await expireCheckout(this.stripe, ref, this.fetcher);
  }
}
