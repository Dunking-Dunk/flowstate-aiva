import type { BusEnvelope, FlowState, LangCode } from "@/core/types";

/** One line of data/events.jsonl. The admin dashboard (task 2.8) reads these. */
export interface TurnStateRecord {
  // Written when a turn ends in a new state. One turn can pass through several, so the funnel
  // must count every earlier step as reached too.
  type: "turn.state";
  sessionId: string;
  ts: number;
  pack: string;
  lang: LangCode;
  state: FlowState;
}

export type LogRecord = BusEnvelope | TurnStateRecord;

const PAYLOAD_KEYS = ["text", "value", "from", "to"];
// 7 or more digits in any script, allowing spaces or dashes between them.
const LONG_NUMBER = /\p{Nd}(?:[\s-]*\p{Nd}){6,}/gu;

function maskString(s: string): string {
  return s.replace(LONG_NUMBER, (match) => {
    const digits = [...match].filter((c) => /\p{Nd}/u.test(c));
    return "x".repeat(digits.length - 2) + digits.slice(-2).join("");
  });
}

function maskValue(v: unknown): unknown {
  if (typeof v === "string") return maskString(v);
  if (typeof v === "number") {
    const masked = maskString(String(v));
    return masked === String(v) ? v : masked;
  }
  if (Array.isArray(v)) return v.map(maskValue);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, maskValue(inner)]));
  }
  return v;
}

/**
 * Removes phone numbers before anything is written. Phone slots are hidden whatever their length;
 * a numeric budget is money, however many digits it has.
 */
export function maskRecord(record: LogRecord): LogRecord {
  const out: Record<string, unknown> = { ...record };
  const isPhone = typeof out.slot === "string" && /phone|mobile/i.test(out.slot);
  for (const key of PAYLOAD_KEYS) {
    if (!(key in out)) continue;
    if (out.slot === "budget" && typeof out[key] === "number") continue;
    out[key] = isPhone ? "[hidden]" : maskValue(out[key]);
  }
  return out as unknown as LogRecord;
}
