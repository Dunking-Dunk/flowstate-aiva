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

export interface PaymentModule {
  /** DEMO only. Returns a labelled string that cannot take money. */
  createQr(order: { orderId: string; total: number }): Promise<{ qr: string; demo: true }>;
  simulateSuccess(orderId: string): Promise<void>;
}

export interface NotificationModule {
  send(
    channel: "whatsapp" | "email",
    to: string,
    payload: { orderId: string; total: number; message?: string },
  ): Promise<{ simulated: true }>;
}
