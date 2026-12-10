/**
 * What a catalog item may carry beyond a name and a price (docs/PLATFORM-PLAN.md, workstream B). All of it is stored as flat `attrs` keys, so a catalog item stays a
 * row of plain values everywhere it travels (the file, the database, the admin's editor, a CSV) and nothing about the storage had to change.
 *
 *   mod_<group>_<option>   a price change for choosing that option of a group, in whole rupees (it may be negative): mod_size_large=20, mod_milk_oat=30.
 *                          The group is the name of a slot of the pack (size, milk): what the customer said for that slot picks the option.
 *   menu_from, menu_to     "HH:MM", the hours it is served (breakfast from 07:00 to 11:30). Overnight windows (22:00 to 02:00) work.
 *   menu_days              "mon-fri", "sat,sun" or "daily" (the default): the days it is served.
 *   stock                  false: sold out right now. A manager flips this as the day goes.
 *   barcode                8 to 14 digits: a billing counter adds the item when it is scanned.
 *   shows, seat_rows, seat_cols   a film: "10:30,18:30" and the size of its hall. Seats are then picked on a map (engine/seats.ts).
 *   includes               "id,id": a combo made of these items. A combo is sold at its own price, and is not offered while any item in it is not.
 *
 * Pure functions, no I/O. The time is passed in with the shop's time zone, never read from the machine's.
 */
export type Attrs = Record<string, string | number | boolean>;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MOD_KEY = /^mod_([a-z0-9]+)_([a-z0-9][a-z0-9-]*)$/;

const minutes = (clock: string): number | null => {
  const m = CLOCK.exec(clock);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** The days a `menu_days` value names, or null when it is not valid. "mon-fri" may wrap ("fri-mon"). */
export function parseDays(text: string): number[] | null {
  const v = text.trim().toLowerCase();
  if (v === "" || v === "daily" || v === "all") return [0, 1, 2, 3, 4, 5, 6];
  const out = new Set<number>();
  for (const part of v.split(",")) {
    const range = part.trim().split("-");
    if (range.length > 2) return null;
    const from = DAYS.indexOf(range[0]?.trim().slice(0, 3) as (typeof DAYS)[number]);
    const to = range.length === 2 ? DAYS.indexOf(range[1]?.trim().slice(0, 3) as (typeof DAYS)[number]) : from;
    if (from < 0 || to < 0) return null;
    for (let d = from; ; d = (d + 1) % 7) {
      out.add(d);
      if (d === to) break;
    }
  }
  return [...out];
}

/** The weekday (0 is Sunday) and minutes since midnight in a time zone. */
function localTime(at: Date, timeZone: string): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: Math.max(0, DAYS.indexOf(get("weekday").toLowerCase().slice(0, 3) as (typeof DAYS)[number])), minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Whether the item is on the menu at this moment (its hours and days only; "sold out" is `stock`). */
export function servedAt(attrs: Attrs, at: Date, timeZone: string): boolean {
  const from = typeof attrs.menu_from === "string" ? minutes(attrs.menu_from) : null;
  const to = typeof attrs.menu_to === "string" ? minutes(attrs.menu_to) : null;
  const days = typeof attrs.menu_days === "string" ? parseDays(attrs.menu_days) : null;
  if (from === null && to === null && days === null && attrs.menu_days === undefined) return true;
  let now: { day: number; minute: number };
  try {
    now = localTime(at, timeZone);
  } catch {
    return true; // an unknown time zone must not close a shop
  }
  if (from === null || to === null) return !days || days.includes(now.day);
  const overnight = to <= from;
  // An overnight window belongs to the day it started: 01:00 on Tuesday is Monday's late menu.
  const dayOfWindow = overnight && now.minute < to ? (now.day + 6) % 7 : now.day;
  const inside = overnight ? now.minute >= from || now.minute < to : now.minute >= from && now.minute < to;
  return inside && (!days || days.includes(dayOfWindow));
}

/** The groups and options an item prices: { size: { large: 20 }, milk: { oat: 30 } }. */
export function modifiers(attrs: Attrs): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [key, value] of Object.entries(attrs)) {
    const m = MOD_KEY.exec(key);
    if (m && typeof value === "number") (out[m[1]] ??= {})[m[2]] = value;
  }
  return out;
}

/** What the options chosen add to (or take off) the price. A group the item does not price, or an option it does not list, adds nothing. */
export function modifierDelta(attrs: Attrs, chosen: Record<string, string | number | undefined>): number {
  let delta = 0;
  for (const [group, options] of Object.entries(modifiers(attrs))) {
    const picked = chosen[group];
    if (picked !== undefined && options[String(picked)] !== undefined) delta += options[String(picked)];
  }
  return delta;
}

/** The options that changed the price, in words for a cart line: "large, oat". Options at no charge are not named (a regular size is the usual). */
export function modifierWords(attrs: Attrs, chosen: Record<string, string | number | undefined>, name: (group: string, option: string) => string): string[] {
  const words: string[] = [];
  for (const [group, options] of Object.entries(modifiers(attrs))) {
    const picked = chosen[group];
    if (picked !== undefined && options[String(picked)] !== undefined && options[String(picked)] !== 0) words.push(name(group, String(picked)));
  }
  return words;
}

/** The ids a combo is made of, or [] for an ordinary item. */
export function comboIds(attrs: Attrs): string[] {
  return typeof attrs.includes === "string" ? attrs.includes.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** Why an item's rule keys are wrong, in words for the manager; an empty list when they are fine. */
const PICTURE = /^\/(api\/pictures\/[a-f0-9]{32}\.(png|jpg|webp)|products\/[a-z0-9-]+\/[a-z0-9_-]+\.svg)$/;

/** The selling points of an item: written as one line, separated by |. */
export const sellingPoints = (attrs: Attrs): string[] => String(attrs.points ?? "").split("|").map((p) => p.trim()).filter(Boolean);

export function ruleProblems(id: string, attrs: Attrs, known: (id: string) => Attrs | undefined): string[] {
  const out: string[] = [];
  const has = (k: string) => attrs[k] !== undefined;
  if (has("menu_from") !== has("menu_to")) out.push(`"${id}": give both menu_from and menu_to, or neither`);
  for (const k of ["menu_from", "menu_to"]) if (has(k) && (typeof attrs[k] !== "string" || minutes(String(attrs[k])) === null)) out.push(`"${id}": ${k} must be a time like 07:30`);
  if (has("menu_days") && (typeof attrs.menu_days !== "string" || parseDays(attrs.menu_days) === null)) out.push(`"${id}": menu_days must be like mon-fri, sat,sun or daily`);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith("mod_")) {
      if (!MOD_KEY.test(key)) out.push(`"${id}": "${key}" should look like mod_size_large`);
      else if (typeof value !== "number" || !Number.isInteger(value) || Math.abs(value) > 5000) out.push(`"${id}": ${key} must be a whole number of rupees`);
    }
  }
  // What the screen shows about a product (docs/PRODUCT-CONTEXT-PLAN.md 3.3). A picture is one of ours: shipped, or uploaded here; never an address elsewhere.
  for (const [k, max] of [["description", 400], ["good_for", 80], ["points", 320]] as const) {
    if (has(k) && (typeof attrs[k] !== "string" || String(attrs[k]).length > max)) out.push(`"${id}": ${k} must be text of at most ${max} characters`);
  }
  if (has("points") && typeof attrs.points === "string" && sellingPoints(attrs).length > 5) out.push(`"${id}": give at most five selling points (separated by |)`);
  if (has("picture") && !(typeof attrs.picture === "string" && PICTURE.test(attrs.picture))) out.push(`"${id}": picture must be one uploaded here (or empty)`);
  if (has("barcode") && !/^\d{8,14}$/.test(String(attrs.barcode))) out.push(`"${id}": barcode must be 8 to 14 digits`);
  if (has("shows") || has("seat_rows") || has("seat_cols")) {
    const times = String(attrs.shows ?? "").split(",").map((t) => t.trim());
    if (!times.every((t) => minutes(t) !== null)) out.push(`"${id}": shows must be times like 10:30,18:30`);
    for (const [k, max] of [["seat_rows", 12], ["seat_cols", 20]] as const) {
      const n = Number(attrs[k]);
      if (!Number.isInteger(n) || n < 1 || n > max) out.push(`"${id}": ${k} must be a whole number from 1 to ${max}`);
    }
  }
  if (has("includes")) {
    const parts = comboIds(attrs);
    if (parts.length < 2) out.push(`"${id}": a combo includes at least two items (includes: "latte,brownie")`);
    for (const part of parts) {
      const other = known(part);
      if (part === id) out.push(`"${id}": a combo cannot include itself`);
      else if (!other) out.push(`"${id}": includes "${part}", which is not in this catalog`);
      else if (comboIds(other).length) out.push(`"${id}": includes "${part}", which is itself a combo`);
    }
  }
  return out;
}
