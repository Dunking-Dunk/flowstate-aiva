# Extension plan: a kiosk that sees you, knows who is talking, and behaves like a person

Written 8 December 2026. Finale 13 December. **Proposed, nothing here is built unless section 1 says so.**
It replaces section H of `PLATFORM-PLAN.md` and that plan's rows for 10 to 12 December. Effort sizes and day estimates are estimates.
**Who does what is in section 8:** Sowre takes the camera and the screen, Hursun takes the voice and who is talking.

## 0. The idea in one scene

1. Nobody is there. The assistant idles: looks around, shifts weight, shows today's offers.
2. A person stops and looks at the screen. She turns to them, waves, says "Vanakkam, what can I find for you?"
3. A friend joins. A third person nearby is talking on the phone.
4. The customer asks for a mixer. The friend says "get the one with three jars". Both are heard. The phone call is ignored.
5. The friend's change would alter the total, so she asks the customer: "Shall I add that?"
6. The customer looks away, then back: the conversation carries on.
7. If she is not sure who spoke or what was said: "Sorry, could you say that again?"
8. At the end she folds her hands, offers to remember them next time, and resets when they leave.

## 1. Where we start

| Piece | State today |
|---|---|
| 3D assistant | **Exists.** TalkingHead (MIT) with `mpfb.glb` (CC0, swapped in on 8 December): blinking, idle head movement, eye contact, three moods, mouth driven by loudness. Head and shoulders only, **no hand gestures used**, no greeting |
| Voice | LiveKit room, Silero voice detector, Sarvam speech-to-text and voice, model-led selling, rules fallback |
| Noise | Browser noise suppression only. In the benchmark, talk with no customer was answered 6 of 6 times |
| Camera, who is speaking, recognising people, groups | Not built |
| Hardware | The demo desktop has an NVIDIA graphics card. No USB webcam or directional microphone yet (a phone has served as the webcam) |

## 2. Knowing who is talking (camera plus voice)

No single signal is reliable, so we combine them.

| Signal | Where it runs | Good at | Bad at |
|---|---|---|---|
| Face position, size, head direction | Browser (MediaPipe Face Landmarker) | Who is near and facing the screen | People off camera, poor light |
| Lip movement while speech is heard | Browser (same model, mouth scores) | Short answers: "yes", "two" | Faces turned away, masks, chewing, laughing |
| Voice match (voice ID) | Agent (sherpa-onnx speaker model) | Telling two voices apart when a face is lost | Very short or noisy speech |
| Face match | Browser (OpenCV SFace) | The same person coming back | Twins, bad angles |

**Voice ID needs no enrolment step.** The first sentence spoken while exactly one facing person's lips move becomes that person's voiceprint. It improves on later confident turns and is deleted when the session ends.

### Decision rules

| Camera says | Voice says | She does |
|---|---|---|
| The orderer's lips move | Matches, or too short to judge | Acts on it |
| A facing companion's lips move | Companion or a new voice | Takes it as an addition; the orderer confirms anything that changes money or seats |
| No visible person is speaking | Matches nobody | Stays silent |
| Orderer's face lost (turned away) | Matches the orderer | Acts on it |
| Signals disagree, or two people talk at once | Unsure | "Sorry, could you say that again?" |
| Camera off or failed | n/a | Behaves as today |

- **Repeat politely, once.** If the second try is also unclear, show the choices on screen to tap. Never loop.
- **Orderer:** the first person who speaks to her, facing and nearest. They can hand over ("she will pay"). If they leave and a companion stays, she asks before carrying on.
- **Limit:** when someone talks at the same moment as the customer, their words can still end up in the same sentence. Camera and voice ID cannot separate them. A close directional microphone helps most; otherwise she asks for a repeat.

## 3. Recognising and welcoming people

**Level 1, within one visit (automatic).** Face and voice signatures are held in memory only. It lets her follow the same person after they look away, and keep the cart. Deleted at reset.

**Level 2, returning customer (only if they say yes).**
- Offered after a purchase with an on-screen button, not by voice: "Remember me for next time?"
- Stores a face signature (numbers, not a photo), a first name and the language, on that kiosk only, for 30 days.
- Next visit: "Welcome back!" and the name on screen, only on a strong match. Past purchases are not spoken aloud unless asked.
- A "Forget me" button for the customer, and "delete all" for the manager. Not offered to children.

**Privacy.** Video never leaves the browser. Off by default per shop, with a visible camera indicator and a notice. India's DPDP Rules bring the main notice and consent duties in May 2027; building consent in now avoids rework. Level 2 changes the earlier rule "camera data: nothing stored", so the team should agree to it. Get legal advice before a real shop uses it.

## 4. The 3D assistant

Keep TalkingHead; give it a **behaviour director** that chooses what the body does from what is happening.

| Moment | Behaviour (built into TalkingHead unless marked) |
|---|---|
| Nobody there | Idle sway, glances, now and then a small wave; offers on screen |
| Someone stops and looks | Eyes follow them (`lookAt`), smile, wave (`handup`) or namaste |
| Listening | Eye contact with the person speaking, small nods (custom) |
| Thinking or searching the web | Looks up and away, says a short "let me check" |
| Speaking | Head and hand movement; points to the product on screen (`index` or `side`) |
| Added to cart, paid | `ok` or `thumbup` |
| Cannot help | `shrug`, then offers to call staff |
| Did not catch it | Leans in, hand to ear (custom) |
| Goodbye | Namaste |
| Second person joins | A glance and nod to them |

Changes needed:
- Switch the view from head-and-shoulders to waist-up, or hands will not be seen.
- Done 8 December: the non-commercial `brunette.glb` is replaced by TalkingHead's `mpfb.glb` (CC0, 35 MB, has the ARKit and mouth shapes). For the demo, a computer with the non-commercial `avaturn.glb` (kept out of git) shows that face instead. A custom character with commercial rights is still needed before selling.
- Better lip movement: try HeadAudio (MIT, reads visemes from the audio). It is trained on English, so judge Hindi and Tamil by eye.
- Richer body motion: Mixamo animations are free to use, but the raw files may not be redistributed, so **do not commit them** to this public repository.

A photoreal face also exists in `services/avatar` (needs an NVIDIA GPU). It shows a face, not a body with gestures, so the 3D character is the better choice here.

## 5. Full feature list

Size: S (hours), M (about a day), L (several days). When: **Demo**, **If time**, **Later**.

### Seeing
| Feature | Size | When |
|---|---|---|
| Presence: notice, greet, reset on leaving (replaces the 30 s timer) | M | Demo |
| Ignore passers-by (must stop and look for about 1.5 s) | S | Demo |
| Microphone opens only while someone is at the kiosk | S | Demo |
| Pick the orderer and follow lip movement | M | Demo |
| Head count suggestion: "Two of you, two tickets?" (suggests, never assumes) | S | If time |
| Nod or head shake as yes or no (useful in loud places) | S | If time |
| Thumbs up or open palm to confirm or stop (MediaPipe gestures) | M | Later |

### Hearing and pipeline
| Feature | Size | When |
|---|---|---|
| Voice ID in the conversation | M | Demo |
| Decision rules and "please repeat" | M | Demo |
| "Not meant for me": the model can stay silent | S | Demo |
| Only the orderer can interrupt her | S | If time |
| Tap-to-talk switch for very loud places | S | If time |
| Short filler while a web answer loads (3 to 5 s) | S | Demo |
| Smarter end-of-sentence detection (LiveKit's model covers English and Hindi, not Tamil) | M | Later |
| Voice isolation experiments (target-speaker extraction), judged on the benchmark | L | Later |
| Speaker labels from speech-to-text (Sarvam's live stream has none; Deepgram or Speechmatics would be needed) | M | Later |
| Microphone array: match sound direction to the face | L | Later |
| Local models on the GPU as an internet-outage fallback | L | Later |

### Character
| Feature | Size | When |
|---|---|---|
| Behaviour director with the table in section 4 | M | Demo |
| Waist-up view and eyes that follow the customer | S | Demo |
| Commercially usable avatar | S | If time |
| HeadAudio lip sync | S | If time |
| Custom motions (hand to ear, nod) or Mixamo clips | M | If time |
| Choice of character and outfit per shop | M | Later |

### Welcoming, groups and the app
| Feature | Size | When |
|---|---|---|
| Resume the same cart after looking away | S | Demo |
| Opt-in "welcome back" | M | If time |
| One orderer, companions add, orderer confirms money | M | Demo |
| Per-person lines and split bills | L | Later |
| Idle screen with offers | S | Demo |
| Small strip showing who she is listening to | S | Demo |
| **Judge view** (hidden key): face boxes, who is talking, match score, why a sentence was ignored | S | Demo |
| Camera and microphone picker, full-screen kiosk mode, hidden reset | S | Demo |
| Per-shop setting: camera off, presence, who is speaking, remember me | S | Demo |
| Manager funnel: stopped, talked, bought (counts only, no identities) | M | If time |
| Call staff after two failed attempts | S | If time |
| Cafe and cinema counters led by the model | M | Later |
| Continue on your phone (QR), real UPI payment, WhatsApp receipt | L | Later |

## 6. How it fits the code

```
Browser (Sowre)                                      Agent (Hursun)
modules/vision/     camera -> faces, lips, facing
        |  aiva.presence  ------------------------>  speaker.py   voiceprints + decision rules
        |  aiva.input {system: "greet"}  --------->  agent.py     copies each turn's audio, asks speaker.py
modules/avatar/director.ts                           shopper.py   who said it; orderer confirms money
components/kiosk/   PresenceStrip, JudgeView  <----  aiva.heard
```

### The contract between the two halves (agree it first thing Wednesday)

**`aiva.presence`**, browser to agent, about 5 times a second and at once on a change. No images and no face numbers.

```json
{ "camera": "on", "people": [ { "id": "p1", "near": 0.8, "facing": true, "talking": false, "side": "centre" } ] }
```

- `id` stays the same for a person while they are in view. `near` is 0 to 1. `side` is `left`, `centre` or `right`.
- The agent stamps each message on arrival and keeps the last 15 seconds, so no clocks need to agree.

**`aiva.heard`**, agent to browser, once for every spoken sentence, including ignored ones.

```json
{ "from": "p1", "role": "orderer", "action": "acted", "why": "lips and voice agree", "voice": 0.71 }
```

- `role`: `orderer`, `companion` or `unknown`. `action`: `acted`, `confirm`, `repeat` or `ignored`. `from` and `voice` may be `null`.

**`aiva.input` with `system: "greet"`**, browser to agent, when someone stops at the kiosk. The agent speaks the greeting.

Each half works without the other: with no `aiva.presence` the agent behaves as today, and with no `aiva.heard` the screen does. That is how we build them side by side, and what happens if the camera fails.

Everything sits behind one setting per shop.

## 7. Downloads (approved 8 December)

| What | Size | Licence | Note |
|---|---|---|---|
| `@mediapipe/tasks-vision` and `face_landmarker.task` | a few MB | Library Apache 2.0 | Google's page states neither size nor licence for the model file; check on download |
| `onnxruntime-web` and SFace `face_recognition_sface_2021dec_int8.onnx` | 9.9 MB model | MIT; Apache 2.0 | Training data is not documented upstream. InsightFace models are avoided: non-commercial |
| `sherpa-onnx` (pip) and `wespeaker_en_voxceleb_resnet34_LM.onnx` | 25.3 MB model | Library Apache 2.0 | Each model has its own licence; confirm before selling |
| `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` | 27 MB | as above | Second candidate; keep whichever does better on our voices |
| TalkingHead `mpfb.glb` | 35.1 MB | CC0 | Replaces the non-commercial avatar |
| HeadAudio (`headworklet`, `model-en-mixed.bin`) | under 40 KB | MIT | Lip sync |

## 8. Who does what

Assumes the freeze is the end of Saturday 12 December (the platform plan says 12; an earlier note said 11, so confirm).

| | **Sowre: what she sees and does** | **Hursun: what she hears and who said it** |
|---|---|---|
| Owns | `apps/web`: `modules/vision/` (new), `modules/avatar/`, `components/kiosk/`, shop settings and admin, `package.json` | `services/agent/`, the engine (`core/types.ts`, turn route, flow), crowd benchmark, `requirements.txt` |
| Downloads | MediaPipe face model, SFace and `onnxruntime-web`, HeadAudio | `sherpa-onnx` and the two speaker models |

### Day by day

| Day | Sowre | Hursun | Done when (together) |
|---|---|---|---|
| Wed 9 | Camera tracking (position, facing, lips); send `aiva.presence`; notice, greet, reset; ignore passers-by | Voice ID on each turn's audio; decision rules in `speaker.py`, tested with made-up presence data; answer `greet` | Contract agreed in the morning. Walking up is greeted within 2 s, a passer-by is not, walking away resets |
| Thu 10 | Behaviour director: waist-up view, gestures, eyes follow; microphone open only while someone is there; strip showing who she listens to | Rules wired into real turns; repeat once then tap; "not meant for me"; send `aiva.heard` | Evening: join the halves. In a two-person script the customer is heard and the bystander ignored |
| Fri 11 | Judge view, idle screen, camera and microphone picker, full screen and hidden reset, per-shop camera setting; "welcome back" only if all else works | Orderer confirms a companion's change; resume the cart; short filler during web lookups; update the live server | The scene in section 0 runs start to end |
| Sat 12 | Test, tune, business slide | Test, tune, record the backup video, freeze | Section 9 targets, three runs in a row, with 3 or 4 people in a noisy room |

### Other open items

| Item | Who | By |
|---|---|---|
| Get a USB webcam and a directional microphone | Hursun | before Thu 10 |
| Try the new sales conversation by voice, in English, Hindi and Tamil | Hursun | Wed 9 |
| Add the Satya Appliances manager on the Team page | Hursun | Wed 9 |
| Check the model service has credit | Hursun | Fri 11 |
| Business slide: cost per unit, monthly fee, cost per conversation, pilot ask | Sowre | Sat 12 |

**Working rule:** one branch each, small pull requests into `main` at least once a day, and do not edit the other person's folders without telling them.

**If time runs short, cut in this order:** custom motions, "welcome back", group confirm rules, voice ID (lips and facing still pick the speaker). **Keep:** presence, greeting, gestures, repeat.

## 9. Test targets (goals, not yet measured)

- Greeting within 2 s of a person stopping; passers-by greeted at most 1 in 10.
- Bystander speech ignored at least 8 in 10.
- Customer's sentences wrongly ignored at most 1 in 20. This matters most.
- "Please repeat" at most 1 in 10 turns in a noisy room.
- Smooth animation with camera and 3D running together on the demo machine.

Record a two-person and three-person set on the real microphone and camera, and score decisions, not transcripts.

## 10. Risks

| Risk | Guard |
|---|---|
| Venue light or backlight breaks tracking | Test with a light behind; place the camera facing away from windows; fall back to today's behaviour |
| She ignores the real customer | Prefer asking for a repeat over silence; judge view to see why |
| A wrong name greeted aloud | Strong match only; name on screen, not spoken, until confirmed |
| Phone-as-webcam lags or disconnects | Borrow or buy a USB webcam and a directional microphone before Thursday |
| Internet fails at the venue | Recorded backup video |
| Judges ask about privacy | Consent button, off by default, on-device, "Forget me" |

## 11. After the finale

Per-person bills, microphone array, voice isolation, richer character library, offline models, payment and receipt integrations, multi-kiosk "welcome back" (needs a legal review first).

## Sources

- TalkingHead: https://github.com/met4citizen/TalkingHead · HeadAudio: https://github.com/met4citizen/HeadAudio
- Speaker models: https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models
- SFace: https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface · InsightFace terms: https://pypi.org/project/insightface/
- Face Landmarker: https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker
- LiveKit turn detector: https://docs.livekit.io/agents/logic/turns/turn-detector/ · diarization: https://docs.livekit.io/agents/models/stt/diarization/
- Sarvam speech-to-text options: https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/which-api-to-use
- Ready Player Me closure: https://en.wikipedia.org/wiki/Ready_Player_Me
- Mixamo redistribution (community answers): https://community.adobe.com/questions-617/creation-of-an-open-source-game-repository-with-mixamo-animations-568796
- DPDP timeline: https://www.azbpartners.com/bank/indias-digital-personal-data-protection-act-phased-rollout-and-key-compliance-milestones/
