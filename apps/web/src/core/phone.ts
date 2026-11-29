/**
 * Phone numbers said or typed by the customer, for the receipt. Pure rules, no model: the number never leaves the server.
 *
 * People say numbers many ways: "9876543210", "98765 43210", "nine eight seven six...", "double nine", Hindi words ("नौ आठ सात"),
 * Devanagari or Tamil digits. `digitsFromSpeech` turns any of that into plain digits; `indianMobile` accepts only a real 10-digit
 * mobile number (starting 6 to 9, with an optional +91, 91 or 0 in front).
 */
const WORD_DIGITS: Record<string, string> = {
  zero: "0", oh: "0", o: "0", shunya: "0", "शून्य": "0",
  one: "1", ek: "1", "एक": "1", "ஒன்று": "1",
  two: "2", do: "2", "दो": "2", "இரண்டு": "2",
  three: "3", teen: "3", "तीन": "3", "மூன்று": "3",
  four: "4", char: "4", chaar: "4", "चार": "4", "நான்கு": "4",
  five: "5", paanch: "5", panch: "5", "पांच": "5", "पाँच": "5", "ஐந்து": "5",
  six: "6", chhe: "6", chhah: "6", che: "6", chah: "6", "छह": "6", "छः": "6", "छे": "6", "ஆறு": "6",
  seven: "7", saat: "7", sat: "7", "सात": "7", "ஏழு": "7",
  eight: "8", aath: "8", "आठ": "8", "எட்டு": "8",
  nine: "9", nau: "9", "नौ": "9", "ஒன்பது": "9",
};
const MULTIPLIERS: Record<string, number> = { double: 2, triple: 3, "डबल": 2, "ट्रिपल": 3 };

/** Devanagari (०-९) and Tamil (௦-௯) digits to 0-9. */
const nativeDigits = (s: string): string =>
  s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966)).replace(/[௦-௯]/g, (c) => String(c.charCodeAt(0) - 0x0be6));

export function digitsFromSpeech(text: string, wordsOnly = false): string {
  const tokens = nativeDigits(text.toLowerCase()).split(/[^\p{L}\p{M}\p{Nd}]+/u).filter(Boolean);
  let out = "";
  let times = 1;
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      if (!wordsOnly) out += tok;
      times = 1;
    } else if (tok in MULTIPLIERS) {
      times = MULTIPLIERS[tok];
    } else if (tok in WORD_DIGITS) {
      out += WORD_DIGITS[tok].repeat(times);
      times = 1;
    } else {
      times = 1;
    }
  }
  return out;
}

/** The 10-digit mobile number in `digits`, or null. Accepts +91 / 91 / 0 in front; the number must start with 6, 7, 8 or 9. */
export function indianMobile(digits: string): string | null {
  let d = digits;
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/** "9876543210" -> "98765 43210": the way a person reads a number back to check it. */
export const readable = (d: string): string => `${d.slice(0, 5)} ${d.slice(5)}`;

/** "9876543210" -> "9 8 7 6 5 4 3 2 1 0": for the voice, so each digit is spoken on its own. */
export const spoken = (d: string): string => d.split("").join(" ");
