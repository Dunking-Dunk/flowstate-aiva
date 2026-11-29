import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addToCart, cartTotal, removeFromCart } from "@/core/cart";
import { FileCatalog, loadCatalog } from "@/modules/catalog/catalog";
import { CatalogFileSchema } from "@/modules/catalog/schema";

const packs = path.resolve(__dirname, "../../../packs");
const tickets = loadCatalog("ticketing", packs);
const tvs = loadCatalog("tv-retail", packs);
const ids = async (p: Promise<{ id: string }[]>) => (await p).map((i) => i.id);

describe("ticketing catalog", () => {
  it("answers the engine's fare search and holds the add-on ids upsell.json names", async () => {
    // What the engine sends: pack and kind only, then it sorts by price.
    expect(await ids(tickets.search({ filters: { pack: "ticketing", kind: "fare" }, limit: 10 }))).toEqual([
      "single",
      "return",
      "daypass",
    ]);
    expect((await tickets.get("addon_return"))?.price).toBe(35);
    expect((await tvs.get("addon_mount"))?.price).toBe(1499);
  });

  it("leaves add-ons out of a search unless asked for", async () => {
    expect(await ids(tickets.search({ limit: 10 }))).not.toContain("addon_return");
    expect(await ids(tickets.search({ filters: { kind: "addon" } }))).toEqual(["addon_return", "audio_guide"]);
  });
});

describe("tv catalog", () => {
  it("has 23 TVs covering every size the parser accepts", async () => {
    const all = await tvs.search({ filters: { kind: "tv" }, limit: 100 });
    expect(all).toHaveLength(23);
    for (const size of [32, 43, 50, 55, 65, 75]) expect(all.some((i) => i.attrs.size === size)).toBe(true);
  });

  it("respects size and budget, and ranks by use while keeping the cheapest in view", async () => {
    const q = { filters: { size: 55, maxPrice: 50000, use_case: "cricket" } };
    expect(await ids(tvs.search(q))).toEqual(["nova55", "kiran55", "aura55"]);
    expect(await ids(tvs.search({ ...q, limit: 2 }))).toEqual(["nova55", "kiran55"]);
    expect(await ids(tvs.search({ filters: { size: 55, use_case: "movies" } }))).toEqual(["orbit55", "lumen55", "kiran55"]); // the OLED Lumen 55 ranks second for movies
    expect(await tvs.search({ filters: { size: 55, maxPrice: 1000 } })).toEqual([]);
  });

  it("returns copies, so a caller cannot change a price", async () => {
    const item = (await tvs.get("nova55"))!;
    item.price = 1;
    expect((await tvs.get("nova55"))!.price).toBe(49500);
    expect(await tvs.get("nope")).toBeNull();
  });

  it("builds a compare table with formatted values", async () => {
    const table = await tvs.compare(["nova55", "kiran55", "nova55", "nope"]);
    expect(table.columns).toEqual(["Nova 55", "Kiran 55"]);
    expect(table.rows[0]).toEqual({ label: "Price", values: ["₹49,500", "₹38,490"] });
    expect(table.rows.find((r) => r.label === "Motion")?.values).toEqual(["120 Hz", "60 Hz"]);
    // Same size on both, so no Screen row; only the first three differences follow the price.
    expect(table.rows.map((r) => r.label)).toEqual(["Price", "Panel", "Motion", "Sound"]);
  });
});

describe("stock", () => {
  it("hides an out-of-stock item from search and get", async () => {
    const catalog = new FileCatalog({
      pack: "tv-retail", demo: true, note: "x", currency: "INR",
      items: [{ id: "addon_mount", label: "Mount", price: 1, attrs: { kind: "addon", stock: false } }],
    });
    expect(await catalog.get("addon_mount")).toBeNull();
    expect(await catalog.search({ filters: { kind: "addon" } })).toEqual([]);
  });
});

describe("limit", () => {
  it("keeps the cheapest match even when it is last in the file", async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `t${i}`, label: `T${i}`, price: i === 11 ? 100 : 1000 + i, attrs: { kind: "tv" },
    }));
    const catalog = new FileCatalog({ pack: "tv-retail", demo: true, note: "x", currency: "INR", items });
    expect(await ids(catalog.search({ limit: 10 }))).toContain("t11");
  });
});

describe("cart", () => {
  it("adds, merges, removes and totals using catalog prices", async () => {
    const fare = (await tickets.get("single"))!;
    const tv = (await tvs.get("addon_mount"))!;
    let cart = addToCart([], fare, 2);
    cart = addToCart(cart, fare);
    cart = addToCart(cart, tv);
    expect(cart.map((l) => l.qty)).toEqual([3, 1]);
    expect(cartTotal(cart)).toBe(3 * 40 + 1499);
    expect(cartTotal(removeFromCart(cart, "addon_mount"))).toBe(120);
    expect(() => addToCart(cart, fare, 0)).toThrow();
  });
});

describe("catalog files and CSV import", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-cat-"));
  const script = path.resolve(__dirname, "../../../scripts/import-catalog.mjs");
  const run = (csv: string, out: string) => {
    const file = path.join(dir, "in.csv");
    fs.writeFileSync(file, csv);
    execFileSync(process.execPath, [script, "tv-retail", file, "--out", out], { stdio: "pipe" });
  };

  it("rejects duplicate ids, fractional prices and data not marked as demo", () => {
    const item = { id: "a", label: "A", price: 1, attrs: {} };
    const file = { pack: "ticketing", demo: true, note: "x", currency: "INR", items: [item] };
    expect(CatalogFileSchema.safeParse(file).success).toBe(true);
    expect(CatalogFileSchema.safeParse({ ...file, items: [item, item] }).success).toBe(false);
    expect(CatalogFileSchema.safeParse({ ...file, items: [{ ...item, price: 1.5 }] }).success).toBe(false);
    expect(CatalogFileSchema.safeParse({ ...file, demo: false }).success).toBe(false);
  });

  it("reads Excel's FALSE as out of stock, and refuses a free item for sale", async () => {
    const out = path.join(dir, "x", "vertical", "tv-retail", "catalog.json");
    run("id,label,price,stock\ntv-1,One,100,FALSE\n", out);
    expect(await loadCatalog("tv-retail", path.join(dir, "x")).get("tv-1")).toBeNull();
    const bad = path.join(dir, "bad2.json");
    expect(() => run("id,label,price,stock\ntv-1,One,100,no\n", bad)).toThrow();
    expect(() => run("id,label,price\ntv-1,One,0\n", bad)).toThrow();
    const item = { id: "a", label: "A", price: 0, attrs: { kind: "tv" } };
    const file = { pack: "tv-retail", demo: true, note: "x", currency: "INR", items: [item] };
    expect(CatalogFileSchema.safeParse(file).success).toBe(false);
    expect(CatalogFileSchema.safeParse({ ...file, items: [{ ...item, attrs: { kind: "addon" } }] }).success).toBe(true);
  });

  it("keeps an inch mark as text, and refuses a row of the wrong width", () => {
    const out = path.join(dir, "inch.json");
    run('id,label,price\na55,Aura 55",46000\nn55,Nova 55",49500\n', out);
    const items = JSON.parse(fs.readFileSync(out, "utf8")).items;
    expect(items.map((i: { id: string; price: number }) => [i.id, i.price])).toEqual([["a55", 46000], ["n55", 49500]]);
    expect(() => run("id,label,price\nx,y,1,extra\n", path.join(dir, "wide.json"))).toThrow();
  });

  it("imports quoted cells and typed attributes into a loadable catalog", async () => {
    const out = path.join(dir, "vertical", "tv-retail", "catalog.json");
    run('id,label,price,size,stock,panel\r\ntv-1,"Test, ""One""",999,55,true,\r\n', out);
    const item = await loadCatalog("tv-retail", dir).get("tv-1");
    expect(item).toEqual({ id: "tv-1", label: 'Test, "One"', price: 999, attrs: { size: 55, stock: true, kind: "tv", pack: "tv-retail" } });
  });

  it("refuses bad rows and does not write a file", () => {
    for (const csv of ["id,label\nx,y", "id,label,price\nx,y,12.5", "id,label,price\nx,y,1\nx,z,2", "id,label,price,kind\nx,y,1,fare"]) {
      const out = path.join(dir, "bad.json");
      expect(() => run(csv, out)).toThrow();
      expect(fs.existsSync(out)).toBe(false);
    }
  });
});
