import { describe, expect, it } from "vitest";
import { ManagerSettingsSchema, PlatformShopSettingsSchema, TECHNICAL_KEYS, managerMay, settingsSchemaFor } from "@/core/shopSettings";

describe("what a shop manager may set", () => {
  it("the plain-word choices, and the receipt channels", () => {
    const schema = settingsSchemaFor("shop_manager");
    for (const ok of [{ languages: ["en"] }, { handsFree: true }, { camera: false }, { saveConversations: false }, { payment: "counter" }, { alsoSells: "none" }, { note: "Faces the wall" }, { tone: "Warm" }, { kioskStation: "central" }, { stages: { receipt: { qr: true, whatsapp: false } } }]) {
      expect(schema.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
    }
  });
  it("the technical keys are refused by name, for a manager, and still allowed for our team", () => {
    const bad: Record<string, unknown> = {
      thresholds: { repromptMs: 9000 },
      roles: { "tv-retail": { prompt: "x" } },
      notes: { finding: "x" },
      selling: { upsell: false },
      preset: "quick",
      stages: { cards: 2 },
      "stages with needs": { stages: { needs: "skip" } },
    };
    const patches = [{ thresholds: bad.thresholds }, { roles: bad.roles }, { notes: bad.notes }, { selling: bad.selling }, { preset: "quick" }, { stages: { cards: 2 } }, { stages: { needs: "skip", receipt: { qr: true } } }, { agent: {} }, { persona: {} }, { data: {} }, { tools: {} }, { speech: {} }, { modules: {} }];
    for (const patch of patches) {
      expect(ManagerSettingsSchema.safeParse(patch).success, JSON.stringify(patch)).toBe(false);
    }
    for (const patch of patches.slice(0, 7)) {
      if ("preset" in patch) continue; // a preset id must exist: checked elsewhere
      expect(PlatformShopSettingsSchema.safeParse(patch).success, JSON.stringify(patch)).toBe(true);
    }
  });
  it("names the keys for the counter form's reset and restore", () => {
    expect(TECHNICAL_KEYS).toEqual(["thresholds", "roles", "notes", "selling", "preset", "persona", "brand"]);
    for (const path of ["thresholds", "roles", "notes.finding", "notes.offering", "selling.upsell", "preset", "stages.needs", "stages.cards", "stages.compare", "stages.offers"]) expect(managerMay(path), path).toBe(false);
    for (const path of ["stages.receipt.qr", "stages.receipt.print", "payment", "tone", "note", "kioskStation", "alsoSells"]) expect(managerMay(path), path).toBe(true);
  });
});
