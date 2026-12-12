# Third-party notices

What this product bundles or depends on, and what each licence allows. Checked 6 December 2026 from the files in this repository and the
projects' own pages. **Not legal advice.** Read the real terms before a paid deployment; the "Before selling" list at the end is what still has to be done.

## Bundled in the repository

| Component | Where | Licence | Commercial use |
|---|---|---|---|
| shadcn/ui components (copied by its CLI, then adjusted) | `apps/web/src/components/ui/` | MIT, github.com/shadcn-ui/ui | yes, keep the notice |
| TalkingHead (met4citizen) | `apps/web/public/talkinghead/` (its `LICENSE` is kept there) | MIT | yes, keep the notice |
| three.js | copied from `node_modules` into `apps/web/public/vendor/three` by `apps/web/scripts/vendor-three.mjs` | MIT | yes |
| `mpfb.glb` avatar (made with MPFB, via TalkingHead) | `apps/web/public/avatars/` (see `NOTICE.md` there) | CC0 | yes |
| `avaturn.glb` demo face (Avaturn, via TalkingHead); **not in the repository** | only on a computer where someone put the file | non-commercial | **no**: remove the file, or agree terms with Avaturn |
| MediaPipe Face Landmarker model (Google), `face_landmarker.task` | `apps/web/public/vision/`; its WebAssembly is copied from `@mediapipe/tasks-vision` into `apps/web/public/vendor/mediapipe` | library Apache-2.0; the model file's own licence has not been checked | check the model card before selling |
| OpenCV Zoo SFace face recognition model, `face_recognition_sface.onnx` | `apps/web/public/vision/`; run by ONNX Runtime Web (MIT), copied from `onnxruntime-web` into `apps/web/public/vendor/ort` | Apache-2.0 | from github.com/opencv/opencv_zoo, `models/face_recognition_sface`; keep the licence with it |
| Chennai Metro station and fare data | `packs/vertical/chennai-metro/`, built by `scripts/build_chennai_metro.py` | fares and hours: official CMRL documents; station order and interchanges: Wikipedia (CC BY-SA 4.0); names and places: curated by us (see the `_about` note in `dataset.json`) | credit Wikipedia where its data is shown, and confirm CMRL's terms on reuse of fares and timetable before a paid deployment |

## Downloaded when the agent image is built (not in the repository)

| Component | Where | Licence | Commercial use |
|---|---|---|---|
| Speaker model `wespeaker_en_voxceleb_resnet34_LM.onnx` (WeSpeaker, via sherpa-onnx), 25 MB | `services/agent/models/`, fetched by `services/agent/Dockerfile` | WeSpeaker says its models follow the licence of their training data; VoxCeleb is CC BY 4.0. Not confirmed from the model's own page | yes with credit, if CC BY 4.0 holds: confirm before selling |
| Two more speaker models averaged with it: `wespeaker_en_voxceleb_CAM++_LM.onnx` (WeSpeaker) and `3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx` (3D-Speaker, Alibaba; code Apache-2.0), 30 MB each | `services/agent/models/`, fetched by `services/agent/Dockerfile` | Both are trained on VoxCeleb (CC BY 4.0); the licence of the trained weights themselves was not confirmed from the model pages | yes with credit, if CC BY 4.0 holds: confirm before selling |

It is used only to tell two voices apart during one visit. No recording is kept and a voice signature is deleted when the visit ends.

## Libraries installed from npm and PyPI

Not copied into the repository; installed by `npm ci` and `pip install`. Main ones: Next.js, React, `livekit-client`, `livekit-server-sdk`, Zod,
Tailwind CSS, Radix UI, `next-themes`, Lucide icons (ISC), Sonner (MIT), `clsx`, `tailwind-merge`, `class-variance-authority` (MIT, ISC or Apache-2.0); `livekit-agents` and its plugins for Deepgram, Silero, Google, OpenAI and Sarvam (Apache-2.0); `aiohttp`,
`httpx`, `pillow`, `aiortc` (permissive licences: BSD, MIT or HPND); `sherpa-onnx` (Apache-2.0) and `numpy` (BSD) for voice ID. The exact versions are in `apps/web/package-lock.json` and
`services/agent/requirements.txt`. Run a licence report (for example `npx license-checker --production`) before a release and keep the output.

## Services this product calls (their terms apply to us as customers)

| Service | Used for | What to check before selling |
|---|---|---|
| LiveKit (Cloud or self-hosted) | the voice room | plan limits, minutes price, data location |
| Sarvam | Hindi and Tamil speech in and out | commercial use, price per character and per second, data retention |
| Deepgram | English speech to text (optional) | same |
| OpenRouter and the model providers behind it | the assistant's wording and tool choice | we send `data_collection: deny`; confirm the chosen providers honour it, and whether customer speech may go to a third party at all |
| Google Gemini (direct, optional) | same, without the router | paid tier terms (the free tier may use inputs for training) |

## Before selling

1. Read the commercial terms of every service in the table above and write down the price per conversation.
2. Keep this file, the MIT notice in `apps/web/public/talkinghead/LICENSE`, and a licence report of the installed libraries with every release.
3. Decide the licence of our own code. `LICENSE` is "all rights reserved" for now, which is the safe default.
