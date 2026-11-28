# src/nlu (Part 1: Conversation Brain)

Understanding: text normalisation, number words, aliases, intents, slot filling and corrections, confidence.
Spec: PLAN.md section 5.4. Add every real mishearing as a test.

| File | What it does | Status |
|---|---|---|
| `text.ts` | `normaliseText`: NFC, lowercase, nukta and chandrabindu folding, Devanagari/Tamil digits to ASCII | done (1.2) |
| `lexicon.ts` | Builds the number lexicon from `packs/lang/<code>.json` (with `extends`). **Server-side only** (reads files): do not import it from a client component. | done (1.2) |
| `numbers.ts` | `extractNumbers` / `replaceNumbers`: "pachpan" -> 55, "पचास हज़ार" -> 50000, "dhai sau" -> 250, "50k", "1,50,000" | done (1.2) |
| aliases, intents, slots, corrections, confidence | | next (1.3, 1.5) |

## Adding words or a language

A language is data: edit or add `packs/lang/<code>.json` (a `numbers` section with `ones`, `small`, `tens`,
`fractions`, `multipliers`, `ambiguous`, `kSuffix`). `hinglish` extends `en` and `hi`. Tamil and Thanglish use
English words until a Tamil lexicon is reviewed.

## Ambiguous words

Some number words are also ordinary words: Latin "do" (Hindi 2, English "do") and "saath" (60, but usually
"with"). The parser still reports them, with `ambiguous: true`, and the slot filler (1.3) decides from context
(for example "do" followed by "ticket").

## Tests

`tests/nlu/numbers.test.ts` is table-driven from `tests/fixtures/phrases.json`. Those phrases are **seed**
sentences (task 0.4a); replace and extend them with the real recorded transcripts from the first-hour tests.
