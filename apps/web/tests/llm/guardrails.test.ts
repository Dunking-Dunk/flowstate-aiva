import { describe, expect, it } from "vitest";
import { buildSchema, extractionToUpdates, maskPII, toGeminiSchema, validateExtraction } from "@/modules/llm";
import { loadSlots } from "@/nlu";

const ticketing = loadSlots("ticketing");
const tv = loadSlots("tv-retail");

describe("maskPII", () => {
  it("removes phone numbers, cards, OTPs and emails before anything is sent", () => {
    expect(maskPII("mera number 9876543210 hai")).toBe("mera number [number] hai");
    expect(maskPII("card 4111 1111 1111 1111 ok")).toBe("card [number] ok");
    expect(maskPII("mail me at a.b+c@example.co.in please")).toBe("mail me at [email] please");
    expect(maskPII("98-76-54-32-10")).toBe("[number]");
  });

  it("leaves ordinary numbers alone", () => {
    expect(maskPII("55 inch tv, budget 50000, 2 tickets")).toBe("55 inch tv, budget 50000, 2 tickets");
  });
});

describe("buildSchema", () => {
  it("has one nullable field per slot, with the pack's own names as the only allowed values", () => {
    const s = buildSchema(ticketing) as any;
    expect(s.properties.slots.required).toEqual(["destination", "passengers", "date_time"]);
    expect(s.properties.slots.properties.destination.enum).toEqual([
      "central", "central-park", "sector-12", "airport", "old-fort", "university", null,
    ]);
    expect(s.properties.slots.properties.passengers.type).toEqual(["number", "null"]);
    expect(s.additionalProperties).toBe(false);
  });

  it("never lets the model say yes or no", () => {
    const intents = (buildSchema(tv) as any).properties.intent.enum as string[];
    expect(intents).not.toContain("affirm");
    expect(intents).not.toContain("deny");
    expect(intents).toContain("staff");
  });

  it("converts to Gemini's schema dialect", () => {
    const g = toGeminiSchema(buildSchema(tv)) as any;
    expect(g.type).toBe("OBJECT");
    expect(g.additionalProperties).toBeUndefined();
    expect(g.properties.slots.properties.size).toEqual({ type: "NUMBER", nullable: true });
    expect(g.properties.slots.properties.use_case.enum).toEqual(["cricket", "movies", "gaming", "general"]);
    expect(g.properties.slots.properties.use_case.nullable).toBe(true);
  });
});

describe("validateExtraction: what the model may and may not say", () => {
  const ok = (raw: unknown, numbers: number[] = []) => validateExtraction(raw, ticketing, numbers);

  it("keeps a known name and a number the customer actually said", () => {
    const r = ok({ slots: { destination: "airport", passengers: 2 }, intent: "none", confidence: 0.9 }, [2]);
    expect(r?.slots).toEqual({ destination: "airport", passengers: 2 });
    expect(r?.dropped).toEqual([]);
  });

  it("drops a name that is not in the pack", () => {
    const r = ok({ slots: { destination: "mars-base" }, intent: "none", confidence: 0.9 });
    expect(r?.slots).toEqual({});
    expect(r?.dropped).toEqual(["destination"]);
  });

  it("drops a number the customer never said (an invented count)", () => {
    const r = ok({ slots: { passengers: 5 }, intent: "none", confidence: 0.9 }, [2]);
    expect(r?.slots).toEqual({});
    expect(r?.dropped).toEqual(["passengers"]);
  });

  it("drops an invented price-like value, even when it is a possible budget", () => {
    const r = validateExtraction({ slots: { budget: 50000 }, intent: "none", confidence: 0.9 }, tv, [55]);
    expect(r?.slots).toEqual({});
    expect(r?.dropped).toEqual(["budget"]);
  });

  it("keeps a budget the customer said", () => {
    const r = validateExtraction({ slots: { budget: 50000 }, intent: "none", confidence: 0.9 }, tv, [50000]);
    expect(r?.slots).toEqual({ budget: 50000 });
  });

  it("drops slots the pack does not have, and nulls", () => {
    const r = ok({ slots: { fare: 40, destination: null }, intent: "none", confidence: 0.9 }, [40]);
    expect(r?.slots).toEqual({});
    expect(r?.dropped).toEqual(["fare"]);
  });

  it("rejects a reply of the wrong shape", () => {
    expect(ok("airport")).toBeNull();
    expect(ok({ slots: "airport" })).toBeNull();
    expect(ok(null)).toBeNull();
  });

  it("rejects a model that says yes (a paying yes must be heard by the rules)", () => {
    expect(ok({ slots: {}, intent: "affirm", confidence: 1 })).toBeNull();
    expect(ok({ slots: {}, intent: "deny", confidence: 1 })).toBeNull();
  });

  it("clamps confidence and reports an intent only when it is not 'none'", () => {
    expect(ok({ slots: {}, intent: "staff", confidence: 7 })).toMatchObject({ intent: "staff", confidence: 1 });
    expect(ok({ slots: {}, intent: "none", confidence: -2 })).toMatchObject({ confidence: 0 });
    expect(ok({ slots: {}, intent: "none", confidence: 0.5 })).not.toHaveProperty("intent");
  });
});

describe("extractionToUpdates", () => {
  it("caps a model's confidence below what the rules give", () => {
    const [u] = extractionToUpdates({ slots: { destination: "airport" }, confidence: 0.99, dropped: [] }, ticketing);
    expect(u).toMatchObject({ slot: "destination", value: "airport", label: "Airport", confidence: 0.85, kind: "filled" });
    expect(u.reason).toMatch(/language model/);
  });

  it("flags an unusual value so the engine offers the nearest sensible ones", () => {
    const [u] = extractionToUpdates({ slots: { size: 57 }, confidence: 0.9, dropped: [] }, tv);
    expect(u.confidence).toBe(0.6);
    expect(u.reason).toMatch(/unusual/);
  });

  it("is a correction when a slot already has another value, and nothing when it has the same one", () => {
    const e = { slots: { destination: "airport" }, confidence: 0.9, dropped: [] };
    expect(extractionToUpdates(e, ticketing, { destination: { value: "central" } })[0]).toMatchObject({ kind: "corrected", from: "central" });
    expect(extractionToUpdates(e, ticketing, { destination: { value: "airport" } })).toEqual([]);
  });
});
