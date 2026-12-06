import { CatalogFileSchema, type CatalogFile } from "./schema";

/**
 * A catalog as a spreadsheet, and a spreadsheet as a catalog (docs/PLATFORM-PLAN.md, workstream G). One row per item: `id`, `label`, `price`, then one column for
 * each attribute (category, stock, mod_size_large, menu_from, includes ...). Managers edit it in Excel or Sheets and bring it back; nothing is saved until the
 * preview of what would change has been confirmed. Pure functions, no I/O.
 */
export type Item = CatalogFile["items"][number];
export type ImportMode = "merge" | "replace";

// --- the CSV format: RFC 4180, with the Excel habits (a byte order mark, CRLF, ; is not a separator) ------------------------------------------------

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("A quote was opened and never closed.");
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const needsQuotes = /[",\n\r]|^\s|\s$/;
export function formatCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (needsQuotes.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n") + "\r\n";
}

// --- a cell that starts with = + @ is a formula to a spreadsheet: it is marked on the way out and unmarked on the way in -----------------------------

const formulaLike = (s: string) => /^[=+@]/.test(s) || /^-(?!\d)/.test(s) || /^[\t\r]/.test(s);
const protect = (s: string) => (formulaLike(s) ? `'${s}` : s);
const unprotect = (s: string) => (s.startsWith("'") && formulaLike(s.slice(1)) ? s.slice(1) : s);

const BASE = ["id", "label", "price"] as const;

export function catalogToCsv(file: CatalogFile): string {
  const keys: string[] = [];
  for (const item of file.items) for (const k of Object.keys(item.attrs)) if (!keys.includes(k)) keys.push(k);
  // kind and category first, then the rest in the order they were met
  keys.sort((a, b) => rank(a) - rank(b));
  const rows = [[...BASE, ...keys]];
  for (const item of file.items) rows.push([item.id, protect(item.label), String(item.price), ...keys.map((k) => (item.attrs[k] === undefined ? "" : protect(String(item.attrs[k]))))]);
  return formatCsv(rows);
}
const rank = (k: string) => (k === "kind" ? 0 : k === "category" ? 1 : k.startsWith("mod_") ? 3 : k.startsWith("menu_") ? 4 : 2);

// --- the rows into items -----------------------------------------------------------------------------------------------------------------------

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** An id from a name, that is not in `taken`: "Masala Chai" -> "masala-chai", then "masala-chai-2". */
export function freshId(name: string, taken: Set<string>): string {
  const base = slug(name) || "item";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** "₹ 1,200", "Rs. 120", "120" to 120. null when it is not a whole number of rupees. */
export function parsePrice(raw: string): number | null {
  const t = raw.replace(/[₹\s,]/g, "").replace(/^rs\.?/i, "").replace(/\/-$/, "");
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** true/false and numbers become what they look like; anything else stays text. `asText` keeps a number as text when the catalog already holds that attribute as text. */
function coerce(raw: string, asText: boolean): string | number | boolean {
  const t = unprotect(raw).trim();
  if (/^(true|yes)$/i.test(t)) return true;
  if (/^(false|no)$/i.test(t)) return false;
  if (!asText && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

export interface Parsed {
  items: Item[];
  problems: string[];
}

/** The items a CSV holds, and what is wrong with it in words a manager can act on ("row 4: ..."). `known` is the shop's present catalog, for ids and attribute types. */
export function itemsFromCsv(text: string, known: Item[] = []): Parsed {
  let rows: string[][];
  try {
    rows = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ""));
  } catch (err) {
    return { items: [], problems: [(err as Error).message] };
  }
  if (rows.length === 0) return { items: [], problems: ["The file is empty."] };
  const header = rows[0].map((h) => h.trim());
  const col = (name: string) => header.findIndex((h) => h.toLowerCase() === name);
  const [iId, iLabel, iPrice] = BASE.map(col);
  const problems: string[] = [];
  if (iLabel < 0) problems.push('There is no "label" column.');
  if (iPrice < 0) problems.push('There is no "price" column.');
  const seenHeader = new Set<string>();
  for (const h of header) {
    if (h && seenHeader.has(h.toLowerCase())) problems.push(`The column "${h}" appears twice.`);
    seenHeader.add(h.toLowerCase());
  }
  if (problems.length) return { items: [], problems };

  const textKeys = new Set<string>();
  for (const it of known) for (const [k, v] of Object.entries(it.attrs)) if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) textKeys.add(k);
  const taken = new Set([...known.map((i) => i.id)]);
  const items: Item[] = [];
  const ids = new Set<string>();
  const unnamed = new Set<string>(); // labels of rows that gave no id: the same name twice is a mistake, not two items
  rows.slice(1).forEach((r, n) => {
    const where = `row ${n + 2}`;
    const label = unprotect((r[iLabel] ?? "").trim());
    if (!label) return void problems.push(`${where}: the item has no label.`);
    const price = parsePrice(r[iPrice] ?? "");
    if (price === null) return void problems.push(`${where} (${label}): the price "${(r[iPrice] ?? "").trim()}" is not a whole number of rupees.`);
    let id = iId >= 0 ? (r[iId] ?? "").trim() : "";
    if (!id) {
      if (unnamed.has(label.toLowerCase())) return void problems.push(`${where} (${label}): the item is listed twice.`);
      unnamed.add(label.toLowerCase());
    }
    if (!id) id = known.find((k) => k.label.trim().toLowerCase() === label.toLowerCase())?.id ?? freshId(label, new Set([...taken, ...ids])); // a row without an id is the item of that name
    if (ids.has(id)) return void problems.push(`${where} (${label}): the id "${id}" is used by an earlier row.`);
    ids.add(id);
    const attrs: Item["attrs"] = {};
    header.forEach((h, c) => {
      if (!h || c === iId || c === iLabel || c === iPrice) return;
      const cell = (r[c] ?? "").trim();
      if (cell !== "") attrs[h] = coerce(cell, textKeys.has(h));
    });
    items.push({ id, label, price, attrs });
  });
  return { items, problems };
}

// --- what importing would do ------------------------------------------------------------------------------------------------------------------

export interface ImportPlan {
  mode: ImportMode;
  /** The whole catalog as it would be after the import. */
  result: Item[];
  added: Item[];
  changed: { before: Item; after: Item }[];
  unchanged: number;
  removed: Item[];
  problems: string[];
}

const same = (a: Item, b: Item) => JSON.stringify([a.label, a.price, sortKeys(a.attrs)]) === JSON.stringify([b.label, b.price, sortKeys(b.attrs)]);
const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * What bringing `incoming` into `file` would do. "merge" adds new items and updates the ones with a matching id; the rest are left alone. "replace" makes the
 * catalog exactly the incoming rows, so what is missing is removed (except what `keep` names: the items the pack's add-on offer points at). The result is
 * checked with the same rules the kiosk loads a catalog with, so a combo of an item that is not there is caught here, with the reason.
 */
export function planImport(file: CatalogFile, incoming: Item[], mode: ImportMode, keep: Set<string> = new Set()): ImportPlan {
  const current = new Map(file.items.map((i) => [i.id, i]));
  const added: Item[] = [];
  const changed: ImportPlan["changed"] = [];
  let unchanged = 0;
  for (const item of incoming) {
    const have = current.get(item.id);
    if (!have) added.push(item);
    else if (same(have, item)) unchanged++;
    else changed.push({ before: have, after: item });
  }
  const incomingIds = new Set(incoming.map((i) => i.id));
  const removed = mode === "replace" ? file.items.filter((i) => !incomingIds.has(i.id)) : [];
  const problems: string[] = [];
  for (const r of removed) if (keep.has(r.id)) problems.push(`"${r.id}" is used by this pack's add-on offer, so it cannot be removed. Keep its row in the file.`);
  const result =
    mode === "replace"
      ? incoming
      : [...file.items.map((i) => incoming.find((x) => x.id === i.id) ?? i), ...added];
  const checked = CatalogFileSchema.safeParse({ ...file, items: result });
  if (!checked.success) {
    for (const issue of checked.error.issues) {
      const at = issue.path[0] === "items" && typeof issue.path[1] === "number" ? result[issue.path[1]]?.id : undefined;
      // The rules name the item already ("combo includes ..."); a bare one ("use lowercase words") gets it added.
      problems.push(at && !issue.message.includes(`"${at}"`) ? `"${at}": ${issue.message}` : issue.message);
    }
  }
  else if (incoming.length === 0) problems.push("There is nothing to import.");
  return { mode, result, added, changed, unchanged, removed, problems: [...new Set(problems)] };
}
