// Turns a CSV file into packs/vertical/<pack>/catalog.json (task 1.7).
// Columns: id,label,price plus any attribute columns (size, panel, hz...).
// "kind" is fare/tv (the default for the pack) or addon; the engine searches by it.
// Empty cells are skipped; numbers and true/false keep their type.
//
// Usage: node scripts/import-catalog.mjs <ticketing|tv-retail> <file.csv> [--force] [--out <file>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [pack, csvPath, ...flags] = process.argv.slice(2);
if (!["ticketing", "tv-retail"].includes(pack) || !csvPath) {
  fail("Usage: node scripts/import-catalog.mjs <ticketing|tv-retail> <file.csv> [--force] [--out <file>]");
}
const outFlag = flags.indexOf("--out");
const out = outFlag >= 0 ? path.resolve(flags[outFlag + 1]) : path.join(root, "packs", "vertical", pack, "catalog.json");
if (fs.existsSync(out) && !flags.includes("--force")) fail(`${out} already exists. Use --force to replace it.`);

/** Small CSV reader: quoted cells, doubled quotes, commas and line breaks inside quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") (row.push(cell), (cell = ""));
    else if (c === "\n") (row.push(cell), rows.push(row), (row = []), (cell = ""));
    else if (c !== "\r") cell += c;
  }
  if (quoted) fail("A quoted cell is never closed.");
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((v) => v.trim()));
}

const value = (s) =>
  /^true$/i.test(s) ? true : /^false$/i.test(s) ? false : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;

const [header, ...rows] = parseCsv(fs.readFileSync(csvPath, "utf8").replace(/^﻿/, ""));
const columns = (header ?? []).map((h) => h.trim());
for (const needed of ["id", "label", "price"]) {
  if (!columns.includes(needed)) fail(`The CSV needs a "${needed}" column.`);
}

rows.forEach((cells, n) => {
  if (cells.length !== columns.length) fail(`Row ${n + 2} has ${cells.length} cells but the header has ${columns.length}.`);
});

const seen = new Set();
const items = rows.map((cells, n) => {
  const record = Object.fromEntries(columns.map((c, i) => [c, (cells[i] ?? "").trim()]));
  const { id, label, price, ...rest } = record;
  const line = `Row ${n + 2}`;
  if (!/^[a-z0-9]+([-_][a-z0-9]+)*$/.test(id)) fail(`${line}: id "${id}" must be lowercase words joined by '-' or '_'.`);
  if (seen.has(id)) fail(`${line}: duplicate id "${id}".`);
  if (!label) fail(`${line}: label is empty.`);
  if (!/^\d+$/.test(price)) fail(`${line}: price "${price}" must be whole rupees, digits only.`);
  seen.add(id);
  const attrs = Object.fromEntries(
    Object.entries(rest).filter(([, v]) => v !== "").map(([k, v]) => [k, value(v)]),
  );
  const sold = pack === "ticketing" ? "fare" : "tv";
  attrs.kind ??= sold;
  if (attrs.kind !== sold && attrs.kind !== "addon") fail(`${line}: kind "${attrs.kind}" must be "${sold}" or "addon".`);
  if (attrs.stock !== undefined && typeof attrs.stock !== "boolean") fail(`${line}: stock must be true or false.`);
  // 5. A free item for sale could never be paid for, so the order would be stuck.
  if (attrs.kind !== "addon" && Number(price) === 0) fail(`${line}: price must be above 0 (only an add-on can be free).`);
  return { id, label, price: Number(price), attrs };
});
if (!items.length) fail("The CSV has no items.");

const catalog = { pack, demo: true, note: "Imported demo data. Names and prices are not real.", currency: "INR", items };
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(catalog, null, 2) + "\n", "utf8");
console.log(`Wrote ${items.length} items to ${out}`);
