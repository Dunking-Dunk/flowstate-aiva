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

export interface Stats {
  sessions: number;
  orders: number;
  conversion: number | null; // orders / sessions, null with no sessions
  paid: number;
  handoffs: number;
  neededTapOptions: number;
  funnel: { label: string; count: number }[];
  biggestDrop: { from: string; to: string; lost: number } | null;
  languages: { lang: LangCode; count: number }[];
  recent: SessionSummary[];
  hasSampleData: boolean;
}

interface Working extends Omit<SessionSummary, "outcome"> {
  ordered: boolean;
  paid: boolean;
  staff: boolean;
  tapOptions: boolean;
  closed?: "completed" | "timeout" | "restart" | "staff";
}

export function computeStats(
  records: LogRecord[],
  opts: { pack?: string; now?: number; activeMs?: number; recent?: number } = {},
): Stats {
  const { pack, now = Date.now(), activeMs = 30_000, recent = 20 } = opts;
  const byId = new Map<string, Working>();

  for (const r of records) {
    if (pack && r.pack !== pack) continue;
    let s = byId.get(r.sessionId);
    if (!s) {
      s = {
        id: r.sessionId, pack: r.pack, lang: r.lang, startedAt: r.ts, lastAt: r.ts, step: 0,
        ordered: false, paid: false, staff: false, tapOptions: false,
      };
      byId.set(r.sessionId, s);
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
        s.tapOptions = true;
        break;
      case "session.closed":
        s.closed = r.reason;
        break;
    }
  }

  const all = [...byId.values()];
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

  const orders = count((s) => s.ordered);
  return {
    sessions: all.length,
    orders,
    conversion: all.length ? orders / all.length : null,
    paid: count((s) => s.paid),
    handoffs: count((s) => s.staff),
    neededTapOptions: count((s) => s.tapOptions),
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
