# Packs (data, not code)

- `lang/<code>.json` (Part 1): UI strings, reply templates, number lexicon, aliases, STT locale.
- `vertical/<id>/` (Part 3): `flow.json`, `catalog.json`, `persona.json`, `upsell.json`, `visual.json`.
- `vertical/<id>/defaults.json` (optional): what a shop of this type starts with, such as timings, `persona` and `data` (never where orders are sent). Read live, so a shop that has not set a value follows it.

Phase 1 ships `ticketing` and `tv-retail`. All demo data (stations, fares, TVs, prices) is **invented**
and must be labelled as demo data in the UI and README. See PLAN.md sections 4 and 5.7.

`lang/ta.json` and `lang/thanglish.json` are drafts (`"reviewed": false`): a Tamil speaker must sign off before the language picker offers them (PLAN T1.11).
