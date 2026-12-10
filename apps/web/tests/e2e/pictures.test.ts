import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { loadCatalog } from "@/modules/catalog/catalog";
import { ruleProblems, sellingPoints } from "@/modules/catalog/rules";

/** What the screen shows about a product: its picture and what the shop wrote about it. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("a tiny picture")]);
const problems = (attrs: Record<string, string>) => ruleProblems("x", attrs, () => undefined);

describe("product pictures and text", () => {
  it("every demo showroom product has a picture on disk, a line on who it suits and at most five points", async () => {
    for (const pack of ["home-appliances", "tv-retail"]) {
      const items = (await loadCatalog(pack).search({ filters: { pack }, limit: 100 })).filter((i) => i.attrs.kind !== "addon");
      expect(items.length).toBeGreaterThan(5);
      for (const item of items) {
        expect(fs.existsSync(path.resolve(__dirname, "../../public", `.${item.attrs.picture}`)), item.id).toBe(true);
        expect(item.attrs.good_for, item.id).toBeTruthy();
        expect(sellingPoints(item.attrs).length, item.id).toBeLessThanOrEqual(5);
      }
    }
  });

  it("refuses a picture from somewhere else and text that is too long", () => {
    expect(problems({ picture: `/api/pictures/${"a".repeat(32)}.png`, points: "one | two", good_for: "a hall" })).toEqual([]);
    for (const picture of ["https://example.com/tv.png", "/api/pictures/../secret.png", "javascript:alert(1)"]) expect(problems({ picture })).toHaveLength(1);
    expect(problems({ points: "1|2|3|4|5|6" })).toHaveLength(1);
    expect(problems({ description: "x".repeat(401) })).toHaveLength(1);
  });

  it("the cards carry the picture, and the one product on screen what was written about it", async () => {
    const ports = { ...createMockPorts(), catalog: loadCatalog("home-appliances") };
    const engine = createEngine({ ports, defaultPack: "home-appliances" });
    const h = createHarness(engine.handleTurn, { lang: "en" });
    await h.say("I need a mixer grinder");
    const list = await h.handle({ source: "typed", ui: { action: "list", filters: { category: "mixer" } } });
    expect(list.view.cards[0].picture).toContain("/products/home-appliances/");
    expect(list.view.cards[0].points).toBeUndefined();
    const one = await h.handle({ source: "typed", ui: { action: "focus", id: "mixer-zest-750" } });
    expect(one.view.cards).toHaveLength(1);
    expect(one.view.cards[0].points).toContain("750 watt motor");
    expect(one.view.cards[0].goodFor).toBeTruthy();
    const chosen = await h.handle({ source: "typed", ui: { action: "add", id: "mixer-zest-750" } });
    expect(chosen.view.cart[0].picture).toBe("/products/home-appliances/mixer-zest-750.svg");
  });

  it("keeps an uploaded picture, told by its bytes, and gives it back", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-pictures-"));
    process.env.DATA_DIR = dir;
    vi.resetModules();
    const { savePicture, readPicture } = await import("@/core/pictures");
    const url = await savePicture("demo", PNG);
    expect(url).toMatch(/^\/api\/pictures\/[a-f0-9]{32}\.png$/);
    const back = await readPicture(url.split("/").pop()!);
    expect(back).toEqual({ bytes: PNG, type: "image/png" });
    await expect(savePicture("demo", Buffer.from("<svg onload=alert(1)>"))).rejects.toThrow(/not a PNG/);
    await expect(savePicture("demo", Buffer.concat([PNG, Buffer.alloc(1_000_001)]))).rejects.toThrow(/larger than 1 MB/);
    expect(await readPicture("../../etc/passwd")).toBeNull();
  });
});
