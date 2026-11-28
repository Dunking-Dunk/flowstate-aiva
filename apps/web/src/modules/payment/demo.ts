import type { PaymentModule } from "@/core/providers";

/**
 * Demo payment (task 2.7). The QR holds plain text, not a UPI link, so no phone can ever
 * start a real payment from it.
 */
export class DemoPayment implements PaymentModule {
  private paid = new Set<string>();

  async createQr(order: { orderId: string; total: number }): Promise<{ qr: string; demo: true }> {
    if (!Number.isFinite(order.total) || order.total <= 0) throw new Error(`cannot charge ${order.total}`);
    return { qr: `DEMO-NOT-PAYABLE:${order.orderId}:${order.total}`, demo: true };
  }

  async simulateSuccess(orderId: string): Promise<void> {
    this.paid.add(orderId);
    if (this.paid.size > 500) this.paid.delete(this.paid.values().next().value!);
  }

  isPaid(orderId: string): boolean {
    return this.paid.has(orderId);
  }
}
