import { emailConfig, smsConfig, whatsappConfig } from "@/modules/notify/providers";
import { publicBase } from "@/modules/payment/receipts";
import { isTestKey, stripeConfig } from "@/modules/payment/stripe";

/** Which outside services this install has keys for. Names and states only, never a key. */
export interface Integrations {
  online: "demo" | "stripe_test" | "stripe_live";
  /** Stripe also tells us itself (needs STRIPE_WEBHOOK_SECRET), not only when the screen asks. */
  webhook: boolean;
  whatsapp: boolean;
  email: boolean;
  sms: boolean;
  /** PUBLIC_URL is set, so a customer's phone can open the receipt and come back from the payment page. */
  publicAddress: boolean;
}

export function integrations(env: Record<string, string | undefined> = process.env): Integrations {
  const stripe = stripeConfig(env);
  return {
    online: stripe ? (isTestKey(stripe.secretKey) ? "stripe_test" : "stripe_live") : "demo",
    webhook: !!stripe?.webhookSecret,
    whatsapp: !!whatsappConfig(env),
    email: !!emailConfig(env),
    sms: !!smsConfig(env),
    publicAddress: !!publicBase(env),
  };
}
