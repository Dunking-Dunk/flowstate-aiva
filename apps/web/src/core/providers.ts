import type { LangCode, FlowState } from "./types";

/**
 * Provider interfaces. Every one has a KEYLESS default adapter; keyed adapters
 * (Sarvam, LLM) report "key_not_set" instead of failing, and the UI falls back.
 * (PLAN.md section 5.3)
 */
export type Availability = true | false | "key_not_set";

export interface SttResult {
  text: string;
  confidence?: number;
}

export interface STTProvider {
  id: string;
  available(): Promise<Availability>;
  start(opts: {
    lang: LangCode;
    onPartial(text: string): void;
    onFinal(result: SttResult): void;
  }): void;
  stop(): void;
}

export interface Prosody {
  rate?: number; // from emotion: confused -> slower
  pitch?: number;
}

export interface TTSProvider {
  id: string;
  available(): Promise<Availability>;
  speak(
    text: string,
    opts: { lang: LangCode; prosody?: Prosody },
  ): Promise<{ audio?: Blob }>;
}

export interface LLMProvider {
  id: string;
  available(): Promise<Availability>;
  /** Understanding only. Never produces prices, fares or specs (those come from the catalog). */
  extractSlots(input: {
    text: string;
    lang: LangCode;
    state: FlowState;
    slotNames: string[];
  }): Promise<{ slots: Record<string, unknown>; confidence: number }>;
}

export type Expression = "listening" | "speaking" | "sorry" | "happy" | "neutral";

export interface AvatarModule {
  id: string;
  setExpression(e: Expression): void;
  setSpeaking(on: boolean, level?: number): void;
}

/** "demo": a button, no money. "stripe": paid on the customer's phone. "counter": staff take the money and mark the order. "none": nothing is paid. */
export type PayMethod = "demo" | "stripe" | "counter" | "none";
export type PaymentState = "waiting" | "paid" | "failed" | "expired";

export interface PaymentStart {
  /** What the screen shows as a code: a demo string that cannot take money, or the payment page's address. */
  qr: string;
  demo: boolean;
  /** Missing means "demo". */
  method?: PayMethod;
  /** The provider's name for this payment. */
  ref?: string;
  /** The provider's test keys: no money moves. */
  test?: boolean;
  /** The online payment could not be started, so the customer is sent to the counter. */
  fallback?: boolean;
}

export interface PaymentModule {
  createQr(order: { orderId: string; total: number }): Promise<PaymentStart>;
  /** The demo method only. */
  simulateSuccess(orderId: string): Promise<void>;
  /** What the provider says about a payment. Only this (or the provider's signed webhook) ever means "paid". */
  status?(ref: string): Promise<PaymentState>;
  /** Nobody should pay this any more. */
  cancel?(ref: string): Promise<void>;
}

export interface NotificationModule {
  send(
    channel: "whatsapp" | "email" | "sms",
    to: string,
    payload: { orderId: string; total: number; message?: string; messageId?: string; subject?: string },
  ): Promise<{ simulated: boolean; queued?: boolean }>; // throws when a real send fails
}
