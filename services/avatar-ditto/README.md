# Ditto face (opt-in add-on)

A second photoreal face, made by [Ditto](https://github.com/antgroup/ditto-talkinghead) from one photo. Compared with the MuseTalk face in
`services/avatar`, which moves the mouth, Ditto moves the whole head: nods, eyebrows, blinks, expression.

It is **off unless you start it**. It answers the same calls as the MuseTalk renderer (plus `/end_talk`, which the agent sends when a
reply is complete), and the kiosk still falls back to the 3D face if it is not there. Run one photoreal renderer at a time: both want the GPU.

## What you need

- An NVIDIA GPU (tried on an RTX 4070, 12 GB) and Docker with the NVIDIA runtime.
- About 4 GB of model files and about 11 GB for the image.
- A square front-facing photo with room around the head: `services/avatar/input/face_square.png` (768×768 works well).
  The agent's default voice is a woman's (`ritu`): use a woman's photo, or set `SARVAM_SPEAKER=shubh` for a man's voice.

## Set up

```powershell
git clone https://huggingface.co/digital-avatar/ditto-talkinghead services/avatar-ditto/checkpoints   # needs git-lfs; git-ignored
docker compose --profile ditto build ditto
```

Model files kept somewhere else? Set `DITTO_CHECKPOINTS` to that folder. A photo kept somewhere else: `DITTO_FACE_DIR`.

## Run it

```powershell
$env:AVATAR_RENDERER_URL = "http://ditto:8010"
docker compose --profile voice --profile ditto up -d agent ditto
```

In the admin, switch on "talking face" (`avatar.video`), then reload the kiosk. The model takes about a minute to load; until then the
kiosk shows the 3D face.

To go back, stop it and start the agent without the variable:

```powershell
docker compose stop ditto
```

```powershell
$env:AVATAR_RENDERER_URL = $null
docker compose --profile voice up -d agent
```

## How it behaves

- **12.5 drawn frames a second.** Ditto draws about 20 a second on an RTX 4070 and speech needs 25, so every second frame is drawn.
  Motion is a little less smooth than the MuseTalk face.
- **A reply is drawn in pieces, as its voice arrives.** The voice is cut at pauses between words (`chunking.py`): the first piece is at
  least 1.2 s, later ones at least 2.5 s and never more than 4.5 s. Each piece is drawn while the earlier ones play (Ditto draws faster than
  speech), so the face starts after about the first second of voice instead of after the whole reply, and a long reply waits no longer than a short
  one. A piece starts playing only when its drawing is far enough ahead. The head makes a small jump at each join, which falls in a pause.
  `python test_chunking.py` checks where the cuts fall.
- **Measured on an RTX 4070, before the voice was cut into pieces** (so a reply waited for all its voice), through the agent's own face client: the first picture is ready 0.8 s after a 2 s sentence has
  arrived and 2.2 s after a 7.8 s one; add the 0.35 s pause and the time the voice takes to arrive. No stalls while speaking, and
  an interruption stops it at once. Not yet watched in the kiosk screen itself.
- **What the customer waits.** In the same test, with the voice arriving at about twice speaking speed, the face began talking
  2.6 s after the first sound of a 2 s sentence reached it, and 7.0 s for a 7.8 s one. That is slow for a live conversation.
- **Alive when silent.** At start-up Ditto draws 6 s of silence once (`DITTO_IDLE_S`, 0 = one still picture) and that is looped back and
  forth while nobody is being spoken to: a closed mouth, a little head sway and blinking, not a frozen photo. A contact sheet of those
  pictures is saved to `/tmp/idle_sheet.png` in the container (`DITTO_IDLE_DEBUG`) so you can check the mouth stays shut.
- **One sentence at a time** on one GPU. A second kiosk waits its turn.

Settings (environment of the `ditto` service): `DITTO_STEPS` (default 10), `DITTO_FACE`, `DITTO_CHECKPOINTS`.

## Licences to check before this goes in front of customers

- Ditto's code is Apache-2.0. Its model download includes face-detection and landmark models that come from InsightFace, whose
  published models are for **non-commercial research** unless you license them.
- A photo of a real person needs that person's consent; an AI-generated face needs the generator's terms to allow it.
