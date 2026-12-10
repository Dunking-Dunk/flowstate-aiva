# Plan: visit memory, bigger orders, richer products, selling styles

Written 10 December 2026. Code freeze is 12 December, the finale 13 December. Sections 3.0 to 3.3 are built; 3.4 is not. Updated the same day: all of it is to be
built in one go (not spread up to the freeze), and movie tickets are left out.

## 1. What was asked

- Understand people better: keep the whole of one visit in mind, so the conversation makes sense from start to end.
- Retail (home appliances): the admin adds more about each product, with a picture; the customer sees it while choosing and when buying.
- More than one product in one order, in the appliance showroom and at the snack counter. Metro, pantry and canteen need no pictures or extra detail.
- Each kind of shop sells in its own way, chosen in the admin as a preset: showroom or market seller, metro ticket, canteen with some upsell, snack counter.

## 2. Where we are today

| Area | Today | The gap |
|---|---|---|
| Memory of a visit | The model sees the last 3 exchanges, each cut short (`shopper.py`, `run_tools`; `agent.py`, `remember_turn` keeps 4) | Anything said earlier is gone |
| | Small talk, explanations and directions answered by the chat route are not put in that history | "Tell me more about that" can have nothing to refer to |
| | Only the fixed details are kept (budget, size, use) | "We are five at home", "my kitchen is small", "not that brand" are forgotten |
| | Who said it (orderer or companion) is decided, then not passed to the model | The model cannot tell two people apart |
| Order | Choosing a product **replaces** the order (`engine.ts`, `chooseCard`: `b.lines = [item]`); only add-ons are added to it | No "and a mixer too", no "two popcorns and a coke" |
| Product | `id`, `label`, `price`, and flat `attrs` (`modules/catalog/schema.ts`) | No description, no selling points, no picture |
| Selling style | A pack is `guide` or `sales`, with a role prompt (800 characters) and a web switch | Behaviour (what it asks, when it upsells) is not selectable |

## 3. Design

### 3.0 Knowing who is who: face, lips and voice

Each signal answers a different question. Together they give every person one label for the visit.

| Signal | Answers | Today |
|---|---|---|
| Face signature | is this the same face as before? | built (`apps/web/src/modules/vision/faces.ts`); thresholds not yet tuned on real people |
| Lip movement | who is talking now? | built (mouth gap from the face points) |
| Voiceprint | is this the same voice? | built; only the person ordering is re-found by it |

**How it works**

1. A face appears and looks at the screen. The browser makes a face signature (a list of numbers) and compares it with the people of this visit. A match gives
   back their label; otherwise it is a new person: A, then B, then C.
2. A sentence is spoken while exactly one person's lips move: the voiceprint made from it is filed under that person. Now their face and voice are linked.
3. Afterwards: face and lips say who is talking, the voice confirms it. Out of view, the voice alone can name them. If the signals disagree, the sentence is `unknown`.
4. The visit ends: faces, voiceprints, labels and memory are all deleted.

**Where it runs.** Face signatures are made and compared **inside the browser** and never leave it. The kiosk sends the agent only the label (as the person's `id`),
so the agent's rules need little change: its voiceprints are already kept per id.

**Model.** OpenCV Zoo **SFace** (Apache 2.0, about 39 MB), run with `onnxruntime-web` in a background worker: about 50 ms a signature on the development laptop
(the smaller 8-bit version took 290 ms). It needs the face straightened from five points,
which the face landmarker already gives, so no second detector is needed. Its published cosine threshold is 0.363; ours must be tuned on real faces.
**Not** InsightFace's models: they are for non-commercial research only.

**Cost.** A signature is made when a person appears or is in doubt, not on every frame.

**What the research says.** A social-robot study (Abbo and others, 2025) named speakers with enrolled faces and voices. Face named the right person 80 to 95% of
the time; voice 18 to 27%, mostly giving no answer because turns were short or overlapped. Face is the stronger signal for "who", so adding it is worth it. Their
people were enrolled beforehand and ours are not, so expect to tune.

**Still hard**

- **Voices on top of each other.** One microphone mixes them. Separating them (target speaker extraction) is research work that is heavy and needs a clean sample
  of each voice; not planned. Such a sentence stays `unknown` and she asks again. A microphone array that gives the direction of a voice, matched to where each face
  is, would help later; the same study had trouble getting it accurate.
- **Look-alikes, poor light, masks, faces turned away** weaken the match. The camera follows at most 3 faces today (`numFaces`).
- **Better lip reading** (Light-ASD, LR-ASD, both MIT, judge lips against sound) could replace the mouth-gap rule later; no browser-ready version was found.

**Privacy and law.** A face signature is personal data, even kept for minutes. India's DPDP Act has no separate biometric class, and its notice and consent duties
start about May 2027; show a notice on screen now anyway, and keep the shop's camera switch off by default. Remembering someone **on another day** means storing it,
which needs their consent and is not in this plan. This is not legal advice.

Done when, with three real people: each keeps their label after turning away, swapping places and stepping out; "who said that?" is right or `unknown`, never the
wrong person; nothing is left after the visit ends.

### 3.1 Visit memory

One object in the agent for each visit (`services/agent/visit.py`), cleared when the visit is cleared. Nothing new is stored on disk.

- **Who:** each person gets a label for the visit (Person A, B, C), never a name. The label comes from 3.0 (face first,
  then voice), so someone who turns away, or steps out and back, keeps it.
- **What was said:** every sentence and tap, the label it came from, and what was answered. All routes write to it. When it cannot be told who spoke (too short
  with no lips seen, or people talking over each other) it is marked `unknown`: a wrong name on a sentence is worse than none.
- **What we know:** short notes taken from each sentence by a second small model call, made on the side so no answer waits for it (not a tool of the main model: that
  would add a round trip and change how it picks the screen tools): need, constraint, dislike, who it is for. Example: `A: family of five`, `B: does not want front-load`.
- **What happened:** products shown, compared, added, removed; offers made and declined.
- **To the model:** a short block each turn with the notes, the order, declined offers and the last 6 exchanges. Older exchanges are already covered by the notes.
- **Privacy:** labels, voiceprints and the memory are deleted when the visit ends. The existing filter stays: nothing personal (phone numbers and the like) goes to
  the model. The admin's conversation log is separate and is on by default.
- **To check before building:** LiveKit Cloud can record sessions if its project setting is on, and the agent does not currently refuse (`record=False`).

Done when, with the real model: "we are five at home" said early changes the recommendation six turns later; a declined offer is not made again; "that one" refers to the right product; a new visit knows none of it; two people's wishes stay apart ("which did I say I wanted?" is answered for whoever asks).

Not in this plan: remembering a returning customer on another day (needs consent screens; `EXTENSION-PLAN.md`, level 2).

### 3.2 More than one product in an order

Switched on by the selling style (3.4). With it off, everything behaves as today.

- Choosing adds a line; choosing the same product again raises its quantity.
- By voice and by touch: "add a coke too", "make it two", "remove the juicer".
- Each product's add-on is offered once; a declined one is not repeated.
- The total, the confirmation, the bill and the payment list every line.

This is the riskiest item: it changes the engine's states, the screens and the voice tools. It goes behind the switch, with tests for both settings.

Built: the switch is `catalog.severalProducts` in a pack's flow.json (on for tv-retail, home-appliances, cafe, cinema-snacks), and 3.4 overrides it per shop. At the cafe
and snack counters speech goes through the store's rules, not the model (their items have size and milk choices the model's tools do not take), so one sentence names one
product there.

### 3.3 Richer products, with pictures

On for the showroom and TV styles; off for metro, canteen and snacks.

- **New optional fields:** description, up to 5 selling points, "good for" (who or what it suits), picture.
- **Admin:** the product form gets these fields and a picture upload (PNG, JPEG or WebP, at most 1 MB). Spreadsheet import gets the same columns.
- **Storage:** pictures per shop in Postgres, so a rebuild does not lose them; the demo shop keeps them in its data folder.
- **Screen:** a thumbnail on each card; a large picture with the selling points when one product is in focus; the picture again at confirmation and on the bill.
- **Assistant:** the product list it is given stays one line per product; a `product_details` tool fetches the full text when needed. It may only claim what the admin wrote, as prices are handled now.
- **Demo data:** the shipped products are invented, so they need pictures drawn or generated for the demo, never another maker's product photos.

### 3.4 Selling styles (the admin preset)

**Widened on 10 December into [MARKET-KIOSK-PLAN.md](MARKET-KIOSK-PLAN.md):** markets and counters, presets with stages, payments, receipts and the admin screens. Its
"phase 0" is the part meant for before the freeze. The table below is the original short version.

A style is a manner (the role prompt) plus a few switches. The admin picks one per shop in a list and can change the switches.

| Style | Asks about needs first | Upsell | Several products | Pictures and details |
|---|---|---|---|---|
| Showroom adviser | yes | once per product, only if useful | yes | yes |
| Market seller (lively, bundles) | briefly | once per product, plus combos | yes | yes |
| Metro ticket | no | return ticket only | no | no |
| Canteen or pantry | no | one add-on | yes | no |
| Snack counter | no | combo | yes | no |

No style may invent a price, discount or offer: that rule stays in code.

## 4. Order of work

One after another, each with its own branch and pull request, tests and a live run before merging.

| Step | Item | Rough size |
|---|---|---|
| 0 | Commit the people-tracking and "are you still there" fixes (built, not committed) | minutes |
| 1 | 3.0 Face signatures and labels | 8 h, plus tuning with real people |
| 2 | 3.1 Visit memory | 4 h |
| 3 | 3.2 Several products | 6 h |
| 4 | 3.3 Product details and pictures | 5 h |
| 5 | 3.4 Selling styles | 3 h |
| 6 | Run the demo scene twice, in a noisy room, with three people | 2 h |

That is about 28 hours of work, which is tight before the freeze. If time runs short, cut in this order: spreadsheet columns, picture upload (ship pictures with the
demo products instead), editable switches (a plain list of styles). Do not cut step 6.

Left out: movie tickets (film, show time, seat map, held seats: about two days), and remembering returning customers.

## 5. People to tell

- **Sowre:** 3.0 changes the camera code (`usePresence.ts`, `people.ts`); 3.2 and 3.3 change `Kiosk.tsx` and the kiosk screens.

## 6. Decided and open

- Canteen: several products in one order, yes (assumed: it is the same code as the snack counter).
- Movie tickets: left out for now.
- Open: product pictures for the demo, your own or generated ones?

## 7. Sources for 3.0

- Face recognition model and licence: <https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface>
- InsightFace licence: <https://github.com/deepinsight/insightface>
- Social-robot study: <https://arxiv.org/html/2503.15496v2> (figures read from a summary of its table 3)
- Lip and sound speaker detection: <https://github.com/Junhua-Liao/Light-ASD>, <https://github.com/airmeet/LR-ASD>
- DPDP Rules, background: <https://pib.gov.in/PressReleasePage.aspx?PRID=2190655>
