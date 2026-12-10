import type { NotificationModule } from "@/core/providers";

/**
 * Simulated WhatsApp and email (task 2.7). Nothing is sent, and the number or address is
 * neither stored nor logged.
 */
export class SimulatedNotify implements NotificationModule {
  async send(
    _channel: "whatsapp" | "email" | "sms",
    _to: string,
    _payload: { orderId: string; total: number; message?: string },
  ): Promise<{ simulated: true }> {
    return { simulated: true };
  }
}
