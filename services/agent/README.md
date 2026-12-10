# services/agent: the live voice agent (Tier 1, Part 4)

A small Python service on LiveKit Agents. It is **only the voice pipeline**: it listens to the customer (Deepgram speech-to-text),
hands every sentence to our brain (`POST /api/turn`), and speaks the brain's reply. It holds **no store data and no flow
logic**; the kiosk works without it (Tier 0), and if it is down the kiosk falls back to browser speech.

```
 Kiosk (browser)                    LiveKit Cloud                    services/agent (Python)            Next.js app (the brain)
 ───────────────                    ─────────────                    ───────────────────────            ───────────────────────
 tap mic ──POST /api/livekit-token──────────────────────────────────────────────────────────────────────► mints a join token
          ◄── { url, token, room } ─────────────────────────────────────────────────────────────────────  (room aiva-<session>-<lang>, dispatch "aiva")
 join room, publish mic ───────────► room created ── dispatch "aiva" ─► job starts (reads session, language, pack)
                                                                         GET /api/agent/context ──────────► names for the recogniser
                                                                         Deepgram STT (streaming)
                                     audio ◄────────── speech (English) ─ POST /api/turn ───────────────────► flow, catalog, replies
 subtitles, cards, cart ◄── text stream "aiva.turn" (the TurnResult) ◄──┘
 typed / tapped ── text stream "aiva.input" ──────────────────────────► same brain call; same reply path
 browser speech (Hindi, Hinglish, Tamil) speaks the reply text when the agent has no voice for that language
```

## How a customer's room works
- **One room per customer session and language**, named `aiva-<session id>-<language>`. The session id is the one the kiosk already uses, so the room,
  the saved conversation and the dashboard line up. A new customer is a new session and a new room; nothing carries over.
- The kiosk asks `/api/livekit-token` when the customer first taps the microphone (not on page load), so an idle kiosk costs
  no agent minutes. The token is signed on the server, lasts 15 minutes, is for that one room, and carries an explicit
  dispatch of the agent `aiva` with the session id, language and pack as metadata. The room closes shortly after the
  customer leaves, which ends the agent's job.
- The worker registers once with LiveKit and gets one job per room. A job lives in its own process, so two customers never
  share state.
- **If anything fails** (no keys, token refused, room does not connect within about 5 s, drops mid-session) the kiosk keeps
  working with browser speech and typing. The customer is not stopped.

The agent also sends `aiva.user` `{ speaking }` when the customer's voice starts and stops. Sarvam's speech-to-text sends no words until a sentence ends, so this
is how the kiosk knows not to ask "are you still there?" in the middle of a long one.

## How the store's data reaches it
It does not, on purpose. The agent talks only to the brain, and the brain reads the catalog, the places and the settings
from the `data/` folder on every turn. So an edit in the admin (a new station, a new price) applies to the next sentence
with no restart and no change here.

One thing is passed along to help recognition: at the start of each job the agent calls `GET /api/agent/context` and gets
the names customers say (stations, TV brands and models, choices, and the spellings added in the admin). They go to
Deepgram as *keyterms*, so "Zoo Gate" added this morning is something the recogniser is told to expect.

## Languages (what each part can do, from Deepgram's own model list for our key)
| Language | Hears (STT) | Speaks (agent) | Speaks (fallback) |
|---|---|---|---|
| English | Deepgram `nova-3`, `en-IN` | Deepgram Aura voice | |
| Hindi | `nova-3`, `hi` | none: Deepgram has no Hindi voice | browser `hi-IN` voice speaks the reply |
| Hinglish | `nova-3`, `hi` | none | browser `en-IN` voice |
| Tamil | `nova-3`, `ta` | none | none in Chrome: subtitles only |

Deepgram's text-to-speech covers English, Spanish, French, German, Italian, Japanese and Dutch only. For a Hindi or Tamil
voice from the agent, add a TTS provider later (the code has one place to change: `voice.py`).

## Settings (environment)
`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `DEEPGRAM_API_KEY`, `ENGINE_URL` (default `http://app:3000` in
Compose, `http://localhost:3000` otherwise). The agent also uses `LIVEKIT_API_SECRET` as the shared secret when it calls the
app's agent endpoints (`/api/agent/*`); those endpoints are not for browsers.

## Run it
```
docker compose --profile voice up --build        # the app and the agent
python agent.py dev                              # the agent alone, on your machine (needs the packages below)
python tools/e2e_room.py                         # a test customer: speaks a sentence into a real room and checks the answer
```
Packages: `pip install -r requirements.txt` (Python 3.11).

## What she remembers of a visit

`visit.py` keeps, in memory and only until the visit ends: the last few exchanges and who said each one (the face labels), notes on what each person needs (a second,
small model call per sentence, made on the side so no answer waits for it), the products looked at closely and the add-ons turned down. The block goes to the model
that drives the screen and to the small-talk model. A sentence with anything personal in it is not kept. `python tools/visit_eval.py` plays two scripted visits
against a real store and model (how to run it is at the top of the file).

## Who is talking (camera and voice ID)

With the camera on, the kiosk sends `aiva.presence` (who is in view, who faces the screen, whose lips move) about five times a second, and the agent decides what to do
with each spoken sentence: act on it, ask the orderer to confirm it, ask to repeat, or ignore it. The decision is in `speaker.py` (plain Python, with the rules of
`docs/EXTENSION-PLAN.md` section 2); the voice part is `voiceprint.py` (sherpa-onnx and a 25 MB speaker model). Every sentence is reported to the kiosk on `aiva.heard`.

- The id of each person is their face label (`A`, `B`, `C`) once the kiosk has looked at the face (`apps/web/src/modules/vision/faces.ts`), and the camera's
  own number (`p1`) before that. The label stays with the face when someone turns away, steps out or changes places, so the voiceprint kept under it does too. Face
  signatures never leave the browser.
- No setup per customer. The first person who speaks while facing the screen is the orderer, and their voice becomes their voiceprint, kept in memory for the visit only.
- She asks to repeat once. If the next sentence is unclear too she does not ask again: the store answers, and its own "did you mean" choices appear on the screen.
- A companion's words are taken as an addition, except at the confirm and pay steps, where she asks the orderer.
- No message from the camera for 15 seconds (off, failed, not switched on in the shop): everything works as it did before.
- A camera that sees nobody never silences a customer on its own: a sentence is ignored only when its voice was compared with the orderer's and did not match.
- A person who comes back under a new camera id, and was never seen beside the orderer, is taken to be the orderer.
- While only one person has been in view, they are never treated as a companion, and a voice sample that has not yet agreed with a second sentence turns nobody
  away: it is replaced. The kiosk likewise keeps a lone person's number (`p1`) when the camera loses them for up to 20 seconds.
- LiveKit's early (speculative) replies are switched off (`preemptive_generation=False`): a reply changes the order, so it runs once, on the whole sentence.
- No speaker model or no `sherpa-onnx`: the camera alone decides. `AIVA_VOICE_ID=off` switches the voice part off; `AIVA_SPEAKER_MODEL` points at another model file.
- `python tools/voice_check.py recordings/*.wav` measures how well it tells your own people apart on your own microphone, and whether `speaker.MATCH` fits.
- `system: "greet"` (someone stopped at the kiosk) is answered with the pack's greeting, spoken, and clears who was the orderer.

Checks: `python test_speaker.py` and `python test_voiceprint.py` (plain Python); `test_agent_who.py` needs LiveKit, so run it in the agent image.

## Words that were not for her

For a spoken sentence of four words or more, the model that runs the screen may answer "that was not said to me"; a second, separate judgement must agree, and then
nothing is said and nothing changes. It is never offered while the store waits for a yes or no (an add-on, the total, payment). Any doubt or failure means she answers.
`AIVA_NOT_FOR_ME=off` switches it off. It works only when a model is configured.

Measured on 10 December 2026 with `python tools/side_talk_eval.py <pack>` (text only, so no noise or mishearing): on the sentences in that file, 0 of 42 customer
sentences were ignored and 30 of 32 bystander ones were; on 40 sentences the wording was not tuned on, 0 of 20 and 16 of 20.

When the web has to be asked (a product-knowledge question, where the pack has web look-up on), she says "Let me check that for you" first, in the customer's
language, so the few seconds are not silence.

## The talking face (avatar), step one
Switch **Admin > Settings > "Talking face (video)"** on (off by default). Then, in each room, the agent:
1. starts a second participant, `aiva-avatar` (kind "agent", attribute `lk.publish_on_behalf` = the agent's identity), in the same room;
2. stops publishing its own audio and streams it to that participant with `DataStreamAudioOutput` (LiveKit's own avatar protocol);
3. the worker's `AvatarRunner` plays the audio and publishes video in sync; the kiosk finds the track by that attribute and shows it in place of the drawn face. If the worker cannot start, or the video drops, the agent speaks directly and the kiosk keeps the drawn face.

`avatar.py` holds `FaceGenerator`, a **stand-in** (a drawn face whose mouth opens with the voice and blinks). It proves the road without a GPU or any download. A photoreal renderer replaces only that class: it receives the same audio frames and returns video frames.

**Step two (not done): MuseTalk through LiveTalking.** Needs an NVIDIA GPU (this machine has an RTX 4070, 12 GB; Docker's NVIDIA runtime is present), Docker images and model weights (several GB, to be sized before downloading), and a face photo that is ours or licensed. Check the weights' licence separately from the code's MIT licence before this is a product.

## What has been checked, and what has not
Checked against real LiveKit Cloud and Deepgram (with `tools/e2e_room.py`, a test customer that joins a real room and speaks):
- A token from `/api/livekit-token` joins one room and dispatches the agent; the worker registers and the app shows live voice **on**.
- English "Two tickets to Central": heard live (captions), the brain filled Central, 2 passengers, today, returned three fares, and the agent spoke the reply. About 2 s from the end of the words to the answer (target 1.5 s: lower `min_endpointing_delay` in `agent.py`).
- Hinglish and Hindi (same recording, a US English voice reading Hindi words, so a weak test): the Hindi recogniser still caught "Central", the brain asked "Kitne ticket chahiye?" in the right language, and the agent correctly left the speaking to the browser voice.
- The agent's own session needs a placeholder language model object (LiveKit 1.9 never runs `llm_node` without one): `NoLLM` in `agent.py`.
- Deepgram refuses keyterm lists over about 500 tokens (HTTP 400): `voice.py` keeps only terms in the language's script, within a budget.

**Not yet checked:** a real person speaking (any language), the browser client end to end (it reached the microphone prompt), the Docker image of the agent, and the latency of a real conversation.

## Not built yet
- A Hindi or Tamil voice from the agent.
- The agent-owned 8 s / 30 s silence clock (PLAN 7.2): for now the kiosk's clock sends `idle_8s` and `idle_30s` through the agent.
- A photoreal avatar (step two above); the stand-in face is the proof of the plumbing.
- Metrics for the admin (end-of-speech to first audio, room failures).
