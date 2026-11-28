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

export interface Ports {
  catalog: CatalogPort;
  payment: PaymentPort;
  notify: NotifyPort;
  sessions: SessionStore;
}
