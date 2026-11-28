import { describe, expect, it } from "vitest";
import {
  applyAliases,
  applySlotUpdates,
  buildAliases,
  extractSlots,
  hasAny,
  loadLangData,
  loadSlots,
  missingRequired,
  normaliseText,
  readPack,
} from "@/nlu";
import type { SlotValue } from "@/core/types";
import flow from "../../../../packs/vertical/ticketing/flow.json";

describe("phrase matching is Unicode-aware", () => {
  it("matches Devanagari words (ASCII \\b never does)", () => {
    expect(hasAny(normaliseText("हाँ"), ["हां"])).toBe(true);
    expect(hasAny(normaliseText("नहीं"), ["हां"])).toBe(false);
  });

  it("matches whole words only", () => {
    expect(hasAny("okay", ["ok"])).toBe(false);
    expect(hasAny("ok sure", ["ok"])).toBe(true);
  });

  it("ignores punctuation between the words of a phrase", () => {
    expect(hasAny("sam-sang", ["sam sang"])).toBe(true);
  });
});

describe("aliases", () => {
  it("rewrites accents and spellings to one canonical word", () => {
    const hinglish = loadLangData("hinglish");
    expect(applyAliases(normaliseText("Sam-Sang ka Four-K TV"), hinglish.aliases)).toBe("samsung ka 4k tv");
  });

  it("prefers the longest alias", () => {
    const a = buildAliases({ "four k": "4k", "four": "4" });
    expect(applyAliases("four k tv", a)).toBe("4k tv");
  });
});

describe("applySlotUpdates", () => {
  const data = loadLangData("hinglish");
  const slots = loadSlots("tv-retail");

  it("returns new slots and bus events, and leaves the input alone", () => {
    const before: Record<string, SlotValue> = {};
    const r = extractSlots("55 inch ka TV, budget pachas hazaar", slots, data);
    const { slots: after, events } = applySlotUpdates(before, r.updates, "typed");
    expect(before).toEqual({});
    expect(after.size).toMatchObject({ value: 55, source: "typed", confirmed: false });
    expect(events).toContainEqual({ type: "slot.filled", slot: "size", value: 55 });
    expect(events).toContainEqual({ type: "slot.filled", slot: "budget", value: 50000 });
  });

  it("emits slot.corrected with the old and new values", () => {
    const current = { size: { value: 55 } };
    const r = extractSlots("55 nahi, 50 inch", slots, data, { current });
    const { events, slots: after } = applySlotUpdates({ size: { value: 55, confidence: 1, source: "typed", confirmed: true } }, r.updates, "voice");
    expect(events).toEqual([{ type: "slot.corrected", slot: "size", from: 55, to: 50 }]);
    expect(after.size.confirmed).toBe(false); // a changed value must be confirmed again
  });
});

describe("missingRequired", () => {
  const flowSlots = flow.slots as Record<string, { required?: boolean; default?: string }>;

  it("asks only for what is missing and never for a slot with a default", () => {
    expect(missingRequired(flowSlots, {})).toEqual(["destination", "passengers"]);
  });

  it("skips slots that are already filled", () => {
    const filled = { destination: { value: "central", confidence: 1, source: "voice", confirmed: false } } as Record<string, SlotValue>;
    expect(missingRequired(flowSlots, filled)).toEqual(["passengers"]);
  });
});

describe("pack files", () => {
  it("load and validate", () => {
    expect(Object.keys(loadSlots("ticketing").slots)).toEqual(["destination", "passengers", "date_time"]);
    expect(Object.keys(loadSlots("tv-retail").slots)).toEqual(["size", "budget", "use_case"]);
  });

  it("an unknown pack throws", () => {
    expect(() => loadSlots("nope")).toThrow();
  });

  it("language packs expose word lists, intents and aliases", () => {
    const p = readPack("en");
    expect(Object.keys(p.intents ?? {})).toContain("staff");
    expect(Object.keys(p.words ?? {})).toContain("negation");
    expect(Object.keys(p.aliases ?? {})).toContain("four k");
  });

  it("Hinglish has the union of English and Hindi intent phrases", () => {
    const h = loadLangData("hinglish");
    expect(h.intents.affirm).toContain("yes");
    expect(h.intents.affirm).toContain("haan ji");
    expect(h.intents.affirm).toContain("हां");
  });
});
