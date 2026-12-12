import type { CatalogItem, Ports } from "@/core/ports";
import { TAP, emailFromTap, lineFromTap, phoneFromTap, type LineChange } from "@/core/taps";
import { digitsFromSpeech, indianMobile, readable, spoken } from "@/core/phone";
import type {
  BusEvent,
  Card,
  CartLine,
  CompareTable,
  FlowState,
  Option,
  Session,
  SeatView,
  SlotValue,
  TurnInput,
  TurnResult,
  ViewModel,
} from "@/core/types";
import { nextState } from "@/flow";
import { extractionToUpdates, type LlmNlu } from "@/modules/llm";
import {
  applySlotUpdates,
  findPhrases,
  loadLangData,
  missingRequired,
  normaliseText,
  tokenize,
  understand,
  type SlotUpdate,
  type Understanding,
} from "@/nlu";
import { comboIds, modifierDelta, modifierWords, sellingPoints, servedAt } from "@/modules/catalog/rules";
import { loadPack } from "./pack";
import { hasReply, inr, limitSentences, overlayPhrases, renderReply, replyLang } from "./replies";
import { chipsFor, displayValue, plainValue } from "./view";
import { bestSeats, clock12, hallOf, rowWish, seatsInText, showInText, showKey, showTimes, upcomingShows, validSeat, type RowWish } from "./seats";

/**
 * The brain (PLAN 5.4, task 1.4): one function per turn. It understands what the customer said
 * (src/nlu), asks the pack's flow machine where to go next (src/flow), talks to the platform only
 * through ports (core/ports.ts), and answers with reply text from the pack's templates plus a view
 * model. It holds no pack-specific logic: names, prices, questions and steps all come from data.
 *
 * Rules it enforces: prices only from the catalog; at most `maxQuestions` questions; slots already
 * filled are never asked again; low confidence or ambiguity asks "did you mean?" and shows tappable
 * options (after two misses too); only a clear yes pays; one add-on, never repeated; staff handoff
 * from anywhere; replies of at most two sentences.
 */
export interface EngineOptions {
  ports: Ports;
  /** The pack every new session starts with (tenant.config.json `activePack`). */
  defaultPack: string;
  packsDir?: string;
  /** Lines this shop worded itself, by language then reply key (`agent.phrases`). A line that cannot be used (see overlayPhrases) is ignored. */
  phrases?: Record<string, Record<string, string>>;
  now?: () => number;
  /** The shop's time zone, for the hours an item is served (menu_from and menu_to). Default Asia/Kolkata. */
  timezone?: string;
  newOrderId?: () => string;
  /** Below this a slot value is not accepted without the customer confirming it. Default 0.7 (tenant `sttConfidence`). */
  confidenceThreshold?: number;
  /** Most questions asked before showing tappable choices. Default: the pack's flow.json. */
  maxQuestions?: number;
  /** Sets an item's price from the session (the Chennai Metro pack prices a ticket per pair of stations). Called for every item the engine reads. */
  priceItem?: (item: CatalogItem, ctx: { pack: string; slots: Record<string, SlotValue> }) => CatalogItem;
  /**
   * Price and quantity slots (`critical` in flow.json) said by voice below this score are confirmed
   * with a yes/no question right away, even though they pass the threshold. They are also read back
   * and confirmed again before paying. Default 0.9.
   */
  criticalConfidence?: number;
  /**
   * Optional language-model understanding (src/modules/llm). Null or missing means rules only, which is
   * the keyless default. Build it with `createLlmFromEnv()` from LLM_PROVIDER, LLM_API_KEY and LLM_MODEL.
   */
  llm?: LlmNlu | null;
  /** The order may hold several products. Missing means what the pack's flow.json says. */
  severalProducts?: boolean;
  /** Offer the pack's add-on after a choice. Default true. */
  upsell?: boolean;
  /** The stages of the sale as this counter has them (core/presets.ts). Missing: the catalogue type's own. */
  needs?: "ask" | "skip";
  cards?: number;
  compare?: boolean;
  /** Add-on offers in one visit; 0 or missing: as many as the catalogue type makes. */
  offers?: number;
  /** Pictures and the shop's words about a product on the screen. Default true. */
  pictures?: boolean;
}

export interface Engine {
  handleTurn(input: TurnInput): Promise<TurnResult>;
}

export function createEngine(opts: EngineOptions): Engine {
  return { handleTurn: (input) => runTurn(opts, input) };
}

/** One chosen product. `qty` and `mods` (size, milk) are kept per line only when the order holds several products. */
interface Line {
  id: string;
  perUnit: boolean;
  qty?: number;
  mods?: Record<string, string | number>;
}

const MAX_LINE_QTY = 20;
const lineKey = (l: Line) => [l.id, ...Object.entries(l.mods ?? {}).map(([k, v]) => `${k}=${v}`)].join("|");

/** Per-session brain state, kept in `session.meta.brain` (outside the shared contract). */
interface Brain {
  expecting?: string;
  optionsFor?: string;
  options?: Option[];
  /** `options` are the answers to the question just asked, not a recovery from a miss: they are shown as choices under the question. */
  asked?: boolean;
  cards: Card[];
  compare?: CompareTable;
  compareCards?: Card[];
  lines: Line[];
  /** How many add-ons have been offered in this visit. */
  offers?: number;
  /** Add-ons already offered in this visit: each is offered once. */
  offered?: string[];
  /** The line "make it two" means: the one added or changed last. */
  last?: string;
  offer?: { id: string; perUnit: boolean };
  offerCard?: Card;
  offerAsked: number;
  orderId?: string;
  /** A number heard or typed for the receipt, waiting for the customer's yes (a misheard digit would send it to a stranger). */
  pendingPhone?: string;
  qr?: string;
  /** How this order is being paid, fixed when it was confirmed. */
  pay?: { method: "demo" | "stripe" | "counter" | "none"; ref?: string; test?: boolean; fallback?: boolean };
  /** The money is still to be taken at the counter. */
  unpaid?: boolean;
  receiptUrl?: string;
  receiptFailed?: boolean;
  staff?: boolean;
  /** The screening being booked and the seats picked for it. */
  seats?: { item: string; time: string; date: string; tomorrow: boolean; picked: string[] };
  lastReply?: string;
  reprompt?: boolean;
  /** An open yes/no question about a value the engine was not sure of. */
  pending?: Pending;
  /** Other unsure values from the same sentence, asked about one at a time. */
  queue: Held[];
}

/** A value to ask about: "critical" (price, quantity: confirm even when likely right) or "low" (not sure). */
interface Held {
  update: SlotUpdate;
  kind: "critical" | "low";
}

interface Pending {
  slot: string;
  value: string | number;
  display: string;
  kind: "candidate" | "critical";
  update: SlotUpdate;
}

interface Ingest {
  accepted: SlotUpdate[];
  held: Held | null;
  rest: Held[];
  matched: boolean;
  /** Accepted because the customer confirmed it (tapped it or said a clear yes). */
  confirmed?: boolean;
}

const PRE_PAY: FlowState[] = ["DISCOVER", "BROWSE", "COMPARE", "SEATS", "UPSELL", "CONFIRM"];
/** How long picked seats stay the customer's: while they decide, and once ordered (longer to walk to the counter than to scan a code). */
const SEAT_HOLD_MS = 5 * 60_000;
const SEAT_PAY_MS = 15 * 60_000;
const SEAT_COUNTER_MS = 30 * 60_000;
const NUMERIC = new Set(["count", "number", "money"]);
/** Words that name nothing: "list all the movies" must not pick the film whose title starts with "The". */
const NOT_A_NAME = new Set(["the", "and", "for", "with", "all", "any", "you", "can", "our", "this", "that"]);

/** Chrome sometimes reports 0, or nothing, for a good result: treat anything outside (0, 1] as "not reported". */
/** "Go back" or "show me the options again": the customer wants the choices, not an answer to the question on screen. Same in every pack and language. */
const WANTS_BACK =
  /\b(go|take me|get me|bring me) back\b|\bback to (the )?(list|options|choices|start|menu|tickets)\b|\b(show|see|bring)( me)?( all)?( the)? (all|other|more)( the)? (options|choices|tickets|items|products)\b|\bchange (my |the )?(choice|selection|order|ticket)\b|\b(wapas|peeche|piche) (jao|chalo|le jao)\b|वापस (जाओ|चलो|ले चलो)|पीछे (जाओ|चलो)|திரும்பிப்? போ|பின்னால் போ|மீண்டும் தேர்வு/i;
export const wantsBack = (text: string | undefined): boolean => !!text && WANTS_BACK.test(text);

/** "List all the movies", "another film": the customer wants to see what is showing. `services/agent/shopper.py` has the same words. */
const WANTS_FILMS =
  /\b(list|show|see|tell me|what|which)\b[^.?!]*\b(movies|films)\b|\b(other|another|different) (movie|film)s?\b|\bchange (the |my )?(movie|film)\b|\b(all|sab|saari|sari|dusri|doosri|aur) (movies?|films?)\b|\b(movie|film)s? (list|dikhao|dikhaiye|badlo)\b|(सारी|सभी|दूसरी) ?(फिल्म|फ़िल्म|मूवी)|(फिल्म|फ़िल्म|मूवी)[ें]* ?(बदल|दिखा)|(வேறு|எல்லா|மற்ற) ?(படம்|படங்கள்)/i;
export const wantsFilms = (text: string | undefined): boolean => !!text && WANTS_FILMS.test(text);
/** The whole menu or list, at any counter. */
const WANTS_MENU = /\b(list|show)( me)?( all)?( the| your)? ((all|other|more) )?(menu|products|items)\b|\b(menu|list) (dikhao|dikhaiye)\b/i;
const wantsChoices = (text: string | undefined): boolean => wantsBack(text) || wantsFilms(text) || (!!text && WANTS_MENU.test(text));
/** "Change my seats", "a different time": back to the seat map from the offer or the review. */
const WANTS_SEATS = /\b(change|different|other|another)( the| my)? (seats?|time|show ?time|timing)\b|\b(seat|time) (change|badlo|badal)|सीट बदल|சீட் மாற்று/i;
/** A question about a film ("how long is Chola Moon?") is not choosing it. */
const ASKS_ABOUT = /\b(how|what|when|why|which|better|long|rating|story)\b|\bis (it|this|that)\b/i;
/** Steps with something already chosen. None of them may hold the customer there. */
const CHOSEN: FlowState[] = ["SEATS", "UPSELL", "CONFIRM", "PAY"];

const knownConfidence = (c: number | undefined): number | undefined =>
  typeof c === "number" && Number.isFinite(c) && c > 0 && c <= 1 ? c : undefined;

async function runTurn(opts: EngineOptions, input: TurnInput): Promise<TurnResult> {
  const { ports } = opts;
  const threshold = opts.confidenceThreshold ?? 0.7;
  const criticalThreshold = opts.criticalConfidence ?? 0.9;
  const now = opts.now ?? Date.now;
  const pack = loadPack(opts.defaultPack, opts.packsDir);
  const { flow, machine, slots: specs, upsell } = pack;
  const replies = overlayPhrases(pack.replies, opts.phrases);
  const lang = input.lang;
  const data = loadLangData(lang, opts.packsDir);
  const events: BusEvent[] = [];

  const newSession = (): Session => ({
    id: input.sessionId, pack: pack.id, lang, state: flow.initial as FlowState, slots: {}, cart: [],
    questionsAsked: 0, misses: 0, upsellShown: false, startedAt: now(), lastActivity: now(),
    ...(input.shopId ? { shopId: input.shopId } : {}), ...(input.kioskId ? { kioskId: input.kioskId } : {}),
  });

  let s = await ports.sessions.get(input.sessionId);
  if (!s || s.state === "END") s = newSession();
  s.lang = lang;
  const b: Brain = { cards: [], lines: [], offerAsked: 0, queue: [], ...((s.meta?.brain as Partial<Brain> | undefined) ?? {}) };
  // How this counter sells is fixed when the customer starts: a change in the admin reaches the next one.
  const selling = (s.meta?.selling as { several: boolean; upsell: boolean; pictures: boolean } | undefined) ?? {
    several: opts.severalProducts ?? flow.catalog.severalProducts, upsell: opts.upsell ?? true, pictures: opts.pictures ?? true,
  };
  s.meta = { ...s.meta, selling };
  const several = selling.several;
  const stages = (s.meta?.stages as { needs: "ask" | "skip"; cards: number; compare: boolean; offers: number } | undefined) ?? { needs: opts.needs ?? "ask", cards: opts.cards ?? flow.catalog.maxCards, compare: opts.compare ?? true, offers: opts.offers ?? 0 };
  s.meta = { ...s.meta, stages };
  // Showing products without asking first works where a shelf makes sense without answers: a catalogue that sells several things (never a ticket's destination).
  const slotSpecs = stages.needs === "skip" && flow.catalog.severalProducts
    ? Object.fromEntries(Object.entries(flow.slots).map(([name, def]) => [name, name === flow.catalog.quantityFrom ? def : { ...def, required: false }]))
    : flow.slots;
  const startedIn = s.state; // a reset moves the state before the visit is closed

  // The catalog as THIS session sees it: a pack may price an item for the customer's situation (the Chennai Metro pack prices a ticket per pair of
  // stations, opts.priceItem). `s.slots` is read when called, so the price follows what the customer has chosen so far.
  // What the customer chose for each detail the item prices (size, milk): the catalog's own `mod_<slot>_<option>` keys say what each option adds.
  const chosen = (): Record<string, string | number> => Object.fromEntries(Object.entries(s.slots).map(([k, v]) => [k, v.value as string | number]));
  const priceOf = (item: CatalogItem): CatalogItem => {
    const base = opts.priceItem ? opts.priceItem(item, { pack: pack.id, slots: s.slots }) : item;
    const delta = modifierDelta(base.attrs, chosen());
    return delta === 0 ? base : { ...base, price: Math.max(1, base.price + delta) };
  };
  // On the menu now: not sold out (the catalog port leaves those out), inside its hours, and for a combo, everything in it too.
  const timezone = opts.timezone ?? "Asia/Kolkata";
  const offered = async (item: CatalogItem): Promise<boolean> => {
    if (!servedAt(item.attrs, new Date(now()), timezone)) return false;
    for (const id of comboIds(item.attrs)) {
      const part = await ports.catalog.get(id);
      if (!part || !servedAt(part.attrs, new Date(now()), timezone)) return false;
    }
    return true;
  };
  const catalog = {
    search: async (q: Parameters<Ports["catalog"]["search"]>[0]) => {
      // Asked for everything, then cut, so an item that is not served now never takes a place from one that is.
      const all = await ports.catalog.search({ ...q, limit: 500 });
      const open: CatalogItem[] = [];
      for (const it of all) if (await offered(it)) open.push(it);
      return open.slice(0, Math.max(0, q.limit ?? 3)).map(priceOf);
    },
    get: async (id: string) => {
      const it = await ports.catalog.get(id);
      return it && (await offered(it)) ? priceOf(it) : null;
    },
    compare: (ids: string[]) => ports.catalog.compare(ids),
  };

  // --- helpers ---------------------------------------------------------------------------------
  // "1 tickets" reads badly: a template may have a `<key>_one` variant, used when the count is one. What is counted is what the sentence names:
  // `count` (things shown) where it says "{count}", else `n` (how many are wanted). Four films for one ticket are still four films.
  // Where a counter does not compare, the list is not introduced with "say compare the first two".
  const say = (name: string, vars: Record<string, string | number> = {}, key = name === "results" && !stages.compare ? "results_plain" : name) =>
    renderReply(replies, (replies[key]?.en?.includes("{count}") ? vars.count : vars.n) === 1 && hasReply(replies, `${key}_one`) ? `${key}_one` : key, lang, vars);
  const go = (event: string): boolean => {
    const next = nextState(machine, s.state, event);
    if (next === null) return false;
    s.state = next as FlowState;
    return true;
  };
  const total = () => s.cart.reduce((n, l) => n + l.unitPrice * l.qty, 0);
  const qtyOf = (slots: Record<string, SlotValue>) =>
    flow.catalog.quantityFrom ? Math.max(1, Number(slots[flow.catalog.quantityFrom]?.value ?? 1)) : 1;
  const slotVars = (slots: Record<string, SlotValue>): Record<string, string | number> => {
    const vars: Record<string, string | number> = { n: qtyOf(slots) };
    for (const [name, spec] of Object.entries(specs.slots)) {
      const v = slots[name]?.value;
      if (v !== undefined) vars[name] = plainValue(spec, v as string | number, lang);
    }
    return vars;
  };
  const when = (cond: Record<string, string[]> | undefined, slots: Record<string, SlotValue>) =>
    Object.entries(cond ?? {}).every(([slot, list]) => list.includes(String(slots[slot]?.value)));

  /** What the receipt screen needs, only when it differs from the plain demo (simulated WhatsApp, paid). */
  const receiptView = (): Pick<ViewModel, "receipt"> => {
    const channels = ports.receipts?.channels() ?? { whatsapp: false, email: false };
    const noPhone = ports.receipts?.phone === false;
    const free = b.pay?.method === "none";
    const autoPrint = ports.receipts?.autoPrint === true;
    if (!channels.whatsapp && !channels.email && !channels.sms && !autoPrint && !b.unpaid && !b.receiptUrl && !b.receiptFailed && !noPhone && !free) return {};
    return { receipt: { ...channels, ...(autoPrint ? { autoPrint: true } : {}), ...(noPhone ? { noPhone: true } : {}), ...(free ? { free: true } : {}), ...(b.unpaid ? { unpaid: true } : {}), ...(b.receiptUrl ? { url: b.receiptUrl } : {}), ...(b.receiptFailed ? { failed: true } : {}) } };
  };

  // --- seats of a show (cinema) ------------------------------------------------------------------
  let seatMap: SeatView | undefined;
  const hallFor = (item: CatalogItem) => (ports.seats ? hallOf(item.attrs) : null);
  const showWords = (show: { time: string; tomorrow: boolean }) => `${clock12(show.time)}${show.tomorrow && hasReply(replies, "tomorrow_word") ? ` ${say("tomorrow_word")}` : ""}`;
  /** On the order and the ticket: the time with its date, which still reads right after midnight. */
  const ticketTime = (show: { time: string; date: string }) => `${clock12(show.time)}, ${new Date(`${show.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  const holdSeats = async (picked: string[]) => !!b.seats && ports.seats!.hold(input.sessionId, showKey(b.seats.item, b.seats), picked, now() + SEAT_HOLD_MS);
  const buildSeatMap = async (): Promise<SeatView | undefined> => {
    const item = b.seats ? await catalog.get(b.seats.item) : null;
    const hall = item ? hallFor(item) : null;
    if (s.state !== "SEATS" || !b.seats || !item || !hall) return undefined;
    const quantity = flow.catalog.quantityFrom ? specs.slots[flow.catalog.quantityFrom] : undefined;
    return {
      title: item.label,
      ...(typeof item.attrs.hall === "string" && item.attrs.hall ? { hall: item.attrs.hall } : {}),
      shows: upcomingShows(item.attrs, new Date(now()), timezone).map((x) => ({ time: x.time, label: clock12(x.time), tomorrow: x.tomorrow, selected: x.time === b.seats!.time })),
      ...hall,
      taken: await ports.seats!.taken(showKey(item.id, b.seats), input.sessionId),
      mine: b.seats.picked,
      need: qtyOf(s.slots),
      max: quantity?.type === "count" ? quantity.max : 10,
    };
  };

  const view = (extra: Partial<ViewModel> = {}): ViewModel => ({
    state: s.state,
    cards:
      s.state === "BROWSE" ? b.cards
      : s.state === "COMPARE" ? (b.compareCards ?? b.cards)
      : s.state === "UPSELL" ? (b.offerCard ? [b.offerCard] : [])
      : [],
    chips: chipsFor(specs, s.slots, lang),
    cart: s.cart,
    total: total(),
    ...(several ? { several: true } : {}),
    options: b.options?.length && !b.asked ? b.options : undefined,
    ask: b.options?.length && b.asked ? b.options : undefined,
    compare: s.state === "COMPARE" ? b.compare : undefined,
    ...(s.state === "SEATS" && seatMap ? { seats: seatMap } : {}),
    banner: b.staff ? "staff_requested" : b.reprompt ? "reprompt" : s.state === "PAY" && (b.pay?.method ?? "demo") === "demo" ? "demo_payment" : undefined,
    paymentQr: s.state === "PAY" ? b.qr : undefined,
    ...(s.state === "PAY" && b.pay && b.pay.method !== "demo" ? { pay: { method: b.pay.method, ...(b.pay.test ? { test: true } : {}), ...(b.pay.fallback ? { fallback: true } : {}) } } : {}),
    ...(s.state === "BILL" ? receiptView() : {}),
    ...extra,
  });

  const result = (reply: string, v: ViewModel): TurnResult => ({
    sessionId: input.sessionId, reply: { text: reply, lang }, view: v, events,
  });

  /** Save the session and answer. */
  let closedLabel: string | undefined; // set when the customer named a station that is not open yet: the answer starts by saying so
  const finish = async (reply: string, remember = true): Promise<TurnResult> => {
    // "Repeat" and the end of a staff call say the last real answer, not the reprompt or the staff line.
    if (remember) b.lastReply = reply;
    // Asking for a detail: show the answers that fit it, to tap. (Not when options are already shown to recover from a miss.)
    b.asked = false;
    if (s.state === "DISCOVER" && !b.staff && !b.options?.length) {
      const slot = missingRequired(slotSpecs, s.slots)[0];
      const list = slot ? askChoices(slot) : [];
      if (slot && list.length) { b.optionsFor = slot; b.options = list; b.asked = true; }
    }
    if (b.seats && ports.seats) {
      // Seats belong to the visit only while it is about them. A step back gives them up; going on keeps them held.
      if (!(["SEATS", "UPSELL", "CONFIRM", "PAY", "BILL"] as FlowState[]).includes(s.state)) {
        await ports.seats.release(input.sessionId);
        b.seats = undefined;
      } else if ((s.state === "UPSELL" || s.state === "CONFIRM") && !input.system && b.seats.picked.length) await holdSeats(b.seats.picked);
    }
    seatMap = s.state === "SEATS" ? await buildSeatMap() : undefined;
    if (!input.system) s.lastActivity = now();
    s.meta = { ...s.meta, brain: b };
    await ports.sessions.set(s);
    return result(closedLabel && hasReply(replies, "not_open") ? `${say("not_open", { label: closedLabel })} ${reply}` : reply, view());
  };

  /** End the session now: wipe its data and say goodbye (or greet the next customer). */
  const close = async (reason: "completed" | "timeout" | "restart" | "staff", reply: string, greet = false) => {
    if (startedIn === "PAY" && b.pay?.ref && b.orderId) {
      // Nobody is left to pay it. One paid in the last seconds is still recorded as paid.
      if ((await ports.payment.status?.(b.pay.ref)) === "paid") {
        events.push({ type: "payment.success", orderId: b.orderId });
        if (b.seats) await ports.seats?.sell(b.orderId);
      } else await ports.payment.cancel?.(b.pay.ref);
    }
    if (b.seats && ports.seats) {
      // Seats of an order nobody will pay go back; one to be paid at the counter keeps them until its time runs out.
      if (startedIn === "PAY" && b.orderId && b.pay?.method !== "counter" && !events.some((e) => e.type === "payment.success")) await ports.seats.unbook(b.orderId);
      await ports.seats.release(input.sessionId);
    }
    events.push({ type: "session.closed", reason });
    await ports.sessions.delete(input.sessionId);
    const v: ViewModel = greet ? { state: "IDLE", cards: [], chips: [], cart: [], total: 0, ...(several ? { several: true } : {}) } : view();
    return result(reply, v);
  };

  // --- catalog ---------------------------------------------------------------------------------
  const picture = (attrs: Record<string, string | number | boolean>) => (selling.pictures && typeof attrs.picture === "string" && attrs.picture ? { picture: attrs.picture } : {});
  /** Everything the shop wrote about a product, for when it is the one on screen. */
  const story = (attrs: Record<string, string | number | boolean>) => (!selling.pictures ? {} : {
    ...(sellingPoints(attrs).length ? { points: sellingPoints(attrs) } : {}),
    ...(typeof attrs.description === "string" && attrs.description ? { description: attrs.description } : {}),
    ...(typeof attrs.good_for === "string" && attrs.good_for ? { goodFor: attrs.good_for } : {}),
  });

  const toCard = (item: { id: string; label: string; price: number; attrs: Record<string, string | number | boolean> }, i: number, slots: Record<string, SlotValue>): Card => {
    const n = qtyOf(slots);
    const badges: string[] = [];
    if (i === 0 && hasReply(replies, "badge_best")) badges.push(say("badge_best"));
    for (const bd of flow.catalog.badges) {
      if (when(bd.when, slots) && Number(item.attrs[bd.attr] ?? 0) >= bd.atLeast && hasReply(replies, bd.reply)) {
        badges.push(say(bd.reply));
      }
    }
    const screened = hallOf(item.attrs);
    const times: Record<string, string> = screened ? { times: showTimes(item.attrs).map(clock12).join(" · ") } : {};
    return {
      id: item.id, title: item.label,
      subtitle: say("card_sub", { ...item.attrs, ...times, unit: inr(item.price), n, price: inr(item.price * n) }),
      price: screened ? item.price : item.price * n, badges,
      ...picture(item.attrs),
    };
  };

  const searchCards = async (slots: Record<string, SlotValue>): Promise<Card[]> => {
    const filters: Record<string, string | number | boolean> = { pack: pack.id, kind: flow.catalog.kind };
    for (const [k, v] of Object.entries(flow.catalog.filters)) {
      if (typeof v === "string" && v.startsWith("$")) {
        const val = slots[v.slice(1)]?.value;
        if (val !== undefined) filters[k] = val as string | number;
      } else {
        filters[k] = v;
      }
    }
    const items = await catalog.search({ filters, limit: 10 });
    const rank = flow.catalog.rank;
    const byMotion = rank && when(rank.when, slots);
    items.sort((a, c) => (byMotion ? Number(c.attrs[rank.highest] ?? 0) - Number(a.attrs[rank.highest] ?? 0) : 0) || a.price - c.price);
    const shown = items.slice(0, stages.cards);
    return shown.map((it, i) => ({ ...toCard(it, i, slots), ...(shown.length === 1 ? story(it.attrs) : {}) })); // the only one that fits is shown large
  };

  /** A product as this line has it: its own size or milk when the order holds several, else whatever is chosen now. */
  const lineItem = async (l: Line): Promise<CatalogItem | null> => {
    if (!l.mods) return catalog.get(l.id);
    const raw = await ports.catalog.get(l.id);
    if (!raw || !(await offered(raw))) return null;
    const base = opts.priceItem ? opts.priceItem(raw, { pack: pack.id, slots: s.slots }) : raw;
    const delta = modifierDelta(base.attrs, l.mods);
    return delta === 0 ? base : { ...base, price: Math.max(1, base.price + delta) };
  };

  const rebuildCart = async () => {
    const lines: CartLine[] = [];
    for (const l of b.lines) {
      const item = await lineItem(l);
      if (item) {
        const how = modifierWords(item.attrs, l.mods ?? chosen(), (slot, option) => plainValue(specs.slots[slot], option, lang)); // "Latte (large, oat)"
        const qty = several ? (l.qty ?? 1) : l.perUnit ? qtyOf(s.slots) : 1;
        const show = b.seats?.item === l.id ? b.seats : undefined;
        const label = show
          ? `${item.label}, ${ticketTime(show)}${show.picked.length ? ` (${show.picked.join(" ")})` : ""}`
          : how.length ? `${item.label} (${how.join(", ")})` : item.label;
        lines.push({ id: item.id, label, unitPrice: item.price, qty, ...(show?.picked.length ? { seats: [...show.picked] } : {}), ...(several ? { key: lineKey(l) } : {}), ...picture(item.attrs) });
      }
    }
    s.cart = lines;
    events.push({ type: "cart.updated", total: total(), lines: lines.length });
  };

  const confirmText = () => {
    const items = s.cart.map((l) => (l.qty > 1 ? `${l.qty} × ${l.label}` : l.label)).join(several ? ", " : " + ");
    return say(several && hasReply(replies, "confirm_more") ? "confirm_more" : "confirm", { ...slotVars(s.slots), item: s.cart.map((l) => l.label).join(" + "), items, total: inr(total()) });
  };

  /** The details that belong to one line (how many, what size) are cleared once it is in the order, so the next product starts at the usual ones. */
  const lineSlots = () => [...(flow.catalog.quantityFrom ? [flow.catalog.quantityFrom] : []), ...flow.catalog.modifiers];
  const forgetLineSlots = () => {
    for (const name of lineSlots()) delete s.slots[name];
  };

  /** Empty the order. With several products it survives a new search: only the customer takes a line out. */
  const dropOrder = () => {
    if (!several) { s.cart = []; b.lines = []; }
    b.offer = undefined;
    b.offerCard = undefined;
  };

  const saveReceipt = async (unpaid: boolean) => ports.receipts?.save({ orderId: b.orderId!, lines: s.cart.map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice })), total: total(), unpaid, ...(b.pay?.method === "none" ? { free: true } : {}) });

  /** What is said while an order is waiting to be paid. */
  const payText = (): string => {
    const method = b.pay?.method ?? "demo";
    const key = method === "demo" ? "pay" : method === "stripe" ? (b.pay?.test ? "pay_test" : "pay_online") : b.pay?.fallback ? "pay_failed" : "pay_counter";
    return say(key, { total: inr(total()), order: b.orderId ?? "" });
  };

  /** Show the whole order and ask to confirm it (several products: "that's all", or the Pay button). */
  const checkout = async (): Promise<TurnResult> => {
    forgetLineSlots();
    await rebuildCart();
    if (!s.cart.length) return finish(say("sorry"));
    b.offer = undefined;
    b.offerCard = undefined;
    b.pending = undefined;
    b.options = undefined;
    s.state = "CONFIRM";
    return finish(confirmText());
  };

  /** One line more, one less, or gone. Nothing left means back to browsing. */
  const changeLine = async (key: string, change: LineChange | number): Promise<TurnResult> => {
    const line = b.lines.find((l) => lineKey(l) === key) ?? b.lines.find((l) => l.id === key);
    if (!line) return finish(say("sorry"));
    const now = line.qty ?? 1;
    const qty = change === "remove" ? 0 : change === "more" ? now + 1 : change === "less" ? now - 1 : change;
    const label = s.cart.find((l) => l.key === lineKey(line))?.label ?? line.id;
    if (qty <= 0) b.lines = b.lines.filter((l) => l !== line);
    else {
      line.qty = Math.min(MAX_LINE_QTY, qty);
      b.last = lineKey(line);
    }
    await rebuildCart();
    b.offer = undefined;
    b.offerCard = undefined;
    const removed = qty <= 0 && hasReply(replies, "removed") ? say("removed", { item: label }) : "";
    if (!s.cart.length) {
      s.state = "BROWSE";
      b.compare = undefined;
      b.compareCards = undefined;
      return finish([removed, hasReply(replies, "order_empty") ? say("order_empty") : say("sorry")].filter(Boolean).join(" "));
    }
    // While browsing, a change does not drag the customer to the confirmation; at the confirmation it is read out again.
    if (s.state !== "CONFIRM" && s.state !== "UPSELL") return finish(removed || (hasReply(replies, "updated") ? say("updated") : confirmText()));
    s.state = "CONFIRM";
    return finish([removed, confirmText()].filter(Boolean).join(" "));
  };

  const makeOfferCard = async () => {
    if (!b.offer) return;
    const item = await catalog.get(b.offer.id);
    if (!item) { b.offer = undefined; return; }
    const price = b.offer.perUnit ? item.price * qtyOf(s.slots) : item.price;
    b.offerCard = { id: item.id, title: item.label, price, ...picture(item.attrs) };
  };

  // --- recovery --------------------------------------------------------------------------------
  /** The tappable choices for a slot, from the pack's data (`options` in slots.json, or the names it lists). */
  const optionsFor = (slot: string): Option[] => {
    const spec = specs.slots[slot];
    if (!spec) return [];
    if (spec.type === "entity" || spec.type === "choice") {
      return spec.values.filter((v) => !v.closed).slice(0, 3).map((v) => ({ id: v.id, label: plainValue(spec, v.id, lang) }));
    }
    const list = spec.options ?? (spec.type === "count" ? [1, 2, 3, 4] : spec.type === "number" ? spec.allowed?.slice(0, 3) : undefined) ?? [];
    return list.map((n) => ({ id: String(n), label: displayValue(spec, n, lang) }));
  };

  /** The answers to show under a question: every kind on offer (up to eight), the steps of a number or an amount. A long list (the stations of a metro) is not shown: those are picked by name. */
  const askChoices = (slot: string): Option[] => {
    const spec = specs.slots[slot];
    if (!spec || spec.type === "entity") return [];
    if (spec.type === "choice") return spec.values.filter((v) => !v.closed).slice(0, 8).map((v) => ({ id: v.id, label: plainValue(spec, v.id, lang) }));
    return optionsFor(slot);
  };

  /** For an unusual number (a 57 inch TV, 12 tickets): the nearest sensible values. */
  const nearOptions = (slot: string, value: string | number): Option[] => {
    const spec = specs.slots[slot];
    if (!spec || typeof value !== "number") return [];
    if (spec.type === "number" && spec.allowed) {
      return [...spec.allowed]
        .sort((a, c) => Math.abs(a - value) - Math.abs(c - value))
        .slice(0, 3)
        .sort((a, c) => a - c)
        .map((n) => ({ id: String(n), label: displayValue(spec, n, lang) }));
    }
    return spec.type === "count" ? optionsFor(slot) : [];
  };

  const showOptions = async (slot: string): Promise<TurnResult> => {
    if (slot === "destination") {
      // A store that lists its stations in the catalog shows them as cards to pick from, not three arbitrary ones.
      const stations = await catalog.search({ filters: { pack: pack.id, kind: "station" }, limit: 60 });
      if (stations.length) {
        s.state = "BROWSE";
        b.compare = undefined; b.compareCards = undefined; b.options = undefined; b.optionsFor = undefined; b.pending = undefined;
        b.cards = stations.map((it): Card => ({ id: it.id, title: it.label, subtitle: it.attrs.subtitle ? String(it.attrs.subtitle) : undefined, price: it.price }));
        b.expecting = slot;
        events.push({ type: "recovery.options_shown", slot });
        return finish(hasReply(replies, "stations_shown") ? say("stations_shown", { count: b.cards.length }) : say("options"));
      }
    }
    const list = optionsFor(slot);
    if (list.length === 0) return finish(say("sorry"));
    b.optionsFor = slot;
    b.options = list;
    b.expecting = slot;
    events.push({ type: "recovery.options_shown", slot });
    return finish(say("options"));
  };

  /**
   * Ask about a value the engine is not sure of (PLAN 5.4). Policy:
   *  - two equally likely values, or an unusual number: tappable choices;
   *  - one low-confidence value, or a critical one (price, quantity) said with a middling score:
   *    a yes/no question first, spoken and shown on screen;
   *  - after two misses: tappable choices for the slot.
   */
  const recovery = async (h: Held): Promise<TurnResult> => {
    const up = h.update;
    const spec = specs.slots[up.slot];
    b.expecting = up.slot;
    const show = (list: Option[], reply: string) => {
      b.optionsFor = up.slot;
      b.options = list;
      events.push({ type: "recovery.options_shown", slot: up.slot });
      return finish(reply);
    };

    if (up.ambiguousWith?.length) {
      s.misses++;
      const list = [up.value, ...up.ambiguousWith].map((v) => ({ id: String(v), label: spec ? plainValue(spec, v, lang) : String(v) }));
      return show(list, say("did_you_mean", { label: list[0].label }));
    }
    if (/unusual/.test(up.reason)) {
      const near = nearOptions(up.slot, up.value);
      if (near.length) {
        s.misses++;
        return show(near, say("options"));
      }
    }
    if (s.misses >= 2) return showOptions(up.slot);

    const display = spec ? displayValue(spec, up.value, lang) : String(up.value); // with its unit: "2 adults", "55 inch"
    b.pending = { slot: up.slot, value: up.value, display, kind: h.kind === "critical" ? "critical" : "candidate", update: up };
    b.optionsFor = undefined;
    b.options = [
      { id: "yes", label: say("yes_value", { value: display }) },
      { id: "no", label: say("no_label") },
    ];
    events.push({ type: "recovery.options_shown", slot: up.slot });
    if (h.kind === "critical" && spec) {
      return finish(say("confirm_critical", {
        label: spec.chip?.label?.[replyLang(lang)] ?? spec.chip?.label?.en ?? up.slot,
        value: displayValue(spec, up.value, lang),
      }));
    }
    return finish(say("did_you_mean", { label: display }));
  };

  // --- slots -----------------------------------------------------------------------------------
  const ingest = (pendingOptionsFor?: string): Ingest => {
    // A recovery option the customer tapped is a confirmed answer.
    if (input.tap?.kind === "option" && pendingOptionsFor) {
      const spec = specs.slots[pendingOptionsFor];
      const value = spec && NUMERIC.has(spec.type) ? Number(input.tap.value) : input.tap.value;
      const from = s.slots[pendingOptionsFor]?.value as string | number | undefined;
      const update: SlotUpdate = {
        slot: pendingOptionsFor, value, label: String(value), confidence: 1, parserConfidence: 1,
        kind: from !== undefined && from !== value ? "corrected" : "filled",
        ...(from !== undefined && from !== value ? { from } : {}), reason: "picked on screen",
      };
      return { accepted: [update], held: null, rest: [], matched: true, confirmed: true };
    }
    const accepted: SlotUpdate[] = [];
    const heldList: Held[] = [];
    for (const up of u?.updates ?? []) {
      // Price and quantity said by voice with a middling score are confirmed even when they pass the threshold.
      const needsConfirm = flow.slots[up.slot]?.critical === true && input.source === "voice" && up.confidence < criticalThreshold;
      if (up.confidence >= threshold && !up.ambiguousWith && !needsConfirm) accepted.push(up);
      else heldList.push({ update: up, kind: needsConfirm && up.confidence >= threshold && !up.ambiguousWith ? "critical" : "low" });
    }
    return { accepted, held: heldList[0] ?? null, rest: heldList.slice(1), matched: accepted.length > 0 || heldList.length > 0 };
  };

  const apply = (accepted: SlotUpdate[], confirmed = false) => {
    const picked = input.tap?.kind === "option";
    const applied = applySlotUpdates(s.slots, accepted, picked ? "tap" : input.source);
    s.slots = applied.slots;
    events.push(...applied.events);
    if (picked || confirmed) for (const up of accepted) if (s.slots[up.slot]) s.slots[up.slot].confirmed = true;
    if (b.expecting && s.slots[b.expecting]) b.expecting = undefined;
  };

  const fillDefaults = () => {
    for (const [name, def] of Object.entries(flow.slots)) {
      if (def.default !== undefined && !s.slots[name]) {
        s.slots[name] = { value: def.default, confidence: 1, source: "typed", confirmed: false };
        events.push({ type: "slot.filled", slot: name, value: def.default });
      }
    }
  };

  const browseReply = async (): Promise<TurnResult> => {
    b.cards = await searchCards(s.slots);
    b.compare = undefined;
    b.compareCards = undefined;
    if (b.cards.length === 0) return finish(say("no_results"));
    return finish(say("results", { ...slotVars(s.slots), count: b.cards.length }));
  };

  const askNext = async (missing: string[]): Promise<TurnResult> => {
    s.questionsAsked++;
    if (s.questionsAsked > (opts.maxQuestions ?? flow.maxQuestions)) return showOptions(missing[0]);
    b.expecting = missing[0];
    if (s.state !== "DISCOVER") go("NEED_SLOTS");
    return finish(say(`ask_${missing[0]}`));
  };

  /** Nothing in the utterance was understood. */
  const miss = async (missing: string[]): Promise<TurnResult> => {
    s.misses++;
    events.push({ type: "speech.not_understood" }); // the voice side may stay quiet when this was other people talking, not the customer
    if (s.misses >= 2) {
      if (s.state === "BROWSE" && b.cards.length) {
        b.options = b.cards.map((c) => ({ id: c.id, label: c.title }));
        events.push({ type: "recovery.options_shown", slot: "choice" });
        return finish(say("options"));
      }
      const slot = b.expecting ?? missing[0];
      if (slot) return showOptions(slot);
    }
    return finish(say("sorry"));
  };

  /** What to do after slots may have changed. */
  const afterSlots = async (r: Ingest, pendingOptionsFor?: string): Promise<TurnResult> => {
    if (r.accepted.length) {
      apply(r.accepted, r.confirmed);
      s.misses = 0;
    }
    if (r.held) {
      b.queue = r.rest;
      return recovery(r.held);
    }
    const queued = b.queue.shift();
    if (queued) return recovery(queued);
    const missing = missingRequired(slotSpecs, s.slots);
    if (!r.matched) return miss(missing);
    void pendingOptionsFor;
    if (missing.length > 0) {
      if (s.state !== "DISCOVER") { b.cards = []; dropOrder(); }
      return askNext(missing);
    }
    fillDefaults();

    // Only the quantity changed after choosing: keep the choice, update the cart.
    const qtySlot = flow.catalog.quantityFrom;
    // The quantity, or a detail that only changes the price (size, milk), changed after choosing: keep the choice and re-price the cart.
    const reprice = new Set([...(qtySlot ? [qtySlot] : []), ...flow.catalog.modifiers]);
    const onlyQty = reprice.size > 0 && r.accepted.length > 0 && r.accepted.every((x) => reprice.has(x.slot));
    if (onlyQty && b.seats && (s.state === "SEATS" || s.state === "UPSELL" || s.state === "CONFIRM")) {
      const item = await catalog.get(b.seats.item);
      if (item) return openSeats(item);
    }
    if (onlyQty && (s.state === "UPSELL" || s.state === "CONFIRM")) {
      if (several) {
        // "Make it two", "large": about the product added last, not the whole order.
        const line = b.lines.find((l) => lineKey(l) === b.last) ?? b.lines[b.lines.length - 1];
        for (const up of r.accepted) {
          if (!line) break;
          if (up.slot === qtySlot) line.qty = Math.min(MAX_LINE_QTY, Number(up.value));
          else line.mods = { ...line.mods, [up.slot]: up.value as string | number };
        }
        if (line) b.last = lineKey(line);
        forgetLineSlots();
      }
      await rebuildCart();
      await makeOfferCard();
      return finish(s.state === "CONFIRM" ? confirmText() : say("upsell", { offer: b.offerCard?.title ?? "", price: inr(b.offerCard?.price ?? 0) }));
    }

    if (s.state === "DISCOVER") go("SLOTS_FULL");
    else if (s.state !== "BROWSE") {
      if (several) s.state = "BROWSE"; else go("REBROWSE");
      dropOrder();
    }
    return browseReply();
  };

  // --- choosing, comparing, upsell -------------------------------------------------------------
  const offerFor = (chosenId: string) =>
    upsell.offers.find((o) => !o.when || o.when.chosen.includes(chosenId));

  /** A ticket priced per pair of stations (attrs.fare "od") has no price until the destination is known: never list or sell it before that. */
  const unpriced = (items: CatalogItem[]) => !s.slots.destination && hasReply(replies, "ask_destination") && items.some((i) => i.attrs.fare === "od");
  const needDestination = (): Promise<TurnResult> => {
    s.state = "DISCOVER";
    s.cart = []; b.lines = []; b.offer = undefined; b.offerCard = undefined;
    b.cards = []; b.compare = undefined; b.compareCards = undefined; b.options = undefined; b.optionsFor = undefined; b.pending = undefined;
    b.expecting = "destination";
    return finish(say("ask_destination"));
  };

  const chooseCard = async (id: string | undefined, count?: number): Promise<TurnResult> => {
    const item = id ? await catalog.get(id) : null;
    if (!item) return finish(say("sorry"));
    if (item.attrs.kind === "station" && typeof item.attrs.station === "string") {
      // A station card is a destination, not a ticket: take it as the customer's answer, then the ticket choices follow.
      const spec = specs.slots.destination;
      const value = item.attrs.station;
      if (!spec || (spec.type !== "entity" && spec.type !== "choice") || !spec.values.some((v) => v.id === value && !v.closed)) return finish(say("sorry"));
      const from = s.slots.destination?.value as string | number | undefined;
      const update: SlotUpdate = {
        slot: "destination", value, label: displayValue(spec, value, lang), confidence: 1, parserConfidence: 1,
        kind: from !== undefined && from !== value ? "corrected" : "filled",
        ...(from !== undefined && from !== value ? { from } : {}), reason: "picked on screen",
      };
      return afterSlots({ accepted: [update], held: null, rest: [], matched: true, confirmed: true });
    }
    if (unpriced([item])) return needDestination();
    if (hallFor(item)) {
      fillDefaults();
      b.lines = [{ id: item.id, perUnit: true }];
      b.offer = undefined; b.offerCard = undefined;
      if (b.seats?.item !== item.id) b.seats = undefined;
      return openSeats(item);
    }
    if (several) {
      fillDefaults();
      const mods = Object.fromEntries(flow.catalog.modifiers.flatMap((m) => (s.slots[m] ? [[m, s.slots[m].value as string | number]] : [])));
      const line: Line = { id: item.id, perUnit: true, qty: Math.min(MAX_LINE_QTY, Math.max(1, count ?? qtyOf(s.slots))), mods };
      const same = b.lines.find((l) => lineKey(l) === lineKey(line));
      if (same) same.qty = Math.min(MAX_LINE_QTY, (same.qty ?? 1) + line.qty!); // chosen again: one more of it
      else b.lines.push(line);
      b.last = lineKey(line);
      forgetLineSlots();
      b.offer = undefined; b.offerCard = undefined;
      await rebuildCart();
      s.state = "UPSELL";
    } else {
      b.lines = [{ id: item.id, perUnit: true }];
      await rebuildCart();
      go("CHOSEN");
    }
    return offerThenConfirm(item);
  };

  /** The add-on, if this counter and visit have one to offer; otherwise straight to the confirmation. */
  const offerThenConfirm = async (item: CatalogItem): Promise<TurnResult> => {
    const spent = stages.offers > 0 && (b.offers ?? 0) >= stages.offers;
    const found = !selling.upsell || spent || (!several && s.upsellShown) ? undefined : offerFor(item.id);
    const offer = found && !(several && ((b.offered ?? []).includes(found.item) || b.lines.some((l) => l.id === found.item))) ? found : undefined;
    if (offer) {
      b.offer = { id: offer.item, perUnit: offer.perUnit };
      b.offerAsked = 1;
      s.upsellShown = true;
      b.offers = (b.offers ?? 0) + 1;
      b.offered = [...(b.offered ?? []), offer.item];
      await makeOfferCard();
    }
    if (b.offer && b.offerCard) {
      return finish(say("upsell", { offer: b.offerCard.title, price: inr(b.offerCard.price ?? 0) }));
    }
    go("DECIDED");
    return finish(confirmText());
  };

  /** Pick the best free seats for the party and hold them. False when the show cannot take them. */
  const pickSeats = async (hall: { rows: number; cols: number }, wish?: RowWish): Promise<boolean> => {
    const show = b.seats!;
    for (let attempt = 0; attempt < 2; attempt++) {
      const taken = new Set(await ports.seats!.taken(showKey(show.item, show), input.sessionId));
      const best = bestSeats(hall, taken, qtyOf(s.slots), wish);
      if (!best.length) break;
      if (await holdSeats(best)) { show.picked = best; return true; }
    }
    await ports.seats!.release(input.sessionId);
    show.picked = [];
    return false;
  };

  /** The seat map of a screening, with seats already picked: one tap or "yes" takes them. */
  const openSeats = async (item: CatalogItem, wish?: RowWish, time?: string, reply = "seats"): Promise<TurnResult> => {
    const shows = upcomingShows(item.attrs, new Date(now()), timezone);
    const show = shows.find((x) => x.time === (time ?? b.seats?.time)) ?? shows[0];
    b.seats = { item: item.id, ...show, picked: [] };
    s.state = "SEATS";
    const got = await pickSeats(hallFor(item)!, wish);
    await rebuildCart();
    return finish(say(got ? reply : "seats_full", { seats: b.seats.picked.join(", "), time: showWords(show), item: item.label }));
  };

  /** After one seat was tapped or named: say what is left to do. */
  const seatsChanged = async (): Promise<TurnResult> => {
    await rebuildCart();
    const left = qtyOf(s.slots) - b.seats!.picked.length;
    return finish(left > 0 ? say("seats_pick", { n: left }) : say("seats_ready", { seats: b.seats!.picked.join(", ") }));
  };

  /** The line of the order whose name was said ("remove the coke"), or the only line there is. */
  const lineByName = (): CartLine | undefined => {
    const named = cardByName(s.cart.map((l) => ({ id: l.key ?? l.id, title: l.label })));
    return named ? s.cart.find((l) => (l.key ?? l.id) === named.id) : s.cart.length === 1 ? s.cart[0] : undefined;
  };
  const saidAny = (list: string) => !!u && findPhrases(u.text, data.words[list] ?? []).length > 0;

  const ordinal = (): number | null => {
    const text = u?.text ?? "";
    for (const [i, key] of ["ordinal_1", "ordinal_2", "ordinal_3"].entries()) {
      if (findPhrases(text, data.words[key] ?? []).length) return i;
    }
    return null;
  };

  /** At a counter that shows everything: any product named, not only the ones on screen. */
  const namedProduct = async (): Promise<Card | undefined> =>
    cardByName((await catalog.search({ filters: { pack: pack.id, kind: flow.catalog.kind }, limit: 500 })).map((it) => ({ id: it.id, title: it.label })));

  /** "single": a word that only one card's title has. Brand words shared by several cards pick nothing. */
  /** Another film than `current`, said by its whole title ("The" may be left out): one common word of a title must not switch films. */
  const otherFilm = async (current: string): Promise<string | undefined> => {
    const flat = (t: string) => ` ${tokenize(normaliseText(t)).map((x) => x.text).join(" ")} `;
    const heard = flat(u?.text ?? "");
    const all = await catalog.search({ filters: { pack: pack.id, kind: flow.catalog.kind }, limit: 500 });
    const named = all.filter((it) => it.id !== current && it.attrs.stock !== false && heard.includes(flat(it.label.replace(/^the /i, ""))));
    return named.length === 1 ? named[0].id : undefined;
  };

  const cardByName = (cards: Card[]): Card | undefined => {
    const words = (t: string) => new Set(tokenize(normaliseText(t)).map((x) => x.text).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !NOT_A_NAME.has(w)));
    const heard = words(u?.text ?? "");
    const owners = new Map<string, Card[]>();
    for (const c of cards) for (const w of words(`${c.title} ${c.id.replace(/[-_]/g, " ")}`)) owners.set(w, [...(owners.get(w) ?? []), c]);
    const picked = new Set<Card>();
    for (const w of heard) { const o = owners.get(w); if (o?.length === 1) picked.add(o[0]); }
    return picked.size === 1 ? [...picked][0] : undefined;
  };

  const compareCards = async (): Promise<TurnResult | null> => {
    const cmp = flow.catalog.compare;
    if (!cmp || b.cards.length < 2 || nextState(machine, s.state, "COMPARE") === null) return null;
    const [first, second] = b.cards;
    const [ia, ib] = await Promise.all([catalog.get(first.id), catalog.get(second.id)]);
    if (!ia || !ib) return null;
    return showComparison([ia, ib], [first, second]);
  };

  /** Put two items side by side, with the pack's one-line reason (who is smoother, who is cheaper, by how much). */
  const showComparison = async (items: CatalogItem[], cards: Card[]): Promise<TurnResult | null> => {
    const cmp = flow.catalog.compare;
    if (!cmp || items.length < 2) return null;
    const table = await catalog.compare(items.map((i) => i.id));
    const level = items.map((i) => Number(i.attrs[cmp.attr] ?? 0));
    const best = level.indexOf(Math.max(...level));
    const cheapest = items.reduce((a, c) => (c.price < a.price ? c : a));
    const priciest = items.reduce((a, c) => (c.price > a.price ? c : a));
    const same = level.every((l) => l === level[0]);
    const vars = { smoother: items[best].label, hzmax: Math.max(...level), cheaper: cheapest.label, save: inr(priciest.price - cheapest.price), count: items.length };
    // Two items keep the pack's own sentence; more than two say how many are side by side, who is best on the pack's measure and who costs least.
    const text = items.length === 2 ? say(same ? cmp.sameReply : cmp.reply, vars) : hasReply(replies, "compare_many") ? say("compare_many", vars) : say(same ? cmp.sameReply : cmp.reply, vars);
    go("COMPARE");
    b.compare = { ...table, reason: text };
    b.compareCards = cards;
    return finish(text);
  };

  // --- start -----------------------------------------------------------------------------------
  let u: Understanding | undefined = input.text
    ? understand(input.text, {
        lang, slots: specs, dir: opts.packsDir, expecting: b.expecting, current: s.slots, sttConfidence: knownConfidence(input.sttConfidence),
      })
    : undefined;
  // Language-model fallback (T1.8): only when the rules understood nothing, and never for taps, timers,
  // live partials, a staff handoff or while a yes/no question is open. It extracts slots and a few intents;
  // they are treated exactly like the rules' own, so the confidence and confirmation rules still apply.
  // Any failure falls back to the rules' answer and is reported as `module.degraded`.
  if (
    u && opts.llm && !input.noLlm && !input.partial && !input.system && input.source !== "tap" && !b.staff && !b.pending &&
    (["IDLE", ...PRE_PAY] as FlowState[]).includes(s.state) &&
    u.updates.length === 0 && u.intents.intents.length === 0
  ) {
    const out = await opts.llm.understand({
      text: input.text!, lang, state: s.state, slots: specs, expecting: b.expecting, current: s.slots, dir: opts.packsDir,
    });
    if (out.ok) {
      const updates = extractionToUpdates(out.extraction, specs, s.slots);
      const intent = out.extraction.intent;
      u = {
        ...u,
        updates,
        intents: intent
          ? { ...u.intents, intents: [intent], primary: intent }
          : { ...u.intents, primary: updates.length ? "inform" : u.intents.primary },
      };
    } else if (out.reason === "timeout" || out.reason === "error" || out.reason === "invalid") {
      events.push({ type: "module.degraded", module: "nlu.llm", reason: out.reason });
    }
  }

  // A value marked `closed` (a station still being built) is understood but never taken as an answer: the kiosk says it is not open yet.
  if (u && !input.partial) {
    const closedUpdate = (up: SlotUpdate) => {
      const spec = specs.slots[up.slot];
      return !!spec && (spec.type === "entity" || spec.type === "choice") && spec.values.some((v) => v.id === up.value && v.closed);
    };
    const open = u.updates.filter((up) => !closedUpdate(up));
    if (open.length !== u.updates.length) {
      const hit = u.updates.find(closedUpdate)!;
      closedLabel = plainValue(specs.slots[hit.slot], hit.value, lang);
      u = { ...u, updates: open.map((up) => ({ ...up, ambiguousWith: up.ambiguousWith?.filter((v) => v !== hit.value) })) };
    }
  }

  const tap = input.tap;
  const button = tap?.kind === "button" ? tap.value : "";
  /** The visit begins; a counter that shows its products at once does so now. */
  const start = async () => {
    go("START");
    if (flow.catalog.showAtStart && !missingRequired(slotSpecs, s.slots).length && go("SLOTS_FULL")) b.cards = await searchCards(s.slots);
  };
  const intents = u?.intents.intents ?? [];

  // Live partial transcript: preview the results, change nothing.
  if (input.partial) {
    const reply = b.lastReply ?? "";
    events.push({ type: "speech.partial", text: input.text ?? "" });
    if (s.state === "IDLE" || s.state === "DISCOVER" || s.state === "BROWSE") {
      const r = ingest();
      const preview = applySlotUpdates(s.slots, r.accepted, input.source).slots;
      if (r.accepted.length && missingRequired(slotSpecs, preview).length === 0) {
        const cards = await searchCards(preview);
        return result(reply, { ...view(), cards, chips: chipsFor(specs, preview, lang) });
      }
      if (r.accepted.length) return result(reply, { ...view(), chips: chipsFor(specs, preview, lang) });
    }
    return result(reply, view());
  }

  // Idle clock from the kiosk. These do not count as customer activity.
  if (input.system === "greet") {
    // Someone has stopped in front of the kiosk. Say hello and change nothing: no slot, no state, no order.
    return finish(say("greet"), false);
  }
  if (input.system === "idle_8s") {
    b.reprompt = true;
    return finish(say("reprompt"), false);
  }
  // The screen asks about a payment only while one is waiting; at any other moment it changes nothing.
  if (input.system === "payment_check" && s.state !== "PAY") return finish(b.lastReply ?? "", false);
  if (input.system === "idle_30s") {
    s.state = "IDLE";
    return close("timeout", say("greet"), true);
  }

  if (s.state === "SEATS") seatMap = await buildSeatMap(); // kept on screen while the customer is still speaking
  const pendingOptionsFor = b.optionsFor;
  const shownOptions = b.options;
  b.options = undefined;
  b.optionsFor = undefined;
  b.reprompt = false;

  if (button === TAP.restart || intents.includes("restart")) return close("restart", say("greet"), true);

  // An order of several products: change a line, or finish adding. By tap, or by words ("remove the coke", "that's all").
  if (several && !b.staff && s.cart.length && (["DISCOVER", "BROWSE", "COMPARE", "UPSELL", "CONFIRM"] as FlowState[]).includes(s.state)) {
    const change = button ? lineFromTap(button) : null;
    if (change) return changeLine(change.key, change.change);
    if (button === TAP.checkout) return checkout();
    if (!tap && u && !b.pending) {
      if (saidAny("remove_cue")) {
        const line = lineByName();
        if (line) return changeLine(line.key ?? line.id, "remove");
      }
      if (s.state !== "CONFIRM" && saidAny("done_cue")) return checkout();
    }
  }

  if (button === TAP.staff || intents.includes("staff")) {
    b.staff = true;
    events.push({ type: "handoff.requested" });
    return finish(say("staff"), false);
  }
  if (button === TAP.staffCancel) {
    b.staff = false;
    return finish(b.lastReply ?? say("greet"));
  }
  if (b.staff) return finish(say("staff"), false);

  // Only a closed value was said: tell them it is not open yet, then ask the question again. Not a miss, nothing is changed.
  if (closedLabel && u && u.updates.length === 0 && !tap && hasReply(replies, "not_open")) {
    if (s.state === "IDLE") go("START");
    const missing = missingRequired(slotSpecs, s.slots);
    if (s.state === "DISCOVER" && missing[0]) b.expecting = missing[0];
    const again =
      missing[0] && hasReply(replies, `ask_${missing[0]}`)
        ? say(`ask_${missing[0]}`)
        : (b.lastReply?.trim().split(/(?<=[.!?।])\s+/).pop() ?? say("greet"));
    return finish(again); // finish puts "not open yet" in front
  }

  // A barcode: from a scanner (which types like a keyboard) or typed. Only at a counter whose catalogue has barcodes.
  const code = button.startsWith("scan:") ? button.slice(5) : input.source === "typed" && /^\d{8,14}$/.test(input.text?.trim() ?? "") ? input.text!.trim() : "";
  if (code && !input.partial && (["IDLE", ...PRE_PAY] as FlowState[]).includes(s.state)) {
    const all = await catalog.search({ filters: { pack: pack.id, kind: flow.catalog.kind }, limit: 500 });
    if (all.some((i) => i.attrs.barcode !== undefined)) {
      if (s.state === "IDLE") await start();
      const item = all.find((i) => String(i.attrs.barcode) === code);
      if (!item) return finish(say("scan_unknown"), false);
      b.pending = undefined;
      b.queue = [];
      s.state = "BROWSE";
      return chooseCard(item.id, 1);
    }
  }

  // The voice assistant shows the customer what they asked for. Each action is something a tap or a question could also do, run against the
  // real catalogue: an id or a value that does not exist does nothing, a new detail goes through the same checks as one the customer said, and
  // nothing here can reach payment (that stays with the customer's own taps and a clear yes).
  if (input.ui && !input.partial && !input.system && (["IDLE", ...PRE_PAY] as FlowState[]).includes(s.state)) {
    const ui = input.ui;
    if (s.state === "IDLE") go("START");
    const known = async (id: string) => {
      const item = await catalog.get(id);
      return item && item.attrs.kind === flow.catalog.kind && item.attrs.stock !== false ? item : null;
    };
    /** Back to browsing: whatever was chosen is dropped, as when the customer changes a detail. */
    const toBrowse = () => {
      if (s.state === "UPSELL" || s.state === "CONFIRM") dropOrder();
      s.state = "BROWSE";
      b.compare = undefined; b.compareCards = undefined; b.options = undefined; b.pending = undefined;
    };
    const plain = (cards: Card[]) => cards.map((c) => ({ ...c, badges: [] })); // "best match" means nothing for a plain list
    const showList = (cards: Card[]) => {
      toBrowse();
      b.cards = cards;
      return finish(cards.length ? say("results", { ...slotVars(s.slots), count: cards.length }) : say("no_results"));
    };

    if (ui.action === "list" && (ui.kind === "stations" || ui.kind === "extras")) {
      // Cards that are not the main choice: the stations of a metro (a destination to pick), or the extras (accessories to add).
      const f = ui.filters ?? {};
      const kind = ui.kind === "stations" ? "station" : "addon";
      let items = await catalog.search({ filters: { pack: pack.id, kind }, text: f.text?.trim() || undefined, limit: 60 });
      if (f.line) items = items.filter((it) => String(it.attrs.lines ?? "").split(",").includes(f.line!.trim().toLowerCase()));
      if (kind === "addon") items.sort((a, c) => a.price - c.price);
      const cards = items.slice(0, kind === "station" ? 60 : 30).map((it): Card => ({ id: it.id, title: it.label, subtitle: it.attrs.subtitle ? String(it.attrs.subtitle) : undefined, price: it.price }));
      toBrowse();
      b.cards = cards;
      const key = ui.kind === "stations" ? "stations_shown" : "extras_shown";
      return finish(cards.length ? say(hasReply(replies, key) ? key : "results", { ...slotVars(s.slots), count: cards.length }) : say("no_results"));
    }
    if (ui.action === "list") {
      const f = ui.filters ?? {};
      const filters: Record<string, string | number | boolean> = { pack: pack.id, kind: flow.catalog.kind };
      if (typeof f.size === "number") filters.size = f.size;
      if (typeof f.maxPrice === "number") filters.maxPrice = f.maxPrice;
      if (f.brand) filters.brand = f.brand.trim();
      if (f.panel) filters.panel = f.panel.trim();
      if (f.category) filters.category = f.category.trim().toLowerCase();
      // "ids": the products the assistant picked out ("the 750 watt ones"); an id that is not for sale is left out.
      const items = f.ids
        ? (await Promise.all([...new Set(f.ids)].map(known))).filter((it): it is CatalogItem => it !== null)
        : (await catalog.search({ filters, limit: 30 })).sort((a, c) => a.price - c.price);
      if (unpriced(items)) return needDestination();
      return showList(plain(items.map((it, i) => ({ ...toCard(it, i, s.slots), ...(items.length === 1 ? story(it.attrs) : {}) }))));
    }
    if (ui.action === "back") {
      if (b.cards.length === 0) {
        const items = (await catalog.search({ filters: { pack: pack.id, kind: flow.catalog.kind }, limit: 30 })).sort((a, c) => a.price - c.price);
        if (unpriced(items)) return needDestination();
        return showList(plain(items.map((it, i) => toCard(it, i, s.slots))));
      }
      return showList(b.cards);
    }
    if (ui.action === "focus") {
      const item = await known(ui.id);
      if (!item) return finish(say("sorry"));
      toBrowse();
      const card = toCard(item, 0, s.slots);
      const sheet = (await catalog.compare([item.id])).rows.map((r) => `${r.label}: ${r.values[0]}`).join(" · "); // every detail the catalogue has
      b.cards = plain([{ ...card, subtitle: sheet || card.subtitle, ...story(item.attrs) }]);
      return finish(hasReply(replies, "price") ? say("price", { item: item.label, price: inr(item.price) }) : say("results", { ...slotVars(s.slots), count: 1 }));
    }
    if (ui.action === "compare") {
      const ids = [...new Set(ui.ids)];
      const found = ids.length >= 2 && ids.length <= 4 ? await Promise.all(ids.map(known)) : [];
      if (found.length !== ids.length || found.length < 2 || found.some((i) => !i) || !flow.catalog.compare || !stages.compare) return finish(say("sorry"));
      const items = found as CatalogItem[];
      toBrowse();
      const cards = plain(items.map((it, i) => toCard(it, i, s.slots)));
      if (b.cards.length === 0) b.cards = cards; // otherwise the list stays, so "back" returns to it
      const shown = await showComparison(items, cards);
      return shown ?? finish(say("sorry"));
    }
    if (ui.action === "add") {
      const found = await catalog.get(ui.id);
      const station = found?.attrs.kind === "station" && found.attrs.stock !== false ? found : null;
      const item = station ?? (await known(ui.id));
      if (!item) return finish(say("sorry"));
      // A ticket priced per pair of stations needs the destination first.
      if (item.attrs.fare === "od" && !s.slots.destination && hasReply(replies, "ask_destination")) return finish(say("ask_destination"));
      if (s.state !== "BROWSE" && s.state !== "COMPARE") toBrowse();
      return chooseCard(item.id, ui.qty);
    }
    if (ui.action === "remove" || ui.action === "quantity") {
      const line = several ? s.cart.find((l) => l.id === ui.id) : undefined;
      if (!line) return finish(say("sorry"));
      return changeLine(line.key ?? line.id, ui.action === "remove" ? "remove" : ui.qty);
    }
    if (ui.action === "checkout") return several && s.cart.length ? checkout() : finish(say("sorry"));
    if (ui.action === "extra") {
      // An extra goes with what the customer already chose; with nothing chosen yet it does nothing.
      const item = await catalog.get(ui.id);
      if (!item || item.attrs.kind !== "addon" || item.attrs.stock === false || s.cart.length === 0 || (s.state !== "UPSELL" && s.state !== "CONFIRM")) return finish(say("sorry"));
      if (!b.lines.some((l) => l.id === item.id)) b.lines.push({ id: item.id, perUnit: false, ...(several ? { qty: 1, mods: {} } : {}) });
      await rebuildCart();
      b.offer = undefined; b.offerCard = undefined;
      if (s.state === "UPSELL") go("DECIDED");
      return finish(confirmText());
    }
    // "set": details the customer gave, as the assistant understood them. Only values the pack's own data allows; a critical one (the budget)
    // is still asked back ("Budget 40000, is that right?"), exactly as for a number heard by voice. A head count is taken as said.
    const accepted: SlotUpdate[] = [];
    const heldList: Held[] = [];
    for (const [slot, value] of Object.entries(ui.slots)) {
      const spec = specs.slots[slot];
      if (!spec) continue;
      let ok = false;
      if (spec.type === "entity" || spec.type === "choice") {
        ok = spec.values.some((v) => v.id === value && !v.closed);
        if (!ok && spec.values.some((v) => v.id === value && v.closed)) closedLabel = plainValue(spec, value, lang); // "not open yet", said in front of the next question
      }
      else if (typeof value === "number" && Number.isFinite(value)) {
        if (spec.type === "number") ok = !spec.allowed || spec.allowed.includes(value);
        else if (spec.type === "money") ok = value >= spec.min;
        else if (spec.type === "count") ok = Number.isInteger(value) && value >= spec.min && value <= spec.max;
      }
      if (!ok) continue;
      const from = s.slots[slot]?.value as string | number | undefined;
      const update: SlotUpdate = {
        slot, value, label: displayValue(spec, value, lang), confidence: 0.9, parserConfidence: 0.9,
        kind: from !== undefined && from !== value ? "corrected" : "filled",
        ...(from !== undefined && from !== value ? { from } : {}), reason: "understood by the assistant",
      };
      // A budget is asked back; a head count the customer plainly said ("me and my wife", "make it 3") is not: the screen shows it and it can be changed with a tap.
      if (flow.slots[slot]?.critical === true && spec.type !== "count") heldList.push({ update, kind: "critical" });
      else accepted.push(update);
    }
    if (!accepted.length && !heldList.length) {
      if (closedLabel && hasReply(replies, "not_open")) {
        const missing = missingRequired(slotSpecs, s.slots);
        return finish(missing[0] && hasReply(replies, `ask_${missing[0]}`) ? say(`ask_${missing[0]}`) : (b.lastReply?.trim().split(/(?<=[.!?।])\s+/).pop() ?? say("greet")));
      }
      events.push({ type: "speech.not_understood" }); // the voice side may stay quiet when this was other people talking, not the customer
      return finish(say("sorry"));
    }
    return afterSlots({ accepted, held: heldList[0] ?? null, rest: heldList.slice(1), matched: true });
  }

  // The customer taps a detail chip to change it (before paying).
  if (tap?.kind === "chip" && s.state === "SEATS") return finish(say("seats_help"));
  if (tap?.kind === "chip" && PRE_PAY.includes(s.state)) {
    delete s.slots[tap.value];
    dropOrder(); b.cards = [];
    b.expecting = tap.value;
    if (s.state !== "DISCOVER") go("NEED_SLOTS");
    const choices = optionsFor(tap.value);
    if (choices.length) { b.optionsFor = tap.value; b.options = choices; }
    // A slot with no question of its own (a defaulted one such as the date) is asked with its choices.
    return finish(hasReply(replies, `ask_${tap.value}`) ? say(`ask_${tap.value}`) : say("options"));
  }

  // A recovery option tapped while browsing, comparing or choosing is an answer for that slot, not a card.
  if (tap?.kind === "option" && pendingOptionsFor && PRE_PAY.includes(s.state) && shownOptions?.some((o) => o.id === tap.value)) {
    return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);
  }

  // An open yes/no question ("Did you mean Airport?", "Passengers: 2 adults. Is that right?").
  if (b.pending && PRE_PAY.includes(s.state)) {
    const p = b.pending;
    const tappedYes = tap?.kind === "option" && (tap.value === "yes" || tap.value === String(p.value));
    const tappedNo = tap?.kind === "option" && tap.value === "no";
    if (tappedYes || u?.intents.clearAffirm === true) {
      b.pending = undefined;
      return afterSlots({
        accepted: [{ ...p.update, confidence: 1, parserConfidence: 1, reason: "confirmed by the customer" }],
        held: null, rest: [], matched: true, confirmed: true,
      });
    }
    if (tappedNo || u?.intents.clearDeny === true) {
      b.pending = undefined;
      s.misses++;
      if (s.misses >= 2) return showOptions(p.slot);
      return afterSlots({ accepted: [], held: null, rest: [], matched: true });
    }
    if (!u?.updates.length) {
      // Not an answer: ask once more, then show tappable choices.
      s.misses++;
      if (s.misses >= 2) {
        b.pending = undefined;
        return showOptions(p.slot);
      }
      return recovery({ update: p.update, kind: p.kind === "critical" ? "critical" : "low" });
    }
    b.pending = undefined; // the customer gave a new value instead: handle it as usual
    b.queue = [];
  }

  if (intents.includes("repeat") && b.lastReply) return finish(b.lastReply);

  // Small talk ("hello", "can you hear me", "what are the options", "thanks"): answer it, then ask the current question
  // again. It is not a miss, so it never leads to "Sorry" or to the tap-one-below screen, and it changes nothing.
  const backAtTheEnd = (s.state === "UPSELL" || s.state === "CONFIRM") && wantsBack(input.text); // "show me the other options" is a way back there, not small talk
  const leaving = CHOSEN.includes(s.state) && wantsChoices(input.text);
  const talk =
    !b.pending && !tap && !backAtTheEnd && !leaving && u && u.updates.length === 0
      ? (["hear", "help", "thanks", "greet"] as const).find((k) => intents.includes(k))
      : undefined;
  if (talk) {
    if (s.state === "IDLE") await start();
    const missing = missingRequired(slotSpecs, s.slots);
    const lastSentence = (text?: string) => text?.trim().split(/(?<=[.!?।])\s+/).pop();
    if (s.state === "DISCOVER" && missing[0]) b.expecting = missing[0];
    // The question to ask again: the next missing detail, or the last sentence of what was said (usually its question).
    const question =
      s.state === "DISCOVER" && missing[0] && hasReply(replies, `ask_${missing[0]}`) ? say(`ask_${missing[0]}`) : (lastSentence(b.lastReply) ?? say("greet"));
    if (talk === "help") {
      const slot = s.state === "DISCOVER" ? missing[0] : undefined;
      const choices = slot ? optionsFor(slot) : [];
      if (slot && choices.length) {
        b.optionsFor = slot;
        b.options = choices;
        events.push({ type: "recovery.options_shown", slot });
        return finish(say("smalltalk_help"));
      }
      return finish(say("smalltalk_help_choose"));
    }
    const first = say(talk === "hear" ? "smalltalk_hear" : talk === "thanks" ? "smalltalk_thanks" : "smalltalk_hello");
    return finish(limitSentences(`${first} ${question}`));
  }

  // --- one step of the flow, by state ----------------------------------------------------------
  if (s.state === "IDLE") {
    await start();
    if (!u && !tap) return finish(say("greet"));
    if (!u && button === TAP.start) return finish(say("greet"));
    u = u ?? undefined;
  }

  /** Back to the choices, whatever was picked dropped (several-products shops keep the order and go back to the shelves). */
  const backToChoices = async (event: "DENY" | "REBROWSE"): Promise<TurnResult> => {
    if (several) {
      // "No, add more": back to the shelves, the order kept.
      s.state = "BROWSE";
      dropOrder();
      if (!b.cards.length) b.cards = await searchCards(s.slots);
      b.compare = undefined;
      b.compareCards = undefined;
      return finish(hasReply(replies, "what_else") ? say("what_else") : say("results", { ...slotVars(s.slots), count: b.cards.length }));
    }
    go(event);
    s.cart = []; b.lines = []; b.offer = undefined; b.offerCard = undefined;
    events.push({ type: "cart.updated", total: 0, lines: 0 });
    return browseReply();
  };

  /** Another product was named: what was chosen is dropped and that one is taken, with the details already given. */
  const switchTo = async (id: string): Promise<TurnResult> => {
    s.state = "BROWSE";
    s.cart = []; b.lines = []; b.offer = undefined; b.offerCard = undefined;
    events.push({ type: "cart.updated", total: 0, lines: 0 });
    return chooseCard(id);
  };
  /** At the offer or the review of a one-product counter, the other product the customer now asks for. */
  const changedTo = async (): Promise<string | undefined> => {
    const current = b.seats?.item ?? b.lines[0]?.id;
    return !several && !tap && u && current && !ASKS_ABOUT.test(input.text ?? "") ? otherFilm(current) : undefined;
  };

  // "Change my seats", a seat number or another show time, said at the offer or the review: the seat map takes it from here.
  if (b.seats && !tap && input.text && (s.state === "UPSELL" || s.state === "CONFIRM")) {
    const item = await catalog.get(b.seats.item);
    const hall = item ? hallFor(item) : null;
    const time = item ? showInText(input.text, showTimes(item.attrs)) : undefined;
    if (item && hall && (WANTS_SEATS.test(input.text) || seatsInText(input.text, hall).length > 0 || (time && time !== b.seats.time))) {
      s.state = "SEATS";
      seatMap = await buildSeatMap();
    }
  }

  switch (s.state) {
    case "DISCOVER":
      return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);

    case "BROWSE": {
      if (tap?.kind === "option") return chooseCard(tap.value);
      if (u) {
        if (intents.includes("compare") && stages.compare) {
          const r = await compareCards();
          if (r) return r;
        }
        const pick = ordinal();
        if (pick !== null && b.cards[pick]) return chooseCard(b.cards[pick].id);
        if (u.updates.length) {
          // "Two tickets for Chola Moon": at a counter that shows everything, the name is the choice and the rest are its details.
          const picked = flow.catalog.showAtStart ? cardByName(b.cards) : undefined;
          if (picked) {
            apply(ingest(pendingOptionsFor).accepted);
            return chooseCard(picked.id);
          }
          return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);
        }
        if (intents.includes("ask_price") && b.cards[0]) {
          return finish(say("price", { item: b.cards[0].title, price: inr(b.cards[0].price ?? 0) }));
        }
        const named = cardByName(b.cards) ?? (flow.catalog.showAtStart ? await namedProduct() : undefined);
        if (named) return chooseCard(named.id);
        if (wantsFilms(input.text) || wantsBack(input.text)) return browseReply();
      }
      return miss(missingRequired(slotSpecs, s.slots));
    }

    case "COMPARE": {
      if (tap?.kind === "option") return chooseCard(tap.value);
      if (button === TAP.back || u?.intents.clearDeny) {
        go("BACK");
        return finish(say("results", { ...slotVars(s.slots), count: b.cards.length }));
      }
      if (intents.includes("compare") && stages.compare && b.compare) return finish(b.compare.reason ?? say("sorry"));
      const pick = ordinal();
      const list = b.compareCards ?? b.cards;
      if (pick !== null && list[pick]) return chooseCard(list[pick].id);
      if (u?.updates.length) return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);
      return miss(missingRequired(slotSpecs, s.slots));
    }

    case "SEATS": {
      const item = b.seats ? await catalog.get(b.seats.item) : null;
      const hall = item ? hallFor(item) : null;
      if (!b.seats || !item || !hall) {
        s.state = "BROWSE";
        return browseReply();
      }
      const seats = b.seats;
      const need = qtyOf(s.slots);
      const quantity = flow.catalog.quantityFrom;
      const leave = () => {
        s.state = "BROWSE";
        s.cart = []; b.lines = [];
        events.push({ type: "cart.updated", total: 0, lines: 0 });
        return browseReply();
      };
      if (button.startsWith("seat:")) {
        const seat = button.slice(5);
        if (!validSeat(seat, hall)) return finish(say("seats_help"));
        const picked = seats.picked.includes(seat) ? seats.picked.filter((x) => x !== seat) : [...seats.picked, seat].slice(-need);
        if (!(await holdSeats(picked))) return finish(say("seat_taken", { seats: seat }));
        seats.picked = picked;
        return seatsChanged();
      }
      if (button.startsWith("show:")) return openSeats(item, undefined, button.slice(5));
      if (button.startsWith("tickets:") && quantity) {
        const n = Number(button.slice(8));
        const spec = specs.slots[quantity];
        if (spec?.type !== "count" || !Number.isInteger(n) || n < spec.min || n > spec.max) return finish(say("seats_help"));
        s.slots[quantity] = { value: n, confidence: 1, source: "tap", confirmed: true };
        return openSeats(item);
      }
      if (button === TAP.back) return leave();
      if (u && input.text) {
        const other = await otherFilm(item.id);
        if (other) return switchTo(other);
        if (leaving) return leave();
        const time = showInText(input.text, showTimes(item.attrs));
        if (time && time !== seats.time) return openSeats(item, rowWish(input.text), time);
        const named = seatsInText(input.text, hall);
        if (named.length) {
          const picked = [...named, ...seats.picked.filter((x) => !named.includes(x))].slice(0, need);
          if (!(await holdSeats(picked))) return finish(say("seat_taken", { seats: named.join(", ") }));
          seats.picked = picked;
          return seatsChanged();
        }
        const wish = rowWish(input.text);
        if (wish) return openSeats(item, wish);
        const count = u.updates.find((x) => x.slot === quantity);
        if (count && Number(count.value) !== need) {
          apply([count], true);
          return openSeats(item);
        }
      }
      if (button === TAP.seatsDone || button === TAP.yes || u?.intents.clearAffirm === true) {
        if (seats.picked.length !== need) return finish(say("seats_pick", { n: need - seats.picked.length }));
        if (!(await holdSeats(seats.picked))) return openSeats(item, undefined, undefined, "seats_gone");
        s.state = "UPSELL";
        return offerThenConfirm(item);
      }
      if (u?.intents.clearDeny) return leave();
      return finish(say("seats_help"));
    }

    case "UPSELL": {
      if (button === TAP.back || wantsChoices(input.text)) return backToChoices("REBROWSE");
      const other = await changedTo();
      if (other) return switchTo(other);
      const yes = button === TAP.addonYes || u?.intents.clearAffirm === true;
      const no = button === TAP.addonNo || u?.intents.clearDeny === true;
      if (!yes && !no && u?.updates.length) return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);
      if (!yes && !no && b.offerAsked < 2 && b.offerCard) {
        b.offerAsked++; // one clarification, then it counts as no: the offer is never repeated
        return finish(say("upsell", { offer: b.offerCard.title, price: inr(b.offerCard.price ?? 0) }));
      }
      if (yes && b.offer) {
        const main = b.lines.find((l) => lineKey(l) === b.last);
        b.lines.push({ id: b.offer.id, perUnit: b.offer.perUnit, ...(several ? { qty: b.offer.perUnit ? (main?.qty ?? 1) : 1, mods: {} } : {}) });
        await rebuildCart();
      }
      b.offer = undefined;
      b.offerCard = undefined;
      go("DECIDED");
      return finish(confirmText());
    }

    case "CONFIRM": {
      // "Go back" or "show the options" at the review is a no: back to the choices, in every pack.
      const goBack = button === TAP.back || wantsChoices(input.text);
      const other = goBack ? undefined : await changedTo();
      if (other) return switchTo(other);
      const yes = !goBack && (button === TAP.yes || u?.intents.clearAffirm === true);
      const no = goBack || button === TAP.no || u?.intents.clearDeny === true;
      if (yes) {
        // The seats must still be the customer's at the moment of ordering.
        if (b.seats && ports.seats && (b.seats.picked.length !== qtyOf(s.slots) || !(await holdSeats(b.seats.picked)))) {
          const item = await catalog.get(b.seats.item);
          if (item) return openSeats(item, undefined, undefined, "seats_gone");
        }
        for (const [name, def] of Object.entries(flow.slots)) if (def.critical && s.slots[name]) s.slots[name].confirmed = true;
        go("AFFIRM");
        b.orderId = (opts.newOrderId ?? (() => `AIVA-${String(Math.floor(Math.random() * 9000) + 1000)}`))();
        const start = await ports.payment.createQr({ orderId: b.orderId, total: total() });
        b.qr = start.qr || undefined;
        b.pay = { method: start.method ?? "demo", ...(start.ref ? { ref: start.ref } : {}), ...(start.test ? { test: true } : {}), ...(start.fallback ? { fallback: true } : {}) };
        b.unpaid = undefined;
        b.receiptUrl = undefined;
        b.receiptFailed = undefined;
        events.push({ type: "order.created", orderId: b.orderId, total: total() });
        if (b.seats && ports.seats) {
          await ports.seats.book(input.sessionId, b.orderId, now() + (b.pay.method === "counter" ? SEAT_COUNTER_MS : SEAT_PAY_MS));
          if (b.pay.method === "none") await ports.seats.sell(b.orderId);
        }
        if (b.pay.method === "none") {
          // Nothing to pay: straight to the receipt, the order recorded.
          go("PAID");
          b.receiptUrl = await saveReceipt(false);
          return finish(say("bill_none", { order: b.orderId }));
        }
        return finish(payText());
      }
      if (no) return backToChoices("DENY");
      // A billing counter keeps taking items while the bill is on screen.
      const next = u && several && flow.catalog.showAtStart ? await namedProduct() : undefined;
      if (next) {
        apply(ingest(pendingOptionsFor).accepted);
        s.state = "BROWSE";
        return chooseCard(next.id);
      }
      if (u?.updates.length) return afterSlots(ingest(pendingOptionsFor), pendingOptionsFor);
      return finish(say("need_yes")); // only a clear yes continues
    }

    case "PAY": {
      const method = b.pay?.method ?? "demo";
      /** On to the receipt, with an address for it when there is somewhere to keep it. */
      const toReceipt = async (unpaid: boolean): Promise<TurnResult> => {
        b.unpaid = unpaid || undefined;
        b.receiptUrl = await saveReceipt(unpaid);
        go("PAID");
        if (ports.receipts?.phone === false) return finish(say("bill_none", { order: b.orderId! }));
        return finish(say(unpaid ? "bill_unpaid" : "bill"));
      };
      const paid = async () => {
        events.push({ type: "payment.success", orderId: b.orderId! });
        if (b.seats) await ports.seats?.sell(b.orderId!);
        return toReceipt(false);
      };
      // Only the demo has a button that says it was paid. A real payment is what the provider says, nothing the screen or a voice can claim.
      if (button === TAP.paySuccess && method === "demo" && b.orderId) {
        await ports.payment.simulateSuccess(b.orderId);
        return paid();
      }
      if (input.system === "payment_check" && method === "stripe" && b.pay?.ref && b.orderId) {
        const state = await ports.payment.status?.(b.pay.ref);
        if (state === "paid") return paid();
        if (state === "expired" || state === "failed") {
          b.pay = { method: "counter", fallback: true };
          b.qr = undefined;
          return finish(payText());
        }
        return finish(payText(), false);
      }
      if (button === TAP.atCounter && method === "counter" && b.orderId) return toReceipt(true);
      // By voice as by the button: "go back" returns to the review, asking for the choices goes on to them. Nothing is paid either way.
      if (button === TAP.back || leaving) {
        if (b.pay?.ref && b.orderId) {
          if ((await ports.payment.status?.(b.pay.ref)) === "paid") return paid(); // paid a moment ago: never lose that
          await ports.payment.cancel?.(b.pay.ref);
        }
        if (b.seats && b.orderId) await ports.seats?.unbook(b.orderId);
        go("BACK");
        if (leaving && (wantsFilms(input.text) || WANTS_MENU.test(input.text ?? ""))) return backToChoices("DENY");
        return finish(confirmText());
      }
      return finish(payText());
    }

    case "BILL": {
      // The receipt and the ticket details go to the customer's phone. The number comes from the keypad on screen (a tap), or is said or
      // typed as a sentence; a number heard is read back and sent only after a yes.
      const receiptText = () => {
        const lines = s.cart.map((l) => `${l.qty} x ${l.label}: Rs ${inr(l.unitPrice * l.qty)}`);
        // The details (kind, budget) describe the last search, so with several products they would mislabel the order.
        const details = several ? [] : Object.entries(slotVars(s.slots)).filter(([k]) => k !== "n").map(([, v]) => String(v));
        return [`AIVA receipt ${b.orderId}`, ...lines, ...(details.length ? [details.join(" | ")] : []), `Total: Rs ${inr(total())}`, b.pay?.method === "none" ? "Nothing to pay." : b.unpaid ? "Please pay at the counter." : "Show this message at the gate.", ...(b.receiptUrl ? [b.receiptUrl] : [])].join("\n");
      };
      const send = async (channel: "whatsapp" | "email" | "sms", to: string, done: () => string) => {
        b.pendingPhone = undefined;
        let simulated: boolean, queued: boolean | undefined;
        try {
          ({ simulated, queued } = await ports.notify.send(channel, to, { orderId: b.orderId!, total: total(), message: receiptText() }));
        } catch (err) {
          console.error("receipt: not sent:", (err as Error).message);
          b.receiptFailed = true;
          return finish(say("bill_failed"));
        }
        events.push({ type: "bill.sent", channel, simulated });
        go("DONE");
        s.meta = { ...s.meta, brain: b };
        return close("completed", queued ? say("bill_queued") : done()); // not through yet: it is tried again, and nothing is claimed
      };
      // A phone number gets it by WhatsApp, or by SMS where that is what is set up.
      const sendTo = (phone: string) => {
        const channels = ports.receipts?.channels();
        return send(!channels?.whatsapp && channels?.sms ? "sms" : "whatsapp", phone, () => say("bill_sent", { last2: phone.slice(-2) }));
      };
      const email = tap?.kind === "button" ? emailFromTap(tap.value) : null;
      if (email !== null) {
        if (!ports.receipts?.channels().email || !b.orderId || !/^[^\s@,;<>]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email)) return finish(say("bill"));
        return send("email", email, () => say("email_sent"));
      }
      // A counter that takes no numbers: nothing said or typed is read as one.
      if (ports.receipts?.phone === false) {
        if (button === TAP.skipBill || button === TAP.done || u?.intents.clearDeny) {
          go("DONE");
          return close("completed", say("end"));
        }
        return finish(say("bill_none", { order: b.orderId! }));
      }
      const digits = tap?.kind === "button" ? phoneFromTap(tap.value) : null;
      if (digits !== null) {
        if (!/^\d{10}$/.test(digits) || !b.orderId) return finish(say("bill"));
        return sendTo(digits);
      }
      if (b.pendingPhone && b.orderId) {
        if (button === TAP.yes || (u?.intents.clearAffirm === true && !input.text?.match(/\d/))) return sendTo(b.pendingPhone);
        if (button === TAP.no || u?.intents.clearDeny === true) {
          b.pendingPhone = undefined;
          return finish(say("bill"));
        }
      }
      if (input.text && b.orderId) {
        const said = digitsFromSpeech(input.text);
        const phone = indianMobile(said);
        if (phone) {
          b.pendingPhone = phone;
          return finish(say("bill_confirm", { phone: readable(phone), phoneSpoken: spoken(phone) }));
        }
        if (said.length >= 3 && !u?.intents.clearDeny) return finish(say("bill_digits", { n: said.length }));
      }
      if (button === TAP.skipBill || button === TAP.done || u?.intents.clearDeny) {
        go("DONE");
        return close("completed", say("end"));
      }
      return finish(say("bill"));
    }
  }
  return finish(say("sorry"));
}
