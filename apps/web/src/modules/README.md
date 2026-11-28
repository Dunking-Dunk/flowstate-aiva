# src/modules

One folder per module, each exporting a manifest (`src/core/module.ts`) and implementing an
interface from `src/core/providers.ts`. Keyless defaults first; keyed adapters report `key_not_set`.

| Folder | Owner part | Notes |
|---|---|---|
| `stt/` | Part 2 (browser), Part 1 (sarvam) | Chrome speech recognition default |
| `tts/` | Part 2 | Browser voice default, Sarvam Bulbul optional |
| `llm/` | Part 1 | Understanding only, never prices |
| `avatar/` | Part 2 | Drawn avatar default |
| `catalog/`, `payment/`, `billing/`, `notify/`, `analytics/` | Part 3 | Demo payment, simulated send |
| `admin/` | Part 3 | Admin module (queries, charts, toggles); rendered by `src/app/admin/page.tsx` |
| `emotion/` | Part 1 | Keywords, repetition, speech rate |
