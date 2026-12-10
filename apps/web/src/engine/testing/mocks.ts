import type {
  CatalogItem,
  CatalogPort,
  NotifyPort,
  PaymentPort,
  Ports,
  SessionStore,
} from "@/core/ports";
import type { CompareTable, Session } from "@/core/types";

/**
 * In-memory mocks of every port (PLAN task 1.0). The brain (Part 1) is built and tested
 * against these, so it never waits for Part 3's real catalog, payment, notify or session
 * store. Everything here is invented demo data.
 */

export class InMemorySessionStore implements SessionStore {
  private sessions = new Map<string, Session>();
  async get(id: string): Promise<Session | null> {
    const s = this.sessions.get(id);
    return s ? structuredClone(s) : null; // copies, like a real store
  }
  async set(session: Session): Promise<void> {
    this.sessions.set(session.id, structuredClone(session));
  }
  async delete(id: string): Promise<void> {
    this.sessions.delete(id);
  }
  /** Test helper. */
  get size(): number {
    return this.sessions.size;
  }
}

/** A tiny catalog for both Phase 1 packs. Real data comes from Part 3 (`packs/vertical/<id>/catalog.json`). */
export const MOCK_ITEMS: CatalogItem[] = [
  { id: "single", label: "Single journey", price: 40, attrs: { pack: "ticketing", kind: "fare" } },
  { id: "return", label: "Return journey", price: 75, attrs: { pack: "ticketing", kind: "fare" } },
  { id: "daypass", label: "Day pass", price: 120, attrs: { pack: "ticketing", kind: "fare" } },
  { id: "addon_return", label: "Make it a return", price: 35, attrs: { pack: "ticketing", kind: "addon" } },
  { id: "nova50", label: "Nova 50", price: 48000, attrs: { pack: "tv-retail", kind: "tv", size: 50, panel: "QLED", hz: 120 } },
  { id: "vista50", label: "Vista 50", price: 42000, attrs: { pack: "tv-retail", kind: "tv", size: 50, panel: "LED", hz: 60 } },
  { id: "nova55", label: "Nova 55", price: 49500, attrs: { pack: "tv-retail", kind: "tv", size: 55, panel: "QLED", hz: 120 } },
  { id: "aura55", label: "Aura 55", price: 46000, attrs: { pack: "tv-retail", kind: "tv", size: 55, panel: "LED", hz: 60 } },
  { id: "addon_mount", label: "Add a wall mount", price: 1499, attrs: { pack: "tv-retail", kind: "addon" } },
];

export class MockCatalog implements CatalogPort {
  constructor(private items: CatalogItem[] = MOCK_ITEMS) {}

  /** `filters.maxPrice` keeps items at or under that price; other filters must equal the item's attrs. */
  async search(q: {
    text?: string;
    filters?: Record<string, string | number | boolean>;
    limit?: number;
  }): Promise<CatalogItem[]> {
    const text = q.text?.toLowerCase().trim();
    const { maxPrice, ...attrFilters } = q.filters ?? {};
    return this.items
      .filter((i) => !text || i.label.toLowerCase().includes(text))
      .filter((i) => typeof maxPrice !== "number" || i.price <= maxPrice)
      .filter((i) => Object.entries(attrFilters).every(([k, v]) => i.attrs[k] === v))
      .slice(0, q.limit ?? 3);
  }

  async get(id: string): Promise<CatalogItem | null> {
    return this.items.find((i) => i.id === id) ?? null;
  }

  async compare(ids: string[]): Promise<CompareTable> {
    const found = (await Promise.all(ids.map((id) => this.get(id)))).filter((i): i is CatalogItem => i !== null);
    // `pack` and `kind` are internal tags, not something to show a customer.
    const attrKeys = [...new Set(found.flatMap((i) => Object.keys(i.attrs)))].filter((k) => k !== "pack" && k !== "kind");
    return {
      columns: found.map((i) => i.label),
      rows: [
        { label: "Price", values: found.map((i) => `₹${i.price.toLocaleString("en-IN")}`) },
        ...attrKeys.map((k) => ({ label: k, values: found.map((i) => String(i.attrs[k] ?? "-")) })),
      ],
    };
  }
}

export class MockPayment implements PaymentPort {
  created: { orderId: string; total: number }[] = [];
  paid: string[] = [];
  async createQr(order: { orderId: string; total: number }) {
    this.created.push(order);
    return { qr: `DEMO-UPI-NOT-PAYABLE:${order.orderId}:${order.total}`, demo: true as const };
  }
  async simulateSuccess(orderId: string): Promise<void> {
    this.paid.push(orderId);
  }
}

export class MockNotify implements NotifyPort {
  sent: { channel: "whatsapp" | "email" | "sms"; to: string; payload: { orderId: string; total: number; message?: string } }[] = [];
  async send(channel: "whatsapp" | "email" | "sms", to: string, payload: { orderId: string; total: number }) {
    this.sent.push({ channel, to, payload });
    return { simulated: true as const };
  }
}

export interface MockPorts extends Ports {
  catalog: MockCatalog;
  payment: MockPayment;
  notify: MockNotify;
  sessions: InMemorySessionStore;
}

export function createMockPorts(items?: CatalogItem[]): MockPorts {
  return {
    catalog: new MockCatalog(items),
    payment: new MockPayment(),
    notify: new MockNotify(),
    sessions: new InMemorySessionStore(),
  };
}
