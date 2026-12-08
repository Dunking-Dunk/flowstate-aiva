import { describe, expect, it } from "vitest";
import { highlightsFrom, showing } from "@/core/highlights";

describe("the idle screen's list", () => {
  it("shows what is sold, without add-ons, stations or what is out of stock", () => {
    const list = highlightsFrom([
      { label: "Aura 32", price: 13990, attrs: { kind: "tv", stock: true } },
      { label: "Gone", price: 1, attrs: { kind: "tv", stock: false } },
      { label: "Wall mount", price: 999, attrs: { kind: "addon" } },
      { label: "Egmore", price: 0, attrs: { kind: "station" } },
    ]);
    expect(list).toEqual([{ label: "Aura 32", price: 13990 }]);
  });

  it("names a fare that depends on the journey without a price", () => {
    expect(highlightsFrom([{ label: "Single journey", price: 10, attrs: { kind: "fare", fare: "od" } }])).toEqual([{ label: "Single journey", price: null }]);
  });

  it("moves along three at a time", () => {
    expect(showing([1, 2], 5)).toEqual([1, 2]);
    expect(showing([1, 2, 3, 4], 0)).toEqual([1, 2, 3]);
    expect(showing([1, 2, 3, 4], 1)).toEqual([4, 1, 2]);
  });
});
