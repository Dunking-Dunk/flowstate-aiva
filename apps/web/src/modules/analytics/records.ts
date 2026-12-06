import { digitsFromSpeech } from "@/core/phone";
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
  shopId?: string;
  kioskId?: string;
  state: FlowState;
}

export type LogRecord = BusEnvelope | TurnStateRecord;

const PAYLOAD_KEYS = ["text", "value", "from", "to"];
// 7 or more digits in any script, allowing spaces, dashes, dots or brackets between them.
const LONG_NUMBER = /\p{Nd}(?:[\s().-]*\p{Nd}){6,}/gu;
// A budget below one crore is money; anything longer may be a phone number read as a budget.
const LARGEST_BUDGET = 9_999_999;

// An email address is personal: hidden before anything is written (the language model never sees one either).
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;

/** Hides emails and long digit runs in free text. */
export const maskText = (s: string): string => maskString(s);

function maskString(s: string): string {
  // A number said in words ("nine eight seven six ...") has no digits for the pattern below to see: hide the whole sentence.
  if (digitsFromSpeech(s, true).length >= 7) return "[number]";
  return s.replace(EMAIL, "[email]").replace(LONG_NUMBER, (match) => {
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
 * Removes phone numbers before anything is written. Phone slots are hidden whatever their length.
 * A budget is left alone only while it is a believable amount.
 */
export function maskRecord(record: LogRecord): LogRecord {
  const out: Record<string, unknown> = { ...record };
  const isPhone = typeof out.slot === "string" && /phone|mobile/i.test(out.slot);
  for (const key of PAYLOAD_KEYS) {
    if (!(key in out)) continue;
    const value = out[key];
    if (out.slot === "budget" && typeof value === "number" && value <= LARGEST_BUDGET) continue;
    out[key] = isPhone ? "[hidden]" : maskValue(out[key]);
  }
  return out as unknown as LogRecord;
}
