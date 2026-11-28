# src/nlu (Part 1: Conversation Brain)

Understanding: text normalisation, number words, aliases, intents, slot filling and corrections.
Spec: PLAN.md section 5.4. Add every real mishearing as a test. **Server-side only**: these files read
`packs/` from disk, so do not import them from a client component.

| File | What it does | Task |
|---|---|---|
| `text.ts` | `normaliseText`: NFC, lowercase, nukta and chandrabindu folding, Devanagari/Tamil digits to ASCII | 1.2 |
| `lexicon.ts` | Builds the number lexicon from `packs/lang/<code>.json` (with `extends`) | 1.2 |
| `numbers.ts` | `extractNumbers` / `replaceNumbers`: "pachpan" 55, "पचास हज़ार" 50000, "dhai sau" 250, "50k" | 1.2 |
| `match.ts` | Unicode-aware word and phrase matching (JavaScript's `\b` never matches Devanagari) | 1.3 |
| `aliases.ts` | Accents and spellings to one word: "sam-sang" samsung, "four-k" 4k | 1.3 |
| `langdata.ts` | Per-language data from the packs: numbers, word lists, intent phrases, aliases | 1.3 |
| `intents.ts` | `detectIntents`: staff, restart, compare, repeat, ask_price, choose, deny, affirm; `clearAffirm` for "only a clear yes continues" | 1.3 |
| `slots.ts` | `extractSlots` (fill and correct), `applySlotUpdates` (new slots plus bus events), `missingRequired` | 1.3 |
| `understand.ts` | One call: aliases, numbers, slots and intents for an utterance | 1.3 |
| confidence thresholds, recovery, confirm-twice | | 1.5 |

## What the slot filler does and does not do

It proposes values; it never decides what happens next (the flow, 1.4) and never invents a price.

- **Names and choices** ("Central", "cricket") come from the pack's `slots.json`, longest match first.
  Names containing digits ("Sector 12") are claimed first, so their digits are never a passenger count.
- **A number goes to at most one slot**, in this order: number with its unit ("55 inch"), count next to a
  ticket word ("do ticket"), money near a budget word or scaled ("50 hazaar"), then the answer to the
  question just asked (`expecting`).
- **Corrections:** a value that differs from a filled slot is `corrected` (`from` is the old one). A value
  taken back in the same sentence ("55 nahi, 50 inch", "Airport nahi, Central") is also `corrected`.
- **Confidence** is the parser's, capped by the speech-recognition confidence when the browser gave one.
  Unusual values (a 57 inch TV, 12 passengers) and ambiguous words ("kal") get a lower score. If two values
  are equally likely the update lists the others in `ambiguousWith` for the recovery screen.
- **Intents:** when slots are filled, a bare "nahi" or "haan" is part of the correction, not the answer to a
  yes/no question, so `clearAffirm` and `clearDeny` are false.

## What counts as a yes

`clearAffirm` is true only for an affirm phrase in a short sentence with **no** deny phrase and **no** blocker anywhere:
a blocker is any word in the language pack's `words.negation` or `words.hold` ("not", "nahi", "wait", "but", "ruko",
"lekin"). So "that is not right", "ok wait", "confirm mat karna" and "yes but wait" never open payment. A blocker
inside an affirm phrase itself is part of that phrase. `words.negation_next` lists words that reject the value right
after them ("airport **not** central" keeps Airport); other negations replace the earlier value ("55 nahi, 50 inch").

## Adding words, names or a language

Everything is data. Language words, intent phrases and aliases live in `packs/lang/<code>.json`
(`words`, `intents`, `aliases`, `numbers`); `hinglish` extends `en` and `hi`. Names, choices and how each
slot is read live in `packs/vertical/<id>/slots.json`.

## Tamil and Thanglish (task T1.11): DRAFT, not reviewed

`packs/lang/ta.json` (Tamil script) and `packs/lang/thanglish.json` (Tamil in Latin letters) both extend `en`,
because customers mix English words (TV, ticket, budget). They carry Tamil number words (formal and spoken:
`ஐம்பத்தைந்து` and `அம்பத்தஞ்சு` are 55; `ஐம்பதாயிரம்` is 50,000; `ஒன்றரை லட்சம்` is 150,000), the endings Tamil glues
to a number ("within 50,000" is one word, handled with aliases), yes/no, staff, compare, price and the rest of the
intents. Reply templates, chip labels and station and use-case names carry `ta` and `thanglish` entries in every
pack's `replies.json` and `slots.json`.

**Written without a Tamil reviewer.** Both packs say `"reviewed": false`. Do not add Tamil or Thanglish to the language
picker until a Tamil speaker has read the packs and the fixtures in `tests/fixtures` (every Tamil sentence there is
mine, not recorded speech). The tables are generated, so the reviewer fixes word lists, not code. Thanglish spelling
varies a lot between speakers; grow it from real transcripts (task 0.4a).

## Known limits

- "4k" is a TV resolution, so a k-suffix only multiplies numbers of 10 or more ("50k" is 50000, "5k" is not).
- Latin "do" (2), "saath" (60) are also ordinary words; they count as numbers only next to a ticket word or
  when they answer the question just asked.
- Two numbers around a negation with no unit ("do nahi teen") are not resolved yet.

## Tests

`tests/nlu/*.test.ts`, table-driven from `tests/fixtures/phrases.json` and `tests/fixtures/utterances.json`.
Those sentences are **seed** data (task 0.4a): replace and extend them with real recorded transcripts.
