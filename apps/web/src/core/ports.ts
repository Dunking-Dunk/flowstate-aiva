import type { CompareTable, Session } from "./types";
import type { NotificationModule, PaymentModule } from "./providers";

/**
 * PORTS: what the brain (Part 1) needs from the platform (Part 3).
 * The brain receives implementations by injection and never imports platform code,
 * so each side can be built and tested alone with its own mocks.
 * Changing this file needs a message to the other owners before merging.
 */

export interface CatalogItem {
  id: string;
  label: string;
  price: number; // INR. The ONLY source of prices, fares and specs.
  attrs: Record<string, string | number | boolean>;
}

export interface CatalogPort {
  search(q: {
    text?: string;
    filters?: Record<string, string | number | boolean>;
    limit?: number;
  }): Promise<CatalogItem[]>;
  get(id: string): Promise<CatalogItem | null>;
  compare(ids: string[]): Promise<CompareTable>;
}

export interface SessionStore {
  get(id: string): Promise<Session | null>;
  set(session: Session): Promise<void>;
  delete(id: string): Promise<void>; // used by the 30 s reset to wipe data
}

/** Payment and notification ports reuse the module interfaces in providers.ts. */
export type PaymentPort = PaymentModule;
export type NotifyPort = NotificationModule;

/** Where a receipt can be sent for real, and an address to read it at. */
export interface ReceiptPort {
  /** false: this counter takes no phone numbers. */
  phone?: boolean;
  channels(): { whatsapp: boolean; email: boolean };
  /** Keeps the receipt and gives its address; undefined when a customer's phone could not reach it. */
  save(receipt: { orderId: string; lines: { label: string; qty: number; unitPrice: number }[]; total: number; unpaid: boolean; free?: boolean }): Promise<string | undefined>;
}

export interface Ports {
  receipts?: ReceiptPort;
  catalog: CatalogPort;
  payment: PaymentPort;
  notify: NotifyPort;
  sessions: SessionStore;
}
