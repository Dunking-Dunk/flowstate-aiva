import type { FlowState, LangCode } from "@/core/types";
import type { LogRecord } from "@/modules/analytics/records";

/** Turns the event log into what the dashboard shows (PLAN 8). Pure, so it is easy to test. */

export const FUNNEL_STEPS = ["Started", "Saw options", "Chose one", "Reviewed order", "Reached payment", "Paid"];
const PAID = FUNNEL_STEPS.length - 1;

/** The funnel step a flow state proves was reached. COMPARE is optional, so it counts as options. */
const STEP_OF_STATE: Record<FlowState, number> = {
  IDLE: 0,
  DISCOVER: 0,
  BROWSE: 1,
  COMPARE: 1,
  SEATS: 2,
  UPSELL: 2,
  CONFIRM: 3,
  PAY: 4,
  BILL: PAID,
  END: PAID,
};

export type Outcome = "Paid" | "Staff called" | "Timed out" | "Started over" | "In progress" | "Left";

export interface SessionSummary {
  id: string;
  pack: string;
  lang: LangCode;
  startedAt: number;
  lastAt: number;
  step: number; // index into FUNNEL_STEPS: the furthest one reached
  outcome: Outcome;
}

export interface Tally {
  label: string;
  count: number;
}

/** One group of "what shoppers asked for": details the kiosk understood, never their words. */
export interface Asked {
  title: string;
  rows: Tally[];
}

export interface Struggle {
  detail: string;
  tapOptions: number; // times tap options had to be shown
  corrected: number; // times the shopper changed it
}

export interface Stats {
  sessions: number;
  orders: number;
  conversion: number | null; // orders / sessions, null with no sessions
  paid: number;
  salesValue: number; // total of paid demo orders, in rupees
  noStaff: number; // sessions that never called staff
  notEnglish: number;
  asked: Asked[];
  struggled: Struggle[];
  handoffs: number;
  /** Times the language model failed (timeout, error, bad reply) and the rules answered instead. */
  modelProblems: number;
  funnel: { label: string; count: number }[];
  biggestDrop: { from: string; to: string; lost: number } | null;
  languages: { lang: LangCode; count: number }[];
  recent: SessionSummary[];
  hasSampleData: boolean;
}

interface Working extends Omit<SessionSummary, "outcome"> {
  ordered: boolean;
  total: number; // of the latest order
  paid: boolean;
  staff: boolean;
  slots: Map<string, unknown>; // the latest understood value of each detail
  closed?: "completed" | "timeout" | "restart" | "staff";
}

const ASKED: { slot: string; title: string; label: (value: unknown) => string }[] = [
  { slot: "destination", title: "Station", label: (v) => titleCase(String(v)) },
  { slot: "size", title: "TV size", label: (v) => `${v} inch` },
  { slot: "budget", title: "TV budget", label: (v) => budgetBand(Number(v)) },
  { slot: "use_case", title: "TV use", label: (v) => titleCase(String(v)) },
];

const DETAIL: Record<string, string> = {
  destination: "Destination",
  passengers: "Passengers",
  date_time: "Travel day",
  size: "TV size",
  budget: "Budget",
  use_case: "TV use",
  choice: "Choosing an item",
};

/** "old-fort" -> "Old Fort" */
const titleCase = (id: string) => id.replace(/[-_]/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());

function budgetBand(rupees: number): string {
  if (rupees <= 30_000) return "Up to ₹30,000";
  return rupees <= 50_000 ? "₹30,001 to ₹50,000" : "Above ₹50,000";
}

const byCount = (counts: Map<string, number>): Tally[] =>
  [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

export function computeStats(
  records: LogRecord[],
  opts: { pack?: string; shop?: string; now?: number; activeMs?: number; recent?: number } = {},
): Stats {
  const { pack, shop, now = Date.now(), activeMs = 120_000, recent = 20 } = opts;
  const all: Working[] = [];
  const byId = new Map<string, Working>(); // the latest shopper seen under each id
  let modelProblems = 0;
  const struggles = new Map<string, { tapOptions: number; corrected: number }>();
  const struggle = (slot: string) => {
    const entry = struggles.get(slot) ?? { tapOptions: 0, corrected: 0 };
    struggles.set(slot, entry);
    return entry;
  };

  for (const r of records) {
    if (pack && r.pack !== pack) continue;
    if (shop && (r.shopId || "demo") !== shop) continue; // a shop's numbers are its own; a record from before shops existed is the demo shop's
    let s = byId.get(r.sessionId);
    // A close with nothing before it (start over on an unused kiosk) is not a shopper.
    if (!s && r.type === "session.closed") continue;
    // The kiosk can reuse an id for the next shopper; anything after a close is a new one.
    if (!s || (s.closed && r.type !== "session.closed")) {
      s = {
        id: r.sessionId, pack: r.pack, lang: r.lang, startedAt: r.ts, lastAt: r.ts, step: 0,
        ordered: false, total: 0, paid: false, staff: false, slots: new Map(),
      };
      byId.set(r.sessionId, s);
      all.push(s);
    }
    s.lang = r.lang;
    s.startedAt = Math.min(s.startedAt, r.ts);
    s.lastAt = Math.max(s.lastAt, r.ts);
    const reach = (step: number) => (s.step = Math.max(s.step, step));

    switch (r.type) {
      case "turn.state":
        // "BILL" and "END" count only with a successful payment, recorded separately.
        reach(Math.min(STEP_OF_STATE[r.state] ?? 0, PAID - 1));
        break;
      case "cart.updated":
        if (r.lines > 0) reach(2);
        break;
      case "order.created":
        s.ordered = true;
        s.total = r.total;
        reach(4);
        break;
      case "payment.success":
        s.paid = true;
        reach(PAID);
        break;
      case "handoff.requested":
        s.staff = true;
        break;
      case "recovery.options_shown":
        struggle(r.slot).tapOptions++;
        break;
      case "slot.filled":
        s.slots.set(r.slot, r.value);
        break;
      case "slot.corrected":
        s.slots.set(r.slot, r.to);
        struggle(r.slot).corrected++;
        break;
      case "module.degraded":
        modelProblems++;
        break;
      case "session.closed":
        s.closed = r.reason;
        break;
    }
  }

  const count = (test: (s: Working) => boolean) => all.filter(test).length;
  const funnel = FUNNEL_STEPS.map((label, step) => ({ label, count: count((s) => s.step >= step) }));

  let biggestDrop: Stats["biggestDrop"] = null;
  for (let i = 1; i < funnel.length; i++) {
    const lost = funnel[i - 1].count - funnel[i].count;
    if (lost > (biggestDrop?.lost ?? 0)) biggestDrop = { from: funnel[i - 1].label, to: funnel[i].label, lost };
  }

  const languages = new Map<LangCode, number>();
  for (const s of all) languages.set(s.lang, (languages.get(s.lang) ?? 0) + 1);

  const outcome = (s: Working): Outcome => {
    if (s.paid) return "Paid";
    if (s.staff || s.closed === "staff") return "Staff called";
    if (s.closed === "timeout") return "Timed out";
    if (s.closed === "restart") return "Started over";
    return !s.closed && now - s.lastAt < activeMs ? "In progress" : "Left";
  };

  // One count per session and detail, using what the shopper finally asked for.
  const asked: Asked[] = ASKED.map(({ slot, title, label }) => {
    const counts = new Map<string, number>();
    for (const s of all) {
      if (!s.slots.has(slot)) continue;
      const name = label(s.slots.get(slot));
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return { title, rows: byCount(counts).slice(0, 5) };
  }).filter((group) => group.rows.length > 0);

  const struggled: Struggle[] = [...struggles]
    .map(([slot, n]) => ({ detail: DETAIL[slot] ?? titleCase(slot), ...n }))
    .sort((a, b) => b.tapOptions + b.corrected - (a.tapOptions + a.corrected) || a.detail.localeCompare(b.detail));

  const orders = count((s) => s.ordered);
  return {
    sessions: all.length,
    orders,
    conversion: all.length ? orders / all.length : null,
    paid: count((s) => s.paid),
    salesValue: all.reduce((sum, s) => sum + (s.paid ? s.total : 0), 0),
    noStaff: count((s) => !s.staff),
    notEnglish: count((s) => s.lang !== "en"),
    asked,
    struggled,
    handoffs: count((s) => s.staff),
    modelProblems,
    funnel,
    biggestDrop,
    languages: [...languages].map(([lang, n]) => ({ lang, count: n })).sort((a, b) => b.count - a.count),
    recent: all
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, recent)
      .map((s) => ({
        id: s.id, pack: s.pack, lang: s.lang, startedAt: s.startedAt, lastAt: s.lastAt,
        step: s.step, outcome: outcome(s),
      })),
    hasSampleData: all.some((s) => s.id.startsWith("seed-")),
  };
}
