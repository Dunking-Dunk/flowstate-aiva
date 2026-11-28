import type {
  BusEvent,
  Card,
  CartLine,
  Chip,
  CompareTable,
  FlowState,
  LangCode,
  Option,
  TurnInput,
  TurnResult,
  ViewModel,
} from "../../src/core/types";

/**
 * STUB ENGINE (task 2.0). A scripted stand-in for the brain so every kiosk screen can be
 * clicked through with no engine. Open the kiosk with ?stub=1 (add &pack=tv-retail for TVs).
 * It is NOT the brain: rules here are crude on purpose. All fares, TVs and prices are demo data.
 *
 * View conventions the screens rely on (Part 1 please keep them, or tell Part 2):
 *  - UPSELL: view.cards[0] is the one add-on offer.
 *  - options present: the misheard screen (tappable choices for one slot).
 *  - banner "staff_requested": the staff handoff screen.
 *  - order.created event (at PAY) carries the order id used by the receipt.
 */

type Pack = "ticketing" | "tv-retail";

interface StubSession {
  pack: Pack;
  state: FlowState;
  slots: Record<string, string>;
  misses: number;
  cart: CartLine[];
  chosen?: Card;
  upsellShown: boolean;
  orderId?: string;
  compare?: { cards: Card[]; table: CompareTable };
  staff: boolean;
  lastReply: string;
}

const STATIONS = ["Central", "Central Park", "Sector 12", "Airport", "Old Fort", "University"];
const FARES = [
  { id: "single", title: "Single journey", subtitle: "Valid today, one way", each: 40, badge: "Best match" },
  { id: "return", title: "Return journey", subtitle: "Go and come back today", each: 75, badge: "Return" },
  { id: "daypass", title: "Day pass", subtitle: "Unlimited rides until midnight", each: 120, badge: "All day" },
];
const TVS = [
  { id: "nova50", title: "Nova 50", size: 50, price: 48000, panel: "QLED", hz: 120 },
  { id: "vista50", title: "Vista 50", size: 50, price: 42000, panel: "LED", hz: 60 },
  { id: "nova55", title: "Nova 55", size: 55, price: 49500, panel: "QLED", hz: 120 },
  { id: "aura55", title: "Aura 55", size: 55, price: 46000, panel: "LED", hz: 60 },
  { id: "aura43", title: "Aura 43", size: 43, price: 28000, panel: "LED", hz: 60 },
];
const NUMBERS: Record<string, number> = {
  one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, chaar: 4, char: 4, five: 5, paanch: 5,
};

const REPLIES: Record<string, Record<"en" | "hi" | "hinglish", string>> = {
  greet: {
    en: "Namaste. Where would you like to go?",
    hi: "नमस्ते। आपको कहाँ जाना है?",
    hinglish: "Namaste. Aapko kahan jaana hai?",
  },
  greetTv: {
    en: "Namaste. What size TV and what budget?",
    hi: "नमस्ते। कितने इंच का टीवी और बजट कितना है?",
    hinglish: "Namaste. Kitne inch ka TV aur budget kitna hai?",
  },
  askDest: { en: "Which station are you going to?", hi: "किस स्टेशन जाना है?", hinglish: "Kaunse station jaana hai?" },
  askPax: { en: "How many tickets?", hi: "कितने टिकट चाहिए?", hinglish: "Kitne ticket chahiye?" },
  askSize: { en: "What screen size, in inches?", hi: "कितने इंच की स्क्रीन?", hinglish: "Kitne inch ki screen?" },
  askBudget: { en: "What is your budget?", hi: "आपका बजट कितना है?", hinglish: "Aapka budget kitna hai?" },
  fares: {
    en: "{n} tickets to {d}. Which ticket would you like?",
    hi: "{d} के लिए {n} टिकट। कौन सा टिकट चाहिए?",
    hinglish: "{d} ke liye {n} ticket. Kaunsa ticket chahiye?",
  },
  tvs: {
    en: "Here are {k} TVs that fit. Say “compare the first two” or tap one.",
    hi: "ये {k} टीवी सही हैं। “पहले दो compare करो” बोलें या एक छूएँ।",
    hinglish: "Ye {k} TV fit hain. “Pehle do compare karo” boliye ya ek tap kariye.",
  },
  compare: {
    en: "The {a} is smoother for sports at 120 Hz. The {b} saves you ₹{save}.",
    hi: "{a} खेल के लिए 120 Hz पर बेहतर है। {b} से ₹{save} बचते हैं।",
    hinglish: "{a} sports ke liye 120 Hz pe smooth hai. {b} se ₹{save} bachte hain.",
  },
  sorry: {
    en: "Sorry, I didn’t catch that. Could you say it again?",
    hi: "माफ़ कीजिए, समझ नहीं आया। फिर से बोलेंगे?",
    hinglish: "Sorry, samajh nahi aaya. Phir se bolenge?",
  },
  options: {
    en: "Sorry, I didn’t catch the station. Please tap one below.",
    hi: "माफ़ कीजिए, स्टेशन समझ नहीं आया। नीचे से एक छूएँ।",
    hinglish: "Sorry, station samajh nahi aaya. Neeche se ek tap kariye.",
  },
  upsell: {
    en: "{offer}? It is ₹{price} more. Yes or no?",
    hi: "{offer}? ₹{price} ज़्यादा लगेगा। हाँ या नहीं?",
    hinglish: "{offer}? ₹{price} extra lagega. Haan ya nahi?",
  },
  confirm: {
    en: "{item}, total ₹{total}. Shall I go ahead?",
    hi: "{item}, कुल ₹{total}। आगे बढ़ें?",
    hinglish: "{item}, total ₹{total}. Aage badhein?",
  },
  pay: {
    en: "Scan to pay ₹{total}. This is a demo, so no money is taken.",
    hi: "₹{total} के लिए स्कैन करें। यह डेमो है, पैसे नहीं कटेंगे।",
    hinglish: "₹{total} ke liye scan kariye. Ye demo hai, paise nahi katenge.",
  },
  bill: {
    en: "Done! Want the receipt on WhatsApp? It’s optional.",
    hi: "हो गया! रसीद WhatsApp पर चाहिए? ज़रूरी नहीं है।",
    hinglish: "Ho gaya! Receipt WhatsApp pe chahiye? Optional hai.",
  },
  billSent: {
    en: "Receipt sent to the number ending {last2}. Have a good trip!",
    hi: "{last2} पर खत्म होने वाले नंबर पर रसीद भेज दी। यात्रा शुभ हो!",
    hinglish: "{last2} wale number pe receipt bhej di. Happy journey!",
  },
  end: { en: "Thank you! Have a good day.", hi: "धन्यवाद! आपका दिन शुभ हो।", hinglish: "Thank you! Aapka din accha ho." },
  staff: {
    en: "A staff member is on the way. Please wait here.",
    hi: "स्टाफ़ आ रहे हैं। कृपया यहीं रुकें।",
    hinglish: "Staff aa rahe hain. Please yahin rukiye.",
  },
  reprompt: {
    en: "Are you still there? Tap the mic or a card.",
    hi: "क्या आप अभी भी हैं? माइक या कार्ड छूएँ।",
    hinglish: "Kya aap abhi bhi hain? Mic ya card tap kariye.",
  },
};

function say(lang: LangCode, key: string, vars: Record<string, string | number> = {}): string {
  const table = REPLIES[key];
  const l = lang === "hi" || lang === "hinglish" ? lang : "en";
  return table[l].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

const inr = (n: number) => n.toLocaleString("en-IN");
const has = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${w}\\b`, "i").test(text));

const sessions = new Map<string, StubSession>();

function fresh(pack: Pack): StubSession {
  return { pack, state: "IDLE", slots: {}, misses: 0, cart: [], upsellShown: false, staff: false, lastReply: "" };
}

function parseTicketing(text: string, s: StubSession): boolean {
  let found = false;
  const lower = text.toLowerCase();
  const station = [...STATIONS].sort((a, b) => b.length - a.length).find((st) => lower.includes(st.toLowerCase()));
  if (station) {
    s.slots.destination = station;
    found = true;
  }
  const digit = lower.match(/\b(\d{1,2})\b/);
  const word = Object.keys(NUMBERS).find((w) => has(lower, [w]) && has(lower, ["ticket", "tickets", "log", "people", "adults", "adult", w]));
  const n = digit ? Number(digit[1]) : word ? NUMBERS[word] : 0;
  if (n > 0 && n < 20) {
    s.slots.passengers = String(n);
    found = true;
  }
  return found;
}

function parseTv(text: string, s: StubSession): boolean {
  let found = false;
  const lower = text.toLowerCase();
  const size = lower.match(/\b(32|43|50|55|65)\b/);
  if (size) {
    s.slots.size = size[1];
    found = true;
  }
  const budget = lower.match(/(\d{2,3})\s*(k|hazaar|hazar|thousand)/);
  if (budget) {
    s.slots.budget = String(Number(budget[1]) * 1000);
    found = true;
  } else if (has(lower, ["pachas"]) && has(lower, ["hazaar", "hazar"])) {
    s.slots.budget = "50000";
    found = true;
  }
  if (has(lower, ["cricket", "sports", "match"])) {
    s.slots.use_case = "Cricket";
    found = true;
  }
  return found;
}

function chips(s: StubSession): Chip[] {
  const labels: Record<string, string> =
    s.pack === "ticketing"
      ? { destination: "To", passengers: "Passengers", date_time: "When" }
      : { size: "Size", budget: "Budget", use_case: "For" };
  return Object.entries(s.slots).map(([slot, value]) => ({
    slot,
    label: labels[slot] ?? slot,
    value:
      slot === "passengers"
        ? `${value} ${value === "1" ? "adult" : "adults"}`
        : slot === "size"
          ? `${value} inch`
          : slot === "budget"
            ? `up to ₹${inr(Number(value))}`
            : value,
    confirmed: false,
  }));
}

function cards(s: StubSession): Card[] {
  if (s.pack === "ticketing") {
    const n = Number(s.slots.passengers ?? 1);
    return FARES.map((f) => ({
      id: f.id,
      title: f.title,
      subtitle: `${f.subtitle} · ₹${f.each} × ${n} · demo fare`,
      price: f.each * n,
      badges: [f.badge],
    }));
  }
  const size = Number(s.slots.size ?? 0);
  const budget = Number(s.slots.budget ?? Infinity);
  return TVS.filter((tv) => (!size || tv.size === size) && tv.price <= budget)
    .sort((a, b) => b.hz - a.hz)
    .slice(0, 3)
    .map((tv) => ({
      id: tv.id,
      title: tv.title,
      subtitle: `${tv.size} inch ${tv.panel} · ${tv.hz} Hz · demo price`,
      price: tv.price,
      badges: tv.hz >= 120 ? ["Good for sports"] : [],
    }));
}

function addon(s: StubSession): Card {
  if (s.pack === "ticketing") {
    const n = Number(s.slots.passengers ?? 1);
    return { id: "addon_return", title: "Make it a return", subtitle: `Come back today without queuing. +₹35 each, demo fare`, price: 35 * n };
  }
  return { id: "addon_mount", title: "Add a wall mount", subtitle: "Fitted on delivery, demo price", price: 1499 };
}

const total = (cart: CartLine[]) => cart.reduce((sum, l) => sum + l.unitPrice * l.qty, 0);

function view(s: StubSession, extra: Partial<ViewModel> = {}): ViewModel {
  return {
    state: s.state,
    // Rebuilt from the session on every reply, so a reprompt or partial keeps the add-on and table.
    cards:
      s.state === "BROWSE"
        ? cards(s)
        : s.state === "UPSELL"
          ? [addon(s)]
          : s.state === "COMPARE"
            ? (s.compare?.cards ?? cards(s))
            : [],
    compare: s.state === "COMPARE" ? s.compare?.table : undefined,
    chips: chips(s),
    cart: s.cart,
    total: total(s.cart),
    banner: s.staff ? "staff_requested" : undefined,
    ...extra,
  };
}

export function stubHandleTurn(input: TurnInput, pack: Pack = "ticketing"): TurnResult {
  let s = sessions.get(input.sessionId);
  if (!s) {
    s = fresh(pack);
    sessions.set(input.sessionId, s);
  }
  const lang = input.lang;
  const text = (input.text ?? "").trim();
  const tap = input.tap;
  const button = tap?.kind === "button" ? tap.value : "";
  const events: BusEvent[] = [];
  const out = (reply: string, extra: Partial<ViewModel> = {}): TurnResult => {
    s!.lastReply = reply;
    return { sessionId: input.sessionId, reply: { text: reply, lang }, view: view(s!, extra), events };
  };

  // Live partial transcripts: TV cards follow the words; nothing is said.
  if (input.partial) {
    if (s.pack === "tv-retail" && (s.state === "DISCOVER" || s.state === "BROWSE")) {
      const peek = { ...s, slots: { ...s.slots } };
      parseTv(text, peek);
      return { sessionId: input.sessionId, reply: { text: s.lastReply, lang }, view: { ...view(s), cards: cards(peek), chips: chips(peek) }, events: [{ type: "speech.partial", text }] };
    }
    return { sessionId: input.sessionId, reply: { text: s.lastReply, lang }, view: view(s), events: [{ type: "speech.partial", text }] };
  }

  // Idle clock from the kiosk.
  if (input.system === "idle_8s") return out(say(lang, "reprompt"), { banner: "reprompt" });
  if (input.system === "idle_30s" || button === "restart") {
    events.push({ type: "session.closed", reason: input.system ? "timeout" : "restart" });
    sessions.set(input.sessionId, fresh(s.pack));
    s = sessions.get(input.sessionId)!;
    return out(say(lang, s.pack === "ticketing" ? "greet" : "greetTv"));
  }

  // Staff handoff from anywhere.
  if (button === "staff" || has(text, ["staff", "salesperson", "insaan", "human"])) {
    s.staff = true;
    events.push({ type: "handoff.requested" });
    return out(say(lang, "staff"));
  }
  if (button === "staff_cancel") {
    s.staff = false;
    return out(s.lastReply);
  }

  // Customer taps a detail chip to change it.
  if (tap?.kind === "chip") {
    delete s.slots[tap.value];
    s.state = "DISCOVER";
    return out(say(lang, ask(s)));
  }

  const yes = button === "yes" || button === "addon_yes" || has(text, ["yes", "haan", "han", "ha", "theek", "ok", "okay", "हाँ"]);
  const no = button === "no" || button === "addon_no" || has(text, ["no", "nahi", "nahin", "नहीं"]);

  switch (s.state) {
    case "IDLE":
    case "END": {
      s.state = "DISCOVER";
      if (!text) return out(say(lang, s.pack === "ticketing" ? "greet" : "greetTv"));
      return discover(text);
    }
    case "DISCOVER":
      if (tap?.kind === "option") {
        s.slots.destination = tap.value;
        s.misses = 0;
        return next();
      }
      return discover(text);
    case "BROWSE":
    case "COMPARE": {
      if (s.pack === "tv-retail" && has(text, ["compare"])) {
        const [a, b] = cards(s);
        if (a && b) {
          s.state = "COMPARE";
          const ta = TVS.find((t) => t.id === a.id)!;
          const tb = TVS.find((t) => t.id === b.id)!;
          s.compare = {
            cards: [a, b],
            table: {
              columns: [ta.title, tb.title],
              rows: [
                { label: "Price (demo)", values: [`₹${inr(ta.price)}`, `₹${inr(tb.price)}`] },
                { label: "Screen", values: [`${ta.size} inch ${ta.panel}`, `${tb.size} inch ${tb.panel}`] },
                { label: "Motion", values: [`${ta.hz} Hz`, `${tb.hz} Hz`] },
              ],
              reason: `${ta.title} is better for cricket; ${tb.title} is cheaper.`,
            },
          };
          return out(say(lang, "compare", { a: ta.title, b: tb.title, save: inr(ta.price - tb.price) }));
        }
      }
      const list = cards(s);
      const picked =
        (tap?.kind === "option" && list.find((c) => c.id === tap.value)) ||
        (has(text, ["first", "pehla", "pehle", "single"]) && list[0]) ||
        (has(text, ["second", "doosra", "dusra", "return"]) && list[1]) ||
        undefined;
      if (!picked) {
        if (s.pack === "tv-retail" && text && parseTv(text, s)) return next();
        return out(say(lang, "sorry"));
      }
      s.chosen = picked;
      s.cart = [{ id: picked.id, label: picked.title, unitPrice: picked.price ?? 0, qty: 1 }];
      events.push({ type: "cart.updated", total: total(s.cart), lines: 1 });
      s.state = "UPSELL";
      s.upsellShown = true;
      const offer = addon(s);
      return out(say(lang, "upsell", { offer: offer.title, price: inr(offer.price ?? 0) }), { cards: [offer] });
    }
    case "UPSELL": {
      if (yes) {
        const offer = addon(s);
        s.cart.push({ id: offer.id, label: offer.title, unitPrice: offer.price ?? 0, qty: 1 });
        events.push({ type: "cart.updated", total: total(s.cart), lines: s.cart.length });
      } else if (!no) {
        const offer = addon(s);
        return out(say(lang, "upsell", { offer: offer.title, price: inr(offer.price ?? 0) }), { cards: [offer] });
      }
      s.state = "CONFIRM";
      return out(say(lang, "confirm", { item: s.cart.map((l) => l.label).join(" + "), total: inr(total(s.cart)) }));
    }
    case "CONFIRM": {
      if (yes) {
        s.state = "PAY";
        s.orderId = `AIVA-${String(Math.floor(Math.random() * 9000) + 1000)}`;
        events.push({ type: "order.created", orderId: s.orderId, total: total(s.cart) });
        return out(say(lang, "pay", { total: inr(total(s.cart)) }), {
          banner: "demo_payment",
          paymentQr: `DEMO-UPI-NOT-PAYABLE:${s.orderId}:${total(s.cart)}`,
        });
      }
      if (no) {
        s.state = "BROWSE";
        s.cart = [];
        return next();
      }
      return out(say(lang, "confirm", { item: s.cart.map((l) => l.label).join(" + "), total: inr(total(s.cart)) }));
    }
    case "PAY": {
      if (button === "back") {
        s.state = "CONFIRM";
        return out(say(lang, "confirm", { item: s.cart.map((l) => l.label).join(" + "), total: inr(total(s.cart)) }));
      }
      if (button === "pay_success") {
        s.state = "BILL";
        events.push({ type: "payment.success", orderId: s.orderId! });
        return out(say(lang, "bill"));
      }
      return out(s.lastReply, { banner: "demo_payment", paymentQr: `DEMO-UPI-NOT-PAYABLE:${s.orderId}:${total(s.cart)}` });
    }
    case "BILL": {
      if (button.startsWith("phone:")) {
        const digits = button.slice(6);
        events.push({ type: "bill.sent", channel: "whatsapp", simulated: true });
        s.state = "END";
        events.push({ type: "session.closed", reason: "completed" });
        return out(say(lang, "billSent", { last2: digits.slice(-2) }));
      }
      if (button === "skip_bill" || button === "done" || no) {
        s.state = "END";
        events.push({ type: "session.closed", reason: "completed" });
        return out(say(lang, "end"));
      }
      return out(say(lang, "bill"));
    }
  }
  return out(say(lang, "sorry"));

  function ask(st: StubSession): string {
    if (st.pack === "ticketing") return !st.slots.destination ? "askDest" : "askPax";
    return !st.slots.size ? "askSize" : "askBudget";
  }

  function discover(t: string): TurnResult {
    const ok = s!.pack === "ticketing" ? parseTicketing(t, s!) : parseTv(t, s!);
    if (!ok) {
      s!.misses += 1;
      if (s!.pack === "ticketing" && s!.misses >= 2 && !s!.slots.destination) {
        const options: Option[] = STATIONS.slice(0, 3).map((st) => ({ id: st, label: st }));
        events.push({ type: "recovery.options_shown", slot: "destination" });
        return out(say(lang, "options"), { options });
      }
      return out(say(lang, "sorry"));
    }
    s!.misses = 0;
    return next();
  }

  function next(): TurnResult {
    const st = s!;
    const done = st.pack === "ticketing" ? st.slots.destination && st.slots.passengers : st.slots.size && st.slots.budget;
    if (!done) {
      st.state = "DISCOVER";
      return out(say(lang, ask(st)));
    }
    if (st.pack === "ticketing") st.slots.date_time ??= "Today";
    st.state = "BROWSE";
    return st.pack === "ticketing"
      ? out(say(lang, "fares", { n: st.slots.passengers, d: st.slots.destination }))
      : out(say(lang, "tvs", { k: cards(st).length }));
  }
}
