import type { NotificationModule } from "@/core/providers";
import type { Fetcher } from "@/modules/payment/stripe";

/**
 * Real receipts, each only when its keys are set. WhatsApp goes through Meta's Cloud API with an approved message template (a business cannot send free text
 * to someone who has not written first). Email goes through Resend. The number or address is used for the one message and kept nowhere.
 */
type Env = Record<string, string | undefined>;

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  template: string;
  language: string;
}

export interface EmailConfig {
  apiKey: string;
  from: string;
}

export function whatsappConfig(env: Env = process.env): WhatsAppConfig | null {
  const token = env.WHATSAPP_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const template = env.WHATSAPP_TEMPLATE?.trim();
  return token && phoneNumberId && template && /^\d+$/.test(phoneNumberId) ? { token, phoneNumberId, template, language: env.WHATSAPP_TEMPLATE_LANG?.trim() || "en" } : null;
}

export function emailConfig(env: Env = process.env): EmailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

/** A template parameter may not hold new lines, tabs or runs of spaces. */
const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, "; ").replace(/\s{2,}/g, " ").trim().slice(0, 900);

/** The customer is standing there for the first try, so it is short: what does not go through now is tried again later. */
const SEND_TIMEOUT_MS = 4000;

async function post(fetcher: Fetcher, url: string, token: string, body: unknown, who: string, headers: Record<string, string> = {}): Promise<void> {
  const res = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  // The answer may repeat the number or address: only the status is kept, and it says whether another try can help.
  if (!res.ok) throw Object.assign(new Error(`${who} ${res.status}`), { status: res.status });
}

export class ReceiptNotify implements NotificationModule {
  constructor(
    private readonly whatsapp: WhatsAppConfig | null = null,
    private readonly email: EmailConfig | null = null,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  /** The template's three places: {{1}} the order number, {{2}} the total, {{3}} what was bought. */
  async send(channel: "whatsapp" | "email", to: string, payload: { orderId: string; total: number; message?: string; messageId?: string }): Promise<{ simulated: boolean }> {
    const message = payload.message ?? `Order ${payload.orderId}: Rs ${payload.total}`;
    if (channel === "whatsapp") {
      const w = this.whatsapp;
      if (!w) return { simulated: true };
      const text = (value: string) => ({ type: "text", text: oneLine(value) });
      await post(this.fetcher, `https://graph.facebook.com/v25.0/${w.phoneNumberId}/messages`, w.token, {
        messaging_product: "whatsapp",
        to: `91${to}`,
        type: "template",
        template: { name: w.template, language: { code: w.language }, components: [{ type: "body", parameters: [text(payload.orderId), text(`Rs ${payload.total.toLocaleString("en-IN")}`), text(message)] }] },
      }, "WhatsApp");
      return { simulated: false };
    }
    const e = this.email;
    if (!e) return { simulated: true };
    await post(this.fetcher, "https://api.resend.com/emails", e.apiKey, { from: e.from, to: [to], subject: `Your receipt ${payload.orderId}`, text: message }, "Email", payload.messageId ? { "Idempotency-Key": payload.messageId } : {}); // a retry after a lost answer does not send it twice
    return { simulated: false };
  }
}
