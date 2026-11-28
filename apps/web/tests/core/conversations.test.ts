import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendTurn,
  clearConversations,
  groupConversations,
  outcomeOf,
  readTurns,
  turnRecord,
  type TurnRecord,
} from "@/modules/analytics/conversations";
import type { TurnInput, TurnResult } from "@/core/types";

const input = (over: Partial<TurnInput> = {}): TurnInput => ({ sessionId: "s1", lang: "en", source: "typed", ...over });
const result = (over: Partial<TurnResult> = {}, events: TurnResult["events"] = []): TurnResult => ({
  sessionId: "s1",
  reply: { text: "Which station?", lang: "en" },
  view: { state: "DISCOVER", cards: [], chips: [], cart: [], total: 0 },
  events,
  ...over,
});

describe("what is saved for a turn", () => {
  it("keeps the words, the reply and what was on screen", () => {
    const r = turnRecord(
      input({ text: "two tickets to Central" }),
      result({
        reply: { text: "2 tickets to Central.", lang: "en" },
        view: {
          state: "BROWSE",
          cards: [{ id: "single", title: "Single journey", price: 80 }],
          chips: [{ slot: "destination", label: "To", value: "Central", confirmed: false }],
          cart: [], total: 0,
        },
      }),
      "ticketing",
      1000,
    )!;
    expect(r).toMatchObject({ ts: 1000, kind: "typed", said: "two tickets to Central", state: "BROWSE", chips: ["To: Central"], cards: ["Single journey ₹80"] });
  });

  it("hides emails and phone numbers before anything is written", () => {
    const r = turnRecord(input({ text: "mera mail raj@gmail.com aur number 9876543210" }), result(), "ticketing")!;
    expect(r.said).toBe("mera mail [email] aur number xxxxxxxx10");
    expect(JSON.stringify(r)).not.toMatch(/raj@gmail|98765/);
  });

  it("never stores a phone number entered on the keypad", () => {
    const r = turnRecord(input({ source: "tap", tap: { kind: "button", value: "phone:9876543210" } }), result(), "ticketing")!;
    expect(r.tap).toBe("button: [receipt number]");
    expect(JSON.stringify(r)).not.toContain("9876543210");
  });

  it("does not save live partial transcripts", () => {
    expect(turnRecord(input({ text: "tw", partial: true }), result(), "ticketing")).toBeNull();
  });

  it("notes timers and speech confidence", () => {
    expect(turnRecord(input({ source: "tap", system: "idle_8s" }), result(), "ticketing")).toMatchObject({ kind: "system", tap: "idle_8s" });
    expect(turnRecord(input({ source: "voice", text: "hello", sttConfidence: 0.81 }), result(), "ticketing")).toMatchObject({ kind: "voice", confidence: 0.81 });
    expect(turnRecord(input({ source: "voice", text: "hello", sttConfidence: 0 }), result(), "ticketing")!.confidence).toBeUndefined(); // 0 means "not reported"
  });

  it("names why a session closed", () => {
    const r = turnRecord(input({ source: "tap", system: "idle_30s" }), result({}, [{ type: "session.closed", reason: "timeout" }]), "ticketing")!;
    expect(r.events).toEqual(["session.closed:timeout"]);
  });
});

const turn = (over: Partial<TurnRecord>): TurnRecord => ({
  ts: 0, sessionId: "s1", pack: "ticketing", lang: "en", kind: "typed", reply: "ok", state: "BROWSE",
  chips: [], cards: [], options: [], cart: [], total: 0, events: [], ...over,
});

describe("conversations", () => {
  it("groups by session and reads the outcome", () => {
    const list = groupConversations(
      [
        turn({ ts: 1, sessionId: "a", said: "hello" }),
        turn({ ts: 2, sessionId: "b", said: "hi" }),
        turn({ ts: 3, sessionId: "a", events: ["order.created"], cart: [{ label: "Single journey", qty: 2, unitPrice: 40 }], total: 80 }),
        turn({ ts: 4, sessionId: "a", events: ["payment.success"] }),
      ],
      10_000_000,
    );
    expect(list).toHaveLength(2);
    const a = list.find((c) => c.sessionId === "a")!;
    expect(a).toMatchObject({ outcome: "Paid", total: 80, items: ["Single journey × 2"], firstSaid: "hello" });
    expect(a.turns).toHaveLength(3);
  });

  it("starts a new conversation when a closed session id is used again", () => {
    const list = groupConversations([
      turn({ ts: 1, said: "one" }),
      turn({ ts: 2, events: ["session.closed:timeout"] }),
      turn({ ts: 3, said: "two" }),
    ]);
    expect(list).toHaveLength(2);
    expect(list.map((c) => c.outcome).sort()).toEqual(["Left", "Timed out"]);
    expect(new Set(list.map((c) => c.id)).size).toBe(2); // each has its own link
  });

  it("tells the outcomes apart", () => {
    expect(outcomeOf([turn({ events: ["handoff.requested"] })])).toBe("Staff called");
    expect(outcomeOf([turn({ events: ["session.closed:restart"] })])).toBe("Started over");
    expect(outcomeOf([turn({ ts: 100 })], 150)).toBe("In progress");
    expect(outcomeOf([turn({ ts: 100 })], 10_000_000)).toBe("Left");
    expect(outcomeOf([turn({ events: ["payment.success", "session.closed:completed"] })])).toBe("Finished");
  });

  it("counts turns where the kiosk was unsure", () => {
    const [c] = groupConversations([turn({ reply: "Sorry, I didn't catch that." }), turn({ ts: 1, options: ["Airport"] }), turn({ ts: 2 })]);
    expect(c.struggles).toBe(2);
  });
});

describe("the file", () => {
  it("writes, reads, skips a damaged line, and deletes everything", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-conv-"));
    const file = path.join(dir, "conversations.jsonl");
    appendTurn(turn({ said: "one" }), file);
    fs.appendFileSync(file, "{not json\n");
    appendTurn(turn({ ts: 1, said: "two" }), file);
    expect(readTurns(file).map((t) => t.said)).toEqual(["one", "two"]);
    expect(clearConversations(file)).toBe(2);
    expect(readTurns(file)).toEqual([]);
  });
});
