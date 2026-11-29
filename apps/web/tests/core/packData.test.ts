import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Editing what is sold and where customers can go: checked on save, used by the very next customer, never touching the shipped files. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-pack-"));

async function load() {
  process.env.DATA_DIR = dir;
  vi.resetModules();
  const data = await import("@/core/packData");
  const { loadCatalog } = await import("@/modules/catalog/catalog");
  const { loadPack } = await import("@/engine");
  return { ...data, loadCatalog, loadPack };
}

beforeEach(() => fs.rmSync(path.join(dir, "packs"), { recursive: true, force: true }));

describe("stations that are not open yet", () => {
  it("stay not open when their names are edited in the admin", async () => {
    const m = await load();
    const before = m.readPlaces("chennai-metro").groups.find((g) => g.slot === "destination")!.values.find((v) => v.id === "x-lighthouse")!;
    expect(before.closed).toBe(true);
    m.savePlace("chennai-metro", "destination", { id: "x-lighthouse", label: "Lighthouse", names: { ta: "லைட்ஹவுஸ்" }, aliases: ["light house", "marina lighthouse"] });
    const after = m.readPlaces("chennai-metro").groups.find((g) => g.slot === "destination")!.values.find((v) => v.id === "x-lighthouse")!;
    expect(after.closed).toBe(true);
    expect(after.aliases).toContain("marina lighthouse");
    // an open station never becomes closed by an edit, and the admin cannot open or close one
    m.savePlace("chennai-metro", "destination", { id: "guindy", label: "Guindy", aliases: [], closed: true });
    expect(m.readPlaces("chennai-metro").groups.find((g) => g.slot === "destination")!.values.find((v) => v.id === "guindy")!.closed).toBeUndefined();
  });
});

describe("catalog", () => {
  it("adds an item and the next customer can buy it; the shipped file is untouched", async () => {
    const m = await load();
    const shippedBefore = fs.readFileSync(path.resolve(__dirname, "../../../../packs/vertical/ticketing/catalog.json"), "utf8");
    m.saveCatalogItem("ticketing", { id: "weekly_pass", label: "Weekly pass", price: 500, attrs: { kind: "fare", stock: true } });
    const item = await m.loadCatalog("ticketing").get("weekly_pass");
    expect(item).toMatchObject({ label: "Weekly pass", price: 500 });
    expect(m.readCatalog("ticketing").edited).toBe(true);
    expect(fs.readFileSync(path.resolve(__dirname, "../../../../packs/vertical/ticketing/catalog.json"), "utf8")).toBe(shippedBefore);
  });

  it("changes a price, and the old price is gone for the next customer", async () => {
    const m = await load();
    m.saveCatalogItem("ticketing", { id: "single", label: "Single journey", price: 45, attrs: { kind: "fare", validity: "Today, one way" } });
    expect((await m.loadCatalog("ticketing").get("single"))?.price).toBe(45);
  });

  it("takes an item out of stock: it can no longer be chosen", async () => {
    const m = await load();
    m.saveCatalogItem("ticketing", { id: "daypass", label: "Day pass", price: 120, attrs: { kind: "fare", stock: false } });
    expect(await m.loadCatalog("ticketing").get("daypass")).toBeNull();
  });

  const bad: [string, unknown][] = [
    ["a negative price", { id: "x", label: "X", price: -5, attrs: { kind: "fare" } }],
    ["a price with paise", { id: "x", label: "X", price: 12.5, attrs: { kind: "fare" } }],
    ["a free item for sale (payment cannot charge 0)", { id: "x", label: "X", price: 0, attrs: { kind: "fare" } }],
    ["no name", { id: "x", label: "", price: 10, attrs: { kind: "fare" } }],
    ["an id with spaces", { id: "Weekly Pass", label: "X", price: 10, attrs: { kind: "fare" } }],
    ["an unknown field", { id: "x", label: "X", price: 10, attrs: {}, discount: 5 }],
    ["stock that is not true or false", { id: "x", label: "X", price: 10, attrs: { kind: "fare", stock: "yes" } }],
  ];
  for (const [name, item] of bad) {
    it(`refuses ${name}, with a reason, and writes nothing`, async () => {
      const m = await load();
      expect(() => m.saveCatalogItem("ticketing", item)).toThrow();
      expect(fs.existsSync(path.join(dir, "packs", "ticketing", "catalog.json"))).toBe(false);
    });
  }

  it("will not remove the add-on the pack's offer rule points at, but removes others", async () => {
    const m = await load();
    expect(() => m.deleteCatalogItem("ticketing", "addon_return")).toThrow(/add-on offer/);
    expect(m.deleteCatalogItem("ticketing", "audio_guide").items.map((i) => i.id)).not.toContain("audio_guide");
    expect(() => m.deleteCatalogItem("ticketing", "no-such")).toThrow(/no item/i);
  });

  it("goes back to the shipped list", async () => {
    const m = await load();
    m.saveCatalogItem("ticketing", { id: "weekly_pass", label: "Weekly pass", price: 500, attrs: { kind: "fare" } });
    m.resetCatalog("ticketing");
    expect(m.readCatalog("ticketing").edited).toBe(false);
    expect(await m.loadCatalog("ticketing").get("weekly_pass")).toBeNull();
  });

  it("an unknown pack is refused", async () => {
    const m = await load();
    expect(m.isPack("ticketing")).toBe(true);
    expect(m.isPack("../etc")).toBe(false);
  });
});

describe("places and choices", () => {
  it("adds a station and the brain understands it at once, by name and by spelling", async () => {
    const m = await load();
    m.savePlace("ticketing", "destination", { id: "zoo-gate", label: "Zoo Gate", names: { hi: "चिड़ियाघर गेट", ta: "" }, aliases: ["zoo", "zoo station"] });
    const { understand } = await import("@/nlu");
    const pack = m.loadPack("ticketing");
    const u = understand("two tickets to the zoo", { lang: "en", slots: pack.slots });
    expect(u.updates.find((x) => x.slot === "destination")?.value).toBe("zoo-gate");
    expect(m.readPlaces("ticketing").groups.find((g) => g.slot === "destination")?.values.at(-1)?.names).toEqual({ hi: "चिड़ियाघर गेट" }); // an empty name is not saved
  });

  it("a Hindi name and spelling in Devanagari are understood", async () => {
    const m = await load();
    m.savePlace("ticketing", "destination", { id: "zoo-gate", label: "Zoo Gate", names: { hi: "चिड़ियाघर गेट" }, aliases: ["चिड़ियाघर"] });
    const { understand } = await import("@/nlu");
    const u = understand("दो टिकट चिड़ियाघर", { lang: "hi", slots: m.loadPack("ticketing").slots });
    expect(u.updates.find((x) => x.slot === "destination")?.value).toBe("zoo-gate");
  });

  it("changes a spelling, removes a station, and refuses to remove the last one", async () => {
    const m = await load();
    m.savePlace("ticketing", "destination", { id: "central", label: "Central", aliases: ["sentral", "central chowk"] });
    expect(m.readPlaces("ticketing").groups.find((g) => g.slot === "destination")?.values.find((v) => v.id === "central")?.aliases).toContain("central chowk");
    m.deletePlace("ticketing", "destination", "university");
    expect(m.readPlaces("ticketing").groups.find((g) => g.slot === "destination")?.values.map((v) => v.id)).not.toContain("university");
    for (const id of ["airport", "old-fort", "central-park", "sector-12"]) m.deletePlace("ticketing", "destination", id);
    expect(() => m.deletePlace("ticketing", "destination", "central")).toThrow(/last one/);
  });

  const bad: [string, string, unknown][] = [
    ["no name", "destination", { id: "x", label: "", aliases: [] }],
    ["an id with capitals", "destination", { id: "Zoo", label: "Zoo", aliases: [] }],
    ["an unknown field", "destination", { id: "zoo", label: "Zoo", aliases: [], price: 5 }],
    ["a slot that is not a list of names", "passengers", { id: "zoo", label: "Zoo", aliases: [] }],
    ["a slot that does not exist", "nowhere", { id: "zoo", label: "Zoo", aliases: [] }],
  ];
  for (const [name, slot, place] of bad) {
    it(`refuses ${name} and writes nothing`, async () => {
      const m = await load();
      expect(() => m.savePlace("ticketing", slot, place)).toThrow();
      expect(fs.existsSync(path.join(dir, "packs", "ticketing", "slots.json"))).toBe(false);
    });
  }

  it("goes back to the shipped lists", async () => {
    const m = await load();
    m.deletePlace("ticketing", "destination", "university");
    m.resetPlaces("ticketing");
    expect(m.readPlaces("ticketing").edited).toBe(false);
    expect(m.readPlaces("ticketing").groups[0].values.map((v) => v.id)).toContain("university");
  });

  it("keeps an audit of what changed, by name", async () => {
    const m = await load();
    m.deletePlace("ticketing", "destination", "university");
    expect(fs.readFileSync(path.join(dir, "pack.audit.jsonl"), "utf8")).toContain("destination/university");
  });
});
