import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { loadConfig } from "@/core/config";
import { effectiveRole } from "@/core/packManifest";
import { STANDARD, listPresets, presetOf, sellingFor } from "@/core/presets";
import { ShopSettingsSchema } from "@/core/shopSettings";
import { previewCookie, previewedKiosk } from "@/core/shops";
import { listVerticals } from "@/core/verticals";
import { loadCatalog } from "@/modules/catalog/catalog";

/** Presets: how a counter sells, apart from what it sells (docs/MARKET-KIOSK-PLAN.md, phase 0). */
const showroom = (selling: { upsell?: boolean; pictures?: boolean } = {}) => {
  const engine = createEngine({ ports: { ...createMockPorts(), catalog: loadCatalog("home-appliances") }, defaultPack: "home-appliances", ...selling });
  return createHarness(engine.handleTurn, { lang: "en" });
};
const choose = async (h: ReturnType<typeof showroom>) => {
  await h.say("I need a mixer grinder");
  const shown = await h.handle({ source: "typed", ui: { action: "focus", id: "mixer-zest-750" } });
  return { shown, chosen: await h.handle({ source: "typed", ui: { action: "add", id: "mixer-zest-750" } }) };
};

describe("presets", () => {
  it("every preset fits catalogue types that exist", () => {
    expect(listPresets().length).toBeGreaterThanOrEqual(5);
    for (const p of listPresets()) for (const pack of p.packs) expect(listVerticals(), p.id).toContain(pack);
  });

  it("a preset sets the switches and the counter's own choice wins; one that does not fit is ignored", () => {
    expect(sellingFor({ preset: "cafe-canteen" }, "cafe")).toEqual({ severalProducts: true, upsell: true, pictures: false });
    expect(sellingFor({ preset: "cafe-canteen", selling: { upsell: false } }, "cafe").upsell).toBe(false);
    expect(sellingFor({ preset: "metro-ticket" }, "home-appliances")).toEqual({});
    expect(presetOf({ preset: STANDARD }, "cafe")).toBeUndefined();
  });

  it("a counter may save a preset and switches, and nothing made up", () => {
    expect(ShopSettingsSchema.safeParse({ preset: "market-seller", selling: { upsell: false } }).success).toBe(true);
    expect(ShopSettingsSchema.safeParse({ preset: "free-for-all" }).success).toBe(false);
    expect(ShopSettingsSchema.safeParse({ selling: { skipPayment: true } }).success).toBe(false);
  });

  it("the assistant gets the preset's manner, unless the counter wrote its own", () => {
    const base = loadConfig();
    const role = effectiveRole("home-appliances", { ...base, preset: "market-seller", selling: { upsell: false } });
    expect(role.prompt).toContain("lively market seller");
    expect(role.upsell).toBe(false);
    const own = effectiveRole("home-appliances", { ...base, preset: "market-seller", roles: { "home-appliances": { prompt: "Be formal." } } });
    expect(own.prompt).toBe("Be formal.");
  });

  it("with add-ons off, a choice goes straight to the confirmation", async () => {
    expect((await choose(showroom())).chosen.view.state).toBe("UPSELL");
    const off = (await choose(showroom({ upsell: false }))).chosen;
    expect(off.view.state).toBe("CONFIRM");
    expect(off.view.cart).toHaveLength(1);
  });

  it("with pictures off, no picture or product text reaches the screen", async () => {
    const { shown, chosen } = await choose(showroom({ pictures: false }));
    expect(shown.view.cards[0].picture).toBeUndefined();
    expect(shown.view.cards[0].points).toBeUndefined();
    expect(chosen.view.cart[0].picture).toBeUndefined();
  });

  it("keeps the way a visit started, so a change in the admin reaches the next customer", async () => {
    const ports = { ...createMockPorts(), catalog: loadCatalog("home-appliances") };
    const before = createEngine({ ports, defaultPack: "home-appliances" });
    const after = createEngine({ ports, defaultPack: "home-appliances", upsell: false });
    const h = createHarness(before.handleTurn, { lang: "en" });
    await h.say("I need a mixer grinder");
    const later = createHarness(after.handleTurn, { lang: "en", sessionId: h.sessionId });
    expect((await later.handle({ source: "typed", ui: { action: "add", id: "mixer-zest-750" } })).view.state).toBe("UPSELL");
  });

  it("a preview cookie names its counter, expires, and cannot be forged", () => {
    const req = new Request("http://localhost/");
    const value = previewCookie("marina-cafe-front", req, 1_000).split(";")[0].split("=").slice(1).join("=");
    expect(previewedKiosk(value, 2_000)).toBe("marina-cafe-front");
    expect(previewedKiosk(value, 1_000 + 31 * 60_000)).toBeUndefined();
    expect(previewedKiosk(value.replace("marina", "other-"), 2_000)).toBeUndefined();
    expect(previewedKiosk(undefined)).toBeUndefined();
  });
});
