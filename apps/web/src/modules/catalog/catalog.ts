import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKS_DIR, packOverridePath } from "@/core/paths";
import type { CatalogItem, CatalogPort } from "@/core/ports";
import type { CompareTable } from "@/core/types";
import { CatalogFileSchema, type CatalogFile } from "./schema";

/**
 * Real CatalogPort (task 1.7).
 *
 * search():
 *  - `text` matches part of the label or brand.
 *  - `filters.maxPrice` keeps items at or under that price.
 *  - `filters.use_case` (TVs) only changes the order, it never hides items.
 *  - any other filter must equal the item's attribute (`size`, `kind`, `pack`...).
 *  - without a `kind` filter only things to buy are returned, not add-ons.
 *  - out-of-stock items are left out here and by get(), so they cannot be offered or chosen.
 * Ranking follows the customer's need and price only, and the cheapest match is always among
 * the results, so a cheaper option can be shown (PLAN 3.5).
 */

type Query = Parameters<CatalogPort["search"]>[0];

const PANEL_RANK: Record<string, number> = { OLED: 3, QLED: 2, LED: 1 };
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const panel = (i: CatalogItem) => PANEL_RANK[String(i.attrs.panel)] ?? 0;

/** Bigger is better. Items that score the same are ordered cheapest first. */
const SCORES: Record<string, (i: CatalogItem) => number> = {
  cricket: (i) => num(i.attrs.hz) * 10 + panel(i),
  gaming: (i) => num(i.attrs.hz) * 10 + panel(i),
  movies: (i) => panel(i) * 1000 + num(i.attrs.sound_w),
  general: () => 0,
};

/** Candidate rows of the compare table, most useful first. Other attributes are internal. */
const COMPARE_ROWS: [attr: string, label: string, format: (v: string | number | boolean) => string][] = [
  ["size", "Screen", (v) => `${v} inch`],
  ["panel", "Panel", String],
  ["hz", "Motion", (v) => `${v} Hz`],
  ["sound_w", "Sound", (v) => `${v} W`],
  ["os", "Smart TV", String],
  ["watts", "Power", (v) => `${v} W`],
  ["jars", "Jars", String],
  ["litres", "Capacity", (v) => `${v} L`],
  ["doors", "Doors", String],
  ["kg", "Capacity", (v) => `${v} kg`],
  ["type", "Type", String],
  ["ton", "Cooling", (v) => `${v} ton`],
  ["star", "Energy rating", (v) => `${v} star`],
  ["warranty_years", "Warranty", (v) => `${v} year${v === 1 ? "" : "s"}`],
  ["validity", "Valid", String],
];

const MAX_DIFFERENCES = 3;

export const formatINR = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export class FileCatalog implements CatalogPort {
  private items: CatalogItem[];

  constructor(file: CatalogFile) {
    this.items = file.items.map((i) => ({ ...i, attrs: { ...i.attrs, pack: file.pack } }));
  }

  async search(q: Query): Promise<CatalogItem[]> {
    const { maxPrice, use_case, ...equal } = q.filters ?? {};
    const text = q.text?.trim().toLowerCase();
    const limit = Math.max(0, q.limit ?? 3);

    const matches = this.items.filter(
      (i) =>
        i.attrs.stock !== false &&
        ("kind" in equal || i.attrs.kind !== "addon") &&
        (!text || [i.label, i.attrs.brand].join(" ").toLowerCase().includes(text)) &&
        (typeof maxPrice !== "number" || i.price <= maxPrice) &&
        Object.entries(equal).every(([key, value]) => i.attrs[key] === value),
    );

    const score = typeof use_case === "string" ? SCORES[use_case] : undefined;
    // Without a use to rank by, cheapest first, so the limit never cuts the cheapest match.
    const ranked = [...matches].sort((a, b) => (score ? score(b) - score(a) : 0) || a.price - b.price);
    const top = ranked.slice(0, limit);

    if (score && top.length > 1) {
      const cheapest = ranked.reduce((a, b) => (b.price < a.price ? b : a));
      if (!top.includes(cheapest)) top[top.length - 1] = cheapest;
    }
    return structuredClone(top);
  }

  async get(id: string): Promise<CatalogItem | null> {
    const item = this.items.find((i) => i.id === id && i.attrs.stock !== false);
    return item ? structuredClone(item) : null;
  }

  async compare(ids: string[]): Promise<CompareTable> {
    const found = [...new Set(ids)]
      .map((id) => this.items.find((i) => i.id === id))
      .filter((i): i is CatalogItem => i !== undefined);

    const rows = [{ label: "Price", values: found.map((i) => formatINR(i.price)) }];
    // One item is not compared with anything: its whole sheet. Two are compared on up to three real differences (more would push the
    // choose buttons off screen); three or four have more to tell apart and the table is wider, so up to six.
    const single = found.length === 1;
    const most = found.length > 2 ? 6 : MAX_DIFFERENCES;
    for (const [attr, label, format] of COMPARE_ROWS) {
      if (!single && rows.length > most) break;
      if (single ? found[0].attrs[attr] === undefined : new Set(found.map((i) => i.attrs[attr])).size < 2) continue;
      rows.push({ label, values: found.map((i) => (i.attrs[attr] === undefined ? "-" : format(i.attrs[attr]))) });
    }
    // The reason is spoken in the customer's language, so the brain writes it.
    return { columns: found.map((i) => i.label), rows };
  }
}

/** Reads and checks a pack's catalog; throws with the reason when the file is wrong. */
export function loadCatalog(pack: string, dir: string = PACKS_DIR): FileCatalog {
  const edited = packOverridePath(pack, "catalog.json"); // the admin's copy wins over the shipped one
  const file = dir === PACKS_DIR && fs.existsSync(edited) ? edited : path.join(dir, "vertical", pack, "catalog.json");
  const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
  const parsed = CatalogFileSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid catalog ${file}:\n${z.prettifyError(parsed.error)}`);
  if (parsed.data.pack !== pack) throw new Error(`${file} says it is for "${parsed.data.pack}", not "${pack}"`);
  return new FileCatalog(parsed.data);
}
