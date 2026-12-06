import { describe, expect, it } from "vitest";
import { CatalogFileSchema } from "@/modules/catalog/schema";
import { comboIds, modifierDelta, modifierWords, modifiers, parseDays, ruleProblems, servedAt } from "@/modules/catalog/rules";

// 2026-12-07 is a Monday. Times are given in India (UTC+5:30), where the shops are.
const IST = "Asia/Kolkata";
const at = (iso: string) => new Date(`${iso}+05:30`);

describe("hours an item is served", () => {
  it("an item with no hours is always on", () => {
    expect(servedAt({ kind: "item" }, at("2026-12-07T03:00:00"), IST)).toBe(true);
  });

  it("breakfast is served from 07:00 to 11:30, the end exclusive, in the shop's own time zone", () => {
    const breakfast = { menu_from: "07:00", menu_to: "11:30" };
    expect(servedAt(breakfast, at("2026-12-07T06:59:00"), IST)).toBe(false);
    expect(servedAt(breakfast, at("2026-12-07T07:00:00"), IST)).toBe(true);
    expect(servedAt(breakfast, at("2026-12-07T11:29:00"), IST)).toBe(true);
    expect(servedAt(breakfast, at("2026-12-07T11:30:00"), IST)).toBe(false);
    // the same instant is 18:30 the evening before in New York: the shop's zone decides, not the server's
    expect(servedAt(breakfast, at("2026-12-07T07:00:00"), "America/New_York")).toBe(false);
  });

  it("days: a range, a list, daily, and a range that wraps the week", () => {
    expect(parseDays("mon-fri")).toEqual([1, 2, 3, 4, 5]);
    expect(parseDays("sat,sun")?.sort()).toEqual([0, 6]);
    expect(parseDays("daily")).toHaveLength(7);
    expect(parseDays("fri-mon")?.sort()).toEqual([0, 1, 5, 6]);
    expect(parseDays("someday")).toBeNull();
    const weekdayLunch = { menu_from: "12:00", menu_to: "15:00", menu_days: "mon-fri" };
    expect(servedAt(weekdayLunch, at("2026-12-07T13:00:00"), IST)).toBe(true); // Monday
    expect(servedAt(weekdayLunch, at("2026-12-12T13:00:00"), IST)).toBe(false); // Saturday
    expect(servedAt({ menu_days: "sat,sun" }, at("2026-12-12T03:00:00"), IST)).toBe(true); // days alone
  });

  it("an overnight window belongs to the day it started", () => {
    const late = { menu_from: "22:00", menu_to: "02:00", menu_days: "fri" };
    expect(servedAt(late, at("2026-12-11T23:00:00"), IST)).toBe(true); // Friday night
    expect(servedAt(late, at("2026-12-12T01:00:00"), IST)).toBe(true); // Saturday 01:00 is still Friday's
    expect(servedAt(late, at("2026-12-11T01:00:00"), IST)).toBe(false); // Friday 01:00 is Thursday's
    expect(servedAt(late, at("2026-12-12T23:00:00"), IST)).toBe(false); // Saturday night
  });

  it("an unknown time zone does not close the shop", () => {
    expect(servedAt({ menu_from: "07:00", menu_to: "08:00" }, at("2026-12-07T12:00:00"), "Not/AZone")).toBe(true);
  });
});

describe("modifiers", () => {
  const latte = { kind: "item", mod_size_small: -10, mod_size_large: 20, mod_milk_oat: 30, mod_milk_almond: 40 };
  it("reads the groups and what each option adds", () => {
    expect(modifiers(latte)).toEqual({ size: { small: -10, large: 20 }, milk: { oat: 30, almond: 40 } });
  });
  it("adds up what was chosen; what the item does not price, or what was not chosen, adds nothing", () => {
    expect(modifierDelta(latte, { size: "large", milk: "oat" })).toBe(50);
    expect(modifierDelta(latte, { size: "small" })).toBe(-10);
    expect(modifierDelta(latte, { size: "regular", milk: "dairy" })).toBe(0);
    expect(modifierDelta({ kind: "item" }, { size: "large" })).toBe(0); // a brownie has no sizes
    expect(modifierDelta(latte, { quantity: 3 })).toBe(0);
  });
  it("names only the options that changed the price", () => {
    const name = (_g: string, o: string) => o;
    expect(modifierWords(latte, { size: "large", milk: "dairy" }, name)).toEqual(["large"]);
    expect(modifierWords(latte, { size: "regular", milk: "oat" }, name)).toEqual(["oat"]);
    expect(modifierWords(latte, { size: "regular", milk: "dairy" }, name)).toEqual([]);
  });
});

describe("the catalog file checks these keys", () => {
  const file = (items: object[]) => ({ pack: "cafe", demo: true, note: "invented", currency: "INR", items });
  const item = (id: string, price: number, attrs: object = {}) => ({ id, label: id, price, attrs: { kind: "item", ...attrs } });
  const refused = (items: object[]) => {
    const r = CatalogFileSchema.safeParse(file(items));
    return r.success ? "" : r.error.issues.map((i) => i.message).join("\n");
  };

  it("accepts a menu with modifiers, hours and a combo", () => {
    const r = CatalogFileSchema.safeParse(file([item("latte", 150, { mod_size_large: 20 }), item("brownie", 90, { menu_from: "11:00", menu_to: "22:00" }), item("combo", 220, { includes: "latte,brownie" })]));
    expect(r.success).toBe(true);
  });
  it("refuses a time that is not a time, hours with one end, and days that are not days", () => {
    expect(refused([item("a", 10, { menu_from: "25:00", menu_to: "08:00" })])).toMatch(/menu_from must be a time/);
    expect(refused([item("a", 10, { menu_from: "07:00" })])).toMatch(/both menu_from and menu_to/);
    expect(refused([item("a", 10, { menu_days: "weekdays" })])).toMatch(/menu_days must be like/);
  });
  it("refuses a price change that is not a whole number of rupees", () => {
    expect(refused([item("a", 10, { mod_size_large: 2.5 })])).toMatch(/whole number/);
    expect(refused([item("a", 10, { mod_size: 5 })])).toMatch(/should look like mod_size_large/);
  });
  it("refuses a combo of something that is not there, of itself, of one item, or of another combo", () => {
    expect(refused([item("c", 100, { includes: "a,ghost" }), item("a", 10)])).toMatch(/"ghost", which is not in this catalog/);
    expect(refused([item("c", 100, { includes: "c,a" }), item("a", 10)])).toMatch(/cannot include itself/);
    expect(refused([item("c", 100, { includes: "a" }), item("a", 10)])).toMatch(/at least two/);
    expect(refused([item("a", 10), item("b", 10), item("c", 15, { includes: "a,b" }), item("d", 30, { includes: "c,a" })])).toMatch(/itself a combo/);
  });
  it("the combo's ids are read in order, with spaces ignored", () => {
    expect(comboIds({ includes: "latte, brownie" })).toEqual(["latte", "brownie"]);
    expect(comboIds({})).toEqual([]);
    expect(ruleProblems("x", { includes: "a,b" }, () => ({}))).toEqual([]);
  });
});
