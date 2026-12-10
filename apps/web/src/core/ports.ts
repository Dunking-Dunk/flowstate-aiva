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
  channels(): { whatsapp: boolean; email: boolean; sms?: boolean };
  /** The receipt prints by itself when it appears. */
  autoPrint?: boolean;
  /** Keeps the receipt and gives its address; undefined when a customer's phone could not reach it. */
  save(receipt: { orderId: string; lines: { label: string; qty: number; unitPrice: number }[]; total: number; unpaid: boolean; free?: boolean }): Promise<string | undefined>;
}

/** Seats of shows. A seat is one customer's at a time: held while they decide, booked to their order, then sold. `show` names one screening. */
export interface SeatPort {
  /** Seats that are somebody else's now. */
  taken(show: string, sessionId: string): Promise<string[]>;
  /** Makes exactly these seats this visit's until `until` (and gives up any others it held). All or nothing. */
  hold(sessionId: string, show: string, seats: string[], until: number): Promise<boolean>;
  /** The visit's held seats now belong to this order, until it is paid or `until` passes. */
  book(sessionId: string, orderId: string, until: number): Promise<void>;
  /** Paid: nobody else gets them. */
  sell(orderId: string): Promise<void>;
  /** The customer stepped back from paying: held again, not part of an order. */
  unbook(orderId: string): Promise<void>;
  /** Gives up what is held and not part of an order. */
  release(sessionId: string): Promise<void>;
}

export interface Ports {
  seats?: SeatPort;
  receipts?: ReceiptPort;
  catalog: CatalogPort;
  payment: PaymentPort;
  notify: NotifyPort;
  sessions: SessionStore;
}
