# Photoreal face (Part 4, step two)

A real face that speaks: LiveTalking wrapping MuseTalk 1.5, on an NVIDIA GPU. It replaces only the drawn stand-in in
`services/agent/avatar.py` (`FaceGenerator`); the room, sync, interruptions and the kiosk's fallback to the drawn face are unchanged.

## What you need
- An NVIDIA GPU (tested target: RTX 4070 12 GB) and Docker with the NVIDIA runtime.
- About 12 GB of disk: ~4 GB of model files, ~8 GB for the image.
- A front-facing photo of the face, saved as `services/avatar/input/face.png`. Use a face you have the right to use.

## Set up
```powershell
git clone --depth 1 https://github.com/lipku/LiveTalking services/avatar/LiveTalking   # the renderer (Apache-2.0)
python services/avatar/download_models.py                                              # model files into services/avatar/models (resumable)
docker build -t aiva-avatar services/avatar
```

## Make the face
The photo needs **room around the head**: the renderer blends the mouth back through a region about 1.5x the face box, and if that
region falls outside the picture every speaking frame fails (no lip movement, and the bridge forwards no sound). A square with the head
in the upper-middle and the shoulders below it works; a tight crop does not.

```powershell
# crop a square around the head and shoulders (adjust the box to your photo), then make the avatar on the GPU
python -c "from PIL import Image; Image.open('services/avatar/input/face.png').crop((50,250,1450,1650)).resize((768,768)).save('services/avatar/input/face_square.png')"
docker run --rm --gpus all -v ${PWD}/services/avatar/models:/app/models -v ${PWD}/services/avatar/data:/app/data -v ${PWD}/services/avatar/input:/app/input aiva-avatar python3 -m avatars.musetalk.genavatar --file input/face_square.png --avatar_id aiva_face --save_path data/avatars
# the generator copies the source into full_imgs/ under its own name, which the renderer cannot read: remove everything but 00000000.png
Remove-Item services/avatar/data/avatars/aiva_face/full_imgs/face_square.png
```
A good check: `coords.pkl`/`mask_coords.pkl` must stay inside the picture (the last box's y2 must be below the picture height).

### Keep the face moving between sentences
From a single photo the avatar has a single frame, so between sentences the face freezes into a picture. Give it many frames and the
renderer cycles through them while nobody speaks (and blends the mouth into each while speaking). One photo can be turned into a
seamless 4 s loop of subtle breathing and head movement:

```powershell
python services/avatar/tools/make_idle_frames.py services/avatar/input/face_square.png services/avatar/input/idle_frames
# then build the avatar from the folder: the same docker run as above, with  --file input/idle_frames
```
A short real video of the person sitting still would look even more natural: pass the video file to `--file` instead.
The first conversation after the renderer starts can run slower (the GPU is cold); the next ones hold 25 fps.

## Run it with the agent
```powershell
$env:AVATAR_RENDERER_URL = "http://avatar:8010"
docker compose --profile voice --profile avatar up -d --build agent avatar
```
In the admin, switch on "talking face" (`avatar.video`). Reload the kiosk: each customer gets a new room and a new renderer session.

How the pieces fit: the agent's voice goes to `services/agent/photoreal.py`, which buffers a sentence, uploads it to the renderer (`/humanaudio`), and returns
the renderer's own video and audio, so sound and mouth come from one place. Measured on an RTX 4070: 25 fps steady, about 28 fps of raw inference,
first mouth movement about 1.5 to 2 s after the reply is decided. If the renderer is missing or stops, the agent logs it and the kiosk keeps the drawn face.

`tools/measure.py` (run inside the container) measures the renderer alone; `services/agent/tools/e2e_room.py --say "..."` measures the whole road
and prints the loudest sound level and how many frames changed around the mouth.

`LiveTalking/`, `models/`, `input/` and `data/` are git-ignored: the face photo and the big files never reach the repository.

- LiveTalking draws a small grey "LiveTalking" label in the top-left corner of every frame. Its README asks that videos published on social platforms keep the watermark. This kiosk is not that, but it is their request, so it is left as shipped; removing it is your decision (one line in `avatars/base_avatar.py`).

## Licences to check before this goes in front of customers
- LiveTalking: Apache-2.0. MuseTalk code: MIT; its weights are stated as usable commercially.
- The helper models (the image encoder `sd-vae-ft-mse`, `whisper-tiny`, the face-parsing and face-detection nets) each have their own licence.
- The face itself: a photo of a real person needs that person's consent; an AI-generated face needs the generator's terms to allow it.
