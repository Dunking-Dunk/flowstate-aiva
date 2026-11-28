import type { AtomKind, NumberAtom, NumberLexicon } from "./lexicon";
import { normaliseText } from "./text";

/**
 * Number words to values (PLAN 5.4). Pure: pass a lexicon from `loadLexicon`.
 *   "pachpan inch" -> 55          "पचास हज़ार" -> 50000        "dhai sau" -> 250
 *   "fifty thousand" -> 50000     "50k" -> 50000               "1,50,000" -> 150000
 *   "do lakh pachas hazaar" -> 250000                          "do paanch" -> 2 and 5 (two numbers)
 * Spans index into the NORMALISED text (see `normaliseText`).
 */

export interface NumberSpan {
  value: number;
  start: number;
  end: number;
  text: string;
  /** Only an ambiguous word ("do", "saath"): the slot filler decides from context. */
  ambiguous: boolean;
}

export interface ParsedNumbers {
  /** The normalised text the spans refer to. */
  text: string;
  spans: NumberSpan[];
}

// Digits (with Western or Indian grouping and decimals) or a word of letters and marks.
const TOKEN =
  /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?|\d+(?:\.\d+)?|[\p{L}\p{M}]+/gu;

type Unit =
  | { kind: "digits"; value: number; start: number; end: number }
  | { kind: "atom"; atom: NumberAtom; start: number; end: number }
  | { kind: "other"; start: number; end: number };

interface Run {
  total: number; // completed thousand/lakh/crore groups
  part: number; // the group being built (below 1000)
  last: AtomKind | "digits";
  start: number;
  end: number;
  atoms: number;
  allAmbiguous: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function toUnits(text: string, lex: NumberLexicon): Unit[] {
  const units: Unit[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const token = m[0];
    const start = m.index ?? 0;
    const end = start + token.length;
    if (/^\d/.test(token)) {
      // A k-suffix ("50k") directly after digits is folded in on the next token, below.
      units.push({ kind: "digits", value: Number(token.replace(/,/g, "")), start, end });
      continue;
    }
    const last = units[units.length - 1];
    // "50k" is 50000, but "4k" is a TV resolution, not a thousand: only fold a suffix after 10 or more.
    if (last && last.kind === "digits" && last.end === start && lex.kSuffix.has(token) && last.value >= 10) {
      last.value *= 1000;
      last.end = end;
      continue;
    }
    const atom = lex.atoms.get(token);
    units.push(atom ? { kind: "atom", atom, start, end } : { kind: "other", start, end });
  }
  return units;
}

export function parseNumbers(input: string, lex: NumberLexicon): ParsedNumbers {
  const text = normaliseText(input);
  const units = toUnits(text, lex);
  const spans: NumberSpan[] = [];
  let run: Run | null = null;
  let prevEnd = 0;

  const flush = () => {
    if (!run) return;
    spans.push({
      value: round2(run.total + run.part),
      start: run.start,
      end: run.end,
      text: text.slice(run.start, run.end),
      ambiguous: run.atoms === 1 && run.allAmbiguous,
    });
    run = null;
  };

  for (const u of units) {
    // Punctuation or other characters between two number words end the number.
    if (run && /\S/.test(text.slice(prevEnd, u.start))) flush();
    prevEnd = u.end;

    if (u.kind === "other") {
      flush();
      continue;
    }

    if (u.kind === "digits") {
      flush();
      run = { total: 0, part: u.value, last: "digits", start: u.start, end: u.end, atoms: 0, allAmbiguous: false };
      continue;
    }

    const a = u.atom;

    if (a.kind === "mult") {
      if (!run) {
        run = { total: 0, part: 1, last: "mult", start: u.start, end: u.end, atoms: 0, allAmbiguous: true };
      }
      if (a.value === 100) {
        run.part = (run.part || 1) * 100;
      } else {
        run.total += (run.part || 1) * a.value;
        run.part = 0;
      }
      run.last = "mult";
      run.end = u.end;
      run.atoms++;
      run.allAmbiguous &&= a.ambiguous;
      continue;
    }

    // A word joins the current number only after a multiplier ("sau" + "pachas"),
    // or when an English ones word follows a tens word ("twenty" + "five").
    const joins =
      run !== null &&
      (run.last === "mult" || (a.kind === "ones" && run.last === "tens" && run.part % 10 === 0 && run.part < 100));

    if (run && joins) {
      run.part += a.value;
      run.last = a.kind;
      run.end = u.end;
      run.atoms++;
      run.allAmbiguous &&= a.ambiguous;
    } else {
      flush();
      run = { total: 0, part: a.value, last: a.kind, start: u.start, end: u.end, atoms: 1, allAmbiguous: a.ambiguous };
    }
  }
  flush();
  return { text, spans };
}

export function extractNumbers(input: string, lex: NumberLexicon): NumberSpan[] {
  return parseNumbers(input, lex).spans;
}

/** Replace number words with digits in the normalised text. Ambiguous single words stay as words unless asked. */
export function replaceNumbers(input: string, lex: NumberLexicon, opts: { includeAmbiguous?: boolean } = {}): string {
  const { text, spans } = parseNumbers(input, lex);
  let out = text;
  for (const s of [...spans].reverse()) {
    if (s.ambiguous && !opts.includeAmbiguous) continue;
    out = out.slice(0, s.start) + String(s.value) + out.slice(s.end);
  }
  return out;
}
