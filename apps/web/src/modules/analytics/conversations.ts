import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/core/paths";
import type { FlowState, LangCode, TurnInput, TurnResult } from "@/core/types";
import { rotateIfLarge } from "./logger";
import { maskText } from "./records";

/**
 * Conversations (the admin's chat history). One line per customer turn in `data/conversations.jsonl`:
 * what was said and shown. Email addresses and phone numbers are hidden BEFORE anything is written, a
 * phone number entered on the keypad is never stored, and the whole file can be switched off in the
 * settings or deleted from the admin. Server-side only.
 */
export const CONVERSATIONS_FILE = path.join(DATA_DIR, "conversations.jsonl");

export interface TurnRecord {
  ts: number;
  sessionId: string;
  pack: string;
  /** The shop and counter, when the conversation belongs to one other than the default. */
  shopId?: string;
  kioskId?: string;
  lang: LangCode;
  kind: "voice" | "typed" | "tap" | "system";
  /** What the customer said or typed (masked). */
  said?: string;
  /** How sure speech recognition was, when the browser said. */
  confidence?: number;
  /** A tap, described ("option: single", "button: yes"). */
  tap?: string;
  reply: string;
  state: FlowState;
  /** The details the kiosk understood so far ("Kahan: Central"). */
  chips: string[];
  /** The choices on screen ("Single journey ₹80"). */
  cards: string[];
  /** The buttons offered when the kiosk was not sure. */
  options: string[];
  cart: { label: string; qty: number; unitPrice: number }[];
  total: number;
  /** Event names for the turn, e.g. "order.created", "session.closed:timeout". */
  events: string[];
  banner?: string;
}

const describeTap = (tap: NonNullable<TurnInput["tap"]>): string => {
  if (tap.kind === "button" && tap.value.startsWith("phone:")) return "button: [receipt number]";
  if (tap.kind === "button" && tap.value.startsWith("email:")) return "button: [receipt email]";
  return `${tap.kind}: ${tap.value}`;
};

/** Builds the line for one turn. Live partial transcripts are not conversations and return null. */
export function turnRecord(
  input: TurnInput,
  result: TurnResult,
  pack: string,
  ts: number = Date.now(),
  shop: { shopId?: string; kioskId?: string } = {},
): TurnRecord | null {
  if (input.partial) return null;
  const v = result.view;
  return {
    ts,
    sessionId: result.sessionId,
    pack,
    ...(shop.shopId ? { shopId: shop.shopId } : {}),
    ...(shop.kioskId ? { kioskId: shop.kioskId } : {}),
    lang: input.lang,
    kind: input.system ? "system" : input.source === "tap" ? "tap" : input.source,
    ...(input.text ? { said: maskText(input.text) } : {}),
    ...(typeof input.sttConfidence === "number" && input.sttConfidence > 0 ? { confidence: input.sttConfidence } : {}),
    ...(input.tap ? { tap: describeTap(input.tap) } : input.system ? { tap: input.system } : {}),
    reply: maskText(result.reply.text),
    state: v.state,
    chips: v.chips.map((c) => `${c.label}: ${c.value}`),
    cards: v.cards.map((c) => (c.price !== undefined ? `${c.title} ₹${c.price}` : c.title)),
    options: (v.options ?? []).map((o) => o.label),
    cart: v.cart.map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice })),
    total: v.total,
    events: result.events.map((e) => (e.type === "session.closed" ? `session.closed:${e.reason}` : e.type)),
    ...(v.banner ? { banner: v.banner } : {}),
  };
}

const CHECK_EVERY = 100;
let appended = 0;

export function appendTurn(record: TurnRecord, file: string = CONVERSATIONS_FILE): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (++appended % CHECK_EVERY === 0) rotateIfLarge(file);
    fs.appendFileSync(file, JSON.stringify(record) + "\n", "utf8");
  } catch (err) {
    console.error(`Could not write ${file}: ${(err as Error).message}`);
  }
}

export function readTurns(file: string = CONVERSATIONS_FILE): TurnRecord[] {
  if (!fs.existsSync(file)) return [];
  const out: TurnRecord[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as TurnRecord);
    } catch {
      // a half-written line
    }
  }
  return out;
}

/** The shop a saved turn belongs to: lines from before shops existed belong to the demo shop. */
export const shopOfTurn = (t: { shopId?: string }): string => t.shopId || "demo";

/** One shop's turns, from both files. The admin of a shop sees only these. */
export function readShopTurns(shop: string, file: string = CONVERSATIONS_FILE): TurnRecord[] {
  return readTurns(file).filter((t) => shopOfTurn(t) === shop);
}

function rewrite(file: string, keep: TurnRecord[]): void {
  if (keep.length === 0) return void fs.rmSync(file, { force: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, keep.map((t) => JSON.stringify(t)).join("\n") + "\n", "utf8");
  fs.renameSync(tmp, file);
}

/**
 * Deletes saved conversations (the current file and the rotated one): every shop's when no shop is named, else only that shop's, and the others stay.
 * Returns how many turns were removed.
 */
export function clearConversations(file: string = CONVERSATIONS_FILE, shop?: string): number {
  let removed = 0;
  for (const f of [file, `${file}.1`]) {
    const all = readTurns(f);
    const keep = shop === undefined ? [] : all.filter((t) => shopOfTurn(t) !== shop);
    removed += all.length - keep.length;
    if (all.length) rewrite(f, keep);
    else if (shop === undefined) fs.rmSync(f, { force: true });
  }
  return removed;
}

/** Deletes one shop's saved turns older than `cutoff` (milliseconds since 1970), from the current file and the rotated one. Returns how many were removed. */
export function pruneConversations(shop: string, cutoff: number, file: string = CONVERSATIONS_FILE): number {
  let removed = 0;
  for (const f of [file, `${file}.1`]) {
    const all = readTurns(f);
    const keep = all.filter((t) => shopOfTurn(t) !== shop || t.ts >= cutoff);
    if (keep.length !== all.length) {
      removed += all.length - keep.length;
      rewrite(f, keep);
    }
  }
  return removed;
}

// --- grouping ------------------------------------------------------------------------------------

export type ConversationOutcome = "Paid" | "Staff called" | "Timed out" | "Started over" | "Finished" | "In progress" | "Left";

export interface Conversation {
  /** Stable link id: the session id and the time the conversation began. */
  id: string;
  sessionId: string;
  pack: string;
  lang: LangCode;
  startedAt: number;
  lastAt: number;
  turns: TurnRecord[];
  outcome: ConversationOutcome;
  total: number;
  items: string[];
  /** The first thing the customer said or tapped, to tell conversations apart in a list. */
  firstSaid: string;
  /** Turns where the kiosk was unsure and showed buttons, or did not understand. */
  struggles: number;
}

const isStruggle = (t: TurnRecord) => t.options.length > 0 || /Sorry|samajh nahi|didn't catch|புரியவில்லை|puriyala|समझ/.test(t.reply);

export function outcomeOf(turns: TurnRecord[], now: number = Date.now(), activeMs = 120_000): ConversationOutcome {
  const events = turns.flatMap((t) => t.events);
  if (events.includes("payment.success")) return events.includes("session.closed:completed") ? "Finished" : "Paid";
  if (events.includes("handoff.requested") || events.includes("session.closed:staff")) return "Staff called";
  if (events.includes("session.closed:timeout")) return "Timed out";
  if (events.includes("session.closed:restart")) return "Started over";
  return now - turns[turns.length - 1].ts < activeMs ? "In progress" : "Left";
}

/** Groups turns into conversations. A closed session starts a new conversation if the same id is used again. */
export function groupConversations(turns: TurnRecord[], now: number = Date.now()): Conversation[] {
  const open = new Map<string, TurnRecord[]>();
  const done: TurnRecord[][] = [];
  for (const t of [...turns].sort((a, b) => a.ts - b.ts)) {
    let list = open.get(t.sessionId);
    if (!list) {
      list = [];
      open.set(t.sessionId, list);
    }
    list.push(t);
    if (t.events.some((e) => e.startsWith("session.closed"))) {
      done.push(list);
      open.delete(t.sessionId);
    }
  }
  const all = [...done, ...open.values()];
  return all
    .map((list): Conversation => {
      const last = list[list.length - 1];
      const paidTurn = [...list].reverse().find((t) => t.events.includes("order.created")) ?? last;
      return {
        id: `${list[0].sessionId}.${list[0].ts}`,
        sessionId: list[0].sessionId,
        pack: list[0].pack,
        lang: list[list.length - 1].lang,
        startedAt: list[0].ts,
        lastAt: last.ts,
        turns: list,
        outcome: outcomeOf(list, now),
        total: paidTurn.total,
        items: paidTurn.cart.map((l) => `${l.label} × ${l.qty}`),
        firstSaid: list.find((t) => t.said)?.said ?? list.find((t) => t.tap && t.kind === "tap")?.tap ?? "",
        struggles: list.filter(isStruggle).length,
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}
