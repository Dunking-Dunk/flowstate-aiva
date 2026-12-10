/**
 * Seats and show times, as plain functions (docs/MARKET-KIOSK-PLAN.md, phase 3). A product has seats when it says how many: `seat_rows`, `seat_cols` and
 * `shows` ("10:30,14:00,18:30"). Rows are lettered from the screen (A) backwards, seats numbered from 1.
 */
export type Attrs = Record<string, string | number | boolean>;

export const MAX_SEAT_ROWS = 12;
export const MAX_SEAT_COLS = 20;

export const hallOf = (attrs: Attrs): { rows: number; cols: number } | null => {
  const rows = Number(attrs.seat_rows);
  const cols = Number(attrs.seat_cols);
  return Number.isInteger(rows) && Number.isInteger(cols) && rows >= 1 && rows <= MAX_SEAT_ROWS && cols >= 1 && cols <= MAX_SEAT_COLS && showTimes(attrs).length ? { rows, cols } : null;
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
export const showTimes = (attrs: Attrs): string[] => [...new Set(String(attrs.shows ?? "").split(",").map((t) => t.trim()).filter((t) => CLOCK.test(t)))].sort();

/** "18:30" reads "6:30 pm". */
export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export interface Show {
  time: string;
  date: string;
  tomorrow: boolean;
}

/** Every show time with the day it is sold for: today until it starts, then tomorrow. Today's come first. */
export function upcomingShows(attrs: Attrs, now: Date, timeZone: string): Show[] {
  const read = (at: Date) => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
    const get = (type: string) => p.find((x) => x.type === type)?.value ?? "";
    return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
  };
  const today = read(now);
  const next = read(new Date(now.getTime() + 86_400_000));
  const all = showTimes(attrs).map((time) => (time > today.time ? { time, date: today.date, tomorrow: false } : { time, date: next.date, tomorrow: true }));
  return [...all.filter((s) => !s.tomorrow), ...all.filter((s) => s.tomorrow)];
}

export const showKey = (itemId: string, show: { date: string; time: string }) => `${itemId}@${show.date}T${show.time}`;

export const seatCode = (row: number, col: number) => `${String.fromCharCode(65 + row)}${col + 1}`;

export function validSeat(code: string, hall: { rows: number; cols: number }): boolean {
  const m = /^([A-L])([1-9]\d?)$/.exec(code);
  return !!m && m[1].charCodeAt(0) - 65 < hall.rows && Number(m[2]) <= hall.cols;
}

export type RowWish = "front" | "middle" | "back";

/**
 * The best free seats for `need` people: side by side in one row if any row has that many, nearest the middle of the row wanted; otherwise the best single
 * seats. Empty when there are not enough free seats at all.
 */
export function bestSeats(hall: { rows: number; cols: number }, taken: Set<string>, need: number, wish: RowWish = "middle"): string[] {
  const target = wish === "front" ? 0 : wish === "back" ? hall.rows - 1 : Math.round((hall.rows - 1) * 0.6);
  const rows = Array.from({ length: hall.rows }, (_, i) => i).sort((a, c) => Math.abs(a - target) - Math.abs(c - target) || c - a);
  const centre = (hall.cols - 1) / 2;
  for (const row of rows) {
    let best: number | null = null;
    for (let from = 0; from + need <= hall.cols; from++) {
      if (Array.from({ length: need }, (_, i) => seatCode(row, from + i)).some((s) => taken.has(s))) continue;
      const off = (f: number) => Math.abs(f + (need - 1) / 2 - centre);
      if (best === null || off(from) < off(best)) best = from;
    }
    if (best !== null) return Array.from({ length: need }, (_, i) => seatCode(row, best! + i));
  }
  const single = rows.flatMap((row) =>
    Array.from({ length: hall.cols }, (_, col) => col).sort((a, c) => Math.abs(a - centre) - Math.abs(c - centre)).map((col) => seatCode(row, col)).filter((s) => !taken.has(s)),
  );
  return single.length >= need ? single.slice(0, need) : [];
}

/** Seats named aloud or typed: "C4", "c4 and c5", "row C seat 4". A lone "a 2" is not a seat ("a 2 ticket"...). */
export function seatsInText(text: string, hall: { rows: number; cols: number }): string[] {
  const t = text.toLowerCase();
  const found: string[] = [];
  const row = /\brow\s+([a-l])\b(?:\s+seats?)?\s+(\d{1,2})\b/.exec(t);
  if (row) found.push(`${row[1]}${row[2]}`);
  for (const m of t.matchAll(/\b([a-l])(\d{1,2})\b/g)) found.push(`${m[1]}${m[2]}`);
  for (const m of t.matchAll(/\b([b-l]) (\d{1,2})\b/g)) found.push(`${m[1]}${m[2]}`);
  return [...new Set(found.map((s) => s.toUpperCase()))].filter((s) => validSeat(s, hall));
}

const WORDS: Record<RowWish, string[]> = {
  front: ["front", "aage", "munnadi", "आगे", "முன்", "முன்னாடி"],
  back: ["back row", "back side", "at the back", "in the back", "last row", "peeche", "pichhe", "pinnadi", "पीछे", "பின்", "பின்னாடி"],
  middle: ["middle", "centre", "center", "beech", "nadu", "naduvula", "बीच", "நடு", "நடுவில்", "நடுவுல"],
};
export const rowWish = (text: string): RowWish | undefined => (Object.keys(WORDS) as RowWish[]).find((w) => WORDS[w].some((x) => text.toLowerCase().includes(x)));

const DAY_PARTS: [from: string, to: string, words: string[]][] = [
  ["00:00", "11:59", ["morning", "subah", "kaalai", "सुबह", "காலை"]],
  ["12:00", "16:59", ["matinee", "afternoon", "dopahar", "madhiyam", "दोपहर", "மதியம்"]],
  ["17:00", "19:59", ["evening", "shaam", "maalai", "saayangaalam", "शाम", "மாலை", "சாயங்காலம்"]],
  ["20:00", "23:59", ["night show", "night", "raat", "iravu", "रात", "இரவு", "நைட்"]],
];

/** The show time a sentence asks for: a clock time ("6:30", "the 630 show", "18.30") or a part of the day ("evening show"). */
export function showInText(text: string, times: string[]): string | undefined {
  const t = text.toLowerCase();
  for (const m of t.matchAll(/(?<![\d₹])(\d{1,2})(?:[:. ]?([0-5]\d))?\s*(am|pm|o'? ?clock|show|baje|mani)?(?!\d)/g)) {
    const [, h, min, tail] = m;
    if (!min && !tail) continue; // a bare number is how many, not when
    const hour = Number(h);
    const wanted = times.find((time) => {
      const [th, tm] = time.split(":").map(Number);
      const sameHour = th === hour || (tail !== "am" && hour < 12 && th === hour + 12);
      return sameHour && (min === undefined || tm === Number(min));
    });
    if (wanted) return wanted;
  }
  for (const [from, to, words] of DAY_PARTS) {
    if (words.some((w) => t.includes(w))) return times.find((time) => time >= from && time <= to);
  }
  return undefined;
}
