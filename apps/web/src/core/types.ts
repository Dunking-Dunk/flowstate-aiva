/**
 * SHARED CONTRACT. All three parts depend on this file.
 * Changing it needs a message to the other two members before merging.
 * (PLAN.md section 5.6 and 13a "plug points")
 */

export type LangCode = "en" | "hi" | "hinglish" | "ta" | "thanglish";

export type FlowState =
  | "IDLE"
  | "DISCOVER"
  | "BROWSE"
  | "COMPARE"
  | "SEATS" // choosing seats for a show (cinema)
  | "UPSELL"
  | "CONFIRM"
  | "PAY"
  | "BILL"
  | "END";

export type InputSource = "voice" | "typed" | "tap";

export interface SlotValue<T = unknown> {
  value: T;
  confidence: number; // 0..1
  source: InputSource;
  confirmed: boolean; // critical slots must be confirmed by voice AND on screen
}

export interface CartLine {
  id: string;
  label: string;
  unitPrice: number; // INR, from the catalog only
  qty: number;
  /** Which line this is, when the same product can be in the order twice (large and small). Missing means the id. */
  key?: string;
  picture?: string;
  /** The seats of a show this line pays for ("C4", "C5"). */
  seats?: string[];
}

/** The seat map of one show. Rows are lettered from the screen (A) backwards. */
export interface SeatView {
  title: string;
  hall?: string;
  /** The show times to choose from; `tomorrow` when today's has started. */
  shows: { time: string; label: string; tomorrow: boolean; selected: boolean }[];
  rows: number;
  cols: number;
  /** Held or sold to somebody else. */
  taken: string[];
  mine: string[];
  /** How many tickets, so how many seats to pick, and the most one visit may buy. */
  need: number;
  max: number;
}

export interface Session {
  id: string;
  pack: string;
  /** The shop and counter this conversation belongs to. Set by the server from the kiosk's identity, never taken from a browser; missing means the default shop. */
  shopId?: string;
  kioskId?: string;
  lang: LangCode;
  state: FlowState;
  slots: Record<string, SlotValue>;
  cart: CartLine[];
  questionsAsked: number;
  misses: number;
  upsellShown: boolean;
  startedAt: number;
  lastActivity: number;
  /**
   * Room for per-session state the brain needs that is not part of the shared contract (for example the
   * chosen item or the staff flag). Stores must persist it as-is and never read it; only the brain does.
   */
  meta?: Record<string, unknown>;
}

/** What the customer sends to the engine for one turn. */
export interface TurnInput {
  sessionId: string;
  /** Set by the server (from the kiosk's device token), never by the request body: a new session starts in this shop. */
  shopId?: string;
  kioskId?: string;
  lang: LangCode;
  /** What the customer picked on the welcome screen of a counter that does two things. Only used to start a visit, and only a pack the counter offers. */
  pack?: string;
  source: InputSource;
  text?: string; // speech transcript or typed text
  sttConfidence?: number; // may be missing or unreliable in some browsers
  tap?: { kind: "option" | "chip" | "button"; value: string };
  partial?: boolean; // true for speech.partial (drives live BROWSE search)
  noLlm?: boolean; // true when the live agent has already asked its model: the engine does not ask a second one (a slow, duplicate call)
  /** An action from the voice assistant: it shows the customer what they asked for. The same things a tap or a question can do, never payment. */
  ui?: UiAction;
  /** Idle-timer events sent by the screen (Part 2); the brain decides the reply (Part 1). */
  system?: "idle_8s" | "idle_30s" | "greet" | "payment_check"; // "payment_check": ask the provider whether the order was paid // "greet": the camera saw someone stop at the kiosk (see docs/EXTENSION-PLAN.md section 6)
}

export type UiAction =
  | { action: "list"; kind?: "main" | "stations" | "extras"; filters?: { size?: number; maxPrice?: number; brand?: string; panel?: string; line?: string; text?: string; category?: string; ids?: string[] } } // the catalogue (or the stations, or the extras), all of it or a subset
  | { action: "compare"; ids: string[] } // two to four, side by side
  | { action: "focus"; id: string } // one item on its own
  | { action: "back" } // from a comparison back to the list
  | { action: "add"; id: string; qty?: number } // choose it (the engine then offers the add-on and asks to confirm, as for a tap); a station sets the destination
  | { action: "extra"; id: string } // add an extra (an accessory, a return upgrade) to what was chosen
  | { action: "remove"; id: string } // an order of several products: take this one out
  | { action: "quantity"; id: string; qty: number } // how many of a product already in the order
  | { action: "checkout" } // an order of several products: nothing more to add, ask to confirm
  | { action: "set"; slots: Record<string, string | number> }; // details the customer gave (size, budget, use): checked like anything they say

export interface Card {
  id: string;
  title: string;
  subtitle?: string;
  price?: number; // from the catalog only
  badges?: string[];
  picture?: string;
  /** What the shop wrote about the product, sent when it is the one product on screen. */
  points?: string[];
  description?: string;
  goodFor?: string;
}

export interface Chip {
  slot: string;
  label: string;
  value: string;
  confirmed: boolean;
}

export interface Option {
  id: string;
  label: string;
}

export interface CompareTable {
  columns: string[];
  rows: { label: string; values: string[] }[];
  reason?: string;
}

/** Everything the UI needs to render. The UI holds no business logic. */
export interface ViewModel {
  state: FlowState;
  cards: Card[]; // up to 3
  chips: Chip[];
  cart: CartLine[];
  total: number;
  /** The order takes more than one product: the screen offers to add more, change a quantity or remove a line. */
  several?: boolean;
  options?: Option[]; // tappable options after 2 misses
  ask?: Option[]; // the answers that fit the question being asked now (the budget steps, the kinds on offer), to tap instead of saying
  compare?: CompareTable;
  seats?: SeatView;
  banner?: "reprompt" | "reset_soon" | "staff_requested" | "demo_payment";
  paymentQr?: string; // a demo string that cannot take money, or the payment page's address (see `pay`)
  /** How this order is paid, while it is being paid. Missing means the demo. */
  pay?: { method: "demo" | "stripe" | "counter" | "none"; test?: boolean; fallback?: boolean };
  /** On the receipt screen: which ways of sending it are there, and whether the money is still to be taken. */
  receipt?: { whatsapp: boolean; email: boolean; sms?: boolean; autoPrint?: boolean; unpaid?: boolean; url?: string; failed?: boolean; noPhone?: boolean; free?: boolean };
  /** How to get somewhere by metro, drawn as a card. Added by the voice assistant from the metro data; the engine never makes one. */
  route?: RouteCard;
}

export interface RouteCard {
  from: string;
  to: string;
  fare: number;
  steps: { line: string; text: string }[];
}

export type BusEvent =
  | { type: "speech.partial"; text: string }
  | { type: "speech.not_understood" }
  | { type: "slot.filled"; slot: string; value: unknown }
  | { type: "slot.corrected"; slot: string; from: unknown; to: unknown }
  | { type: "cart.updated"; total: number; lines: number }
  | { type: "recovery.options_shown"; slot: string }
  | { type: "handoff.requested" }
  | { type: "order.created"; orderId: string; total: number }
  | { type: "payment.success"; orderId: string }
  | { type: "bill.sent"; channel: "whatsapp" | "email" | "sms"; simulated: boolean }
  | { type: "session.closed"; reason: "completed" | "timeout" | "restart" | "staff" }
  /** A keyed module (the LLM, a voice provider) failed and the keyless path answered instead. */
  | { type: "module.degraded"; module: string; reason: string };

/** Every event on the bus carries this envelope (added by the bus, not the sender). */
export type BusEnvelope = BusEvent & {
  sessionId: string;
  ts: number;
  pack: string;
  lang: LangCode;
  shopId?: string;
  kioskId?: string;
};

export interface TurnResult {
  sessionId: string;
  reply: { text: string; lang: LangCode }; // at most 2 sentences
  view: ViewModel;
  events: BusEvent[];
}
