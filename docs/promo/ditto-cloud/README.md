# Render a Ditto presenter video on a free cloud GPU

Photo + audio in, MP4 out (your audio muxed in), without your own GPU. Written 12 December 2026 from the providers' own pages where they
could be read; what could not be confirmed is marked **unconfirmed**. Free tiers change often: check the page before you rely on a number.

Files here:

| File | What it is |
| --- | --- |
| `ditto_cloud.ipynb` | The notebook to import (Kaggle, Colab or Lightning). Five cells: script, setup, inputs, render, download. |
| `ditto_cloud.py` | The same script as a command line: `setup`, then `render PHOTO AUDIO OUT.mp4`. The notebook embeds it. |

**Tested on a real Kaggle GPU on 12 December 2026** (Tesla T4, 15 GB, Python 3.13, PyTorch 2.11 + CUDA 13, onnxruntime-gpu): one webcam photo
plus a 14.7 s voice clip (five Sarvam "ritu" lines joined) became a 1920x1080 H.264 MP4 with AAC audio, 14.68 s long, 1.2 MB.

| Step | Measured on the T4 |
| --- | --- |
| `setup` (clone, pip, 2.31 GB weights) | about 2 minutes (the download ran at about 470 MB/s) |
| Render, 14.7 s of speech, 50 steps | **78 s** (about 5x real time), 1.5 min with start-up and joining |
| Sanity check | one frame at 6 s shows the photo; `ffprobe` shows h264 1920x1080 + aac. **Lip sync was not judged by eye**: watch the file before you use it. |

Found by the test, now fixed in the script: the audio model (HuBERT, run through onnxruntime) asks CUDA for a 17.6 GB workspace on this
T4 and fails, whatever the clip length ("Failed to allocate memory for requested buffer of size 17601396736"). Setting a smaller cuDNN
workspace did not help, so the script runs **only that audio model on the CPU** (the rest stays on the GPU); that costs little because it runs on short
chunks. Set `DITTO_HUBERT_GPU=1` to put it back on the GPU on a bigger card. Not tested: Colab, Lightning, a clip longer than 15 s.

## Recommendation: Kaggle Notebooks

Why: a real GPU with 16 GB, about 30 GPU hours a week, 12-hour sessions, internet access to Hugging Face, no card ever, and no rule in its
terms that names face animation. One 74 s presenter video is a small part of one week's quota.

Why not Colab first: its FAQ lists "creating deepfakes" as disallowed on all runtimes and says free-tier users doing content generation get
terminated. A disclosed AI presenter is probably not what that line is aimed at, but it is not defined, and a terminated session loses the
run. Use Colab only as a second choice.

### Steps (you do the first five; they involve your account, phone and photo)

1. Make a Kaggle account at kaggle.com (Google sign-in is fine).
2. Account settings > **Phone verification**: confirm by SMS. Third-party guides say this unlocks the GPU and the Internet switch; Kaggle's own
   pages I could read do not say so (**unconfirmed**), so expect to need it. Real mobile numbers work; VoIP numbers often fail.
3. Put your **photo** (square, front-facing, room around the head, 768 to 1024 px; see *Photo* below) and **audio** (WAV or MP3, mono or stereo,
   any rate) somewhere you can upload them.
4. Kaggle > **Create > New Notebook** > **File > Import Notebook** > upload `ditto_cloud.ipynb`.
5. Right panel: **Input > Upload > New Dataset**, make it **Private**, upload the photo and the audio. In **Notebook options / Settings**: Accelerator =
   **GPU T4 x2** (Ditto uses one of the two; the P100 listed in Kaggle's docs was **not offered** in the accelerator menu on 12 Dec 2026), **Internet = On**.
6. Run the cells top to bottom (or **Save Version > Save & Run All**, which keeps running after you close the tab).
   First run: setup about 2 minutes on a T4 (measured; 2.3 GB of model files), then the render.
  The notebook's last cell has a Colab-only download call that prints "download is not defined" on Kaggle; it is harmless (take the file from the Output panel).
7. Take `presenter.mp4` from the notebook's Output panel (or the file browser). Then **turn the session off** (Run menu > Stop session) so no quota is wasted.

Do a **10 to 15 second test first**: cut your audio short, run once, look at the result, then run the full clip.

### Making it fit the free tier

- **Weekly quota** (about 30 h): the script only spends GPU time while rendering. Stop the session when done.
- **Model files**: only the PyTorch set (2.3 GB) is downloaded, not the 2 GB ONNX and 2 GB TensorRT copies. The download resumes if it breaks.
  On the Kaggle session I tested **`/kaggle/temp` did not exist**, so the files went to `/kaggle/working/ditto` and show up as 2.2 GB in the Output panel (limit 19.5 GB).
  They are kept if you press Save Version; delete the `ditto` folder in the file browser first if you do not want them stored. A new session downloads them again (about 2 minutes).
- **Resume**: audio longer than 45 s is cut into chunks at the quietest moment, each chunk becomes its own file, and rerunning the cell skips finished
  chunks. Change the photo, audio or settings and it starts over by itself. `--stop-after-minutes N` ends politely after the chunk in progress.
- **Short clips**: render one scene at a time (about 10 to 40 s) and join the scenes in your video editor; this also lets you fix one line without redoing all.
- **Speed**: measured on a Kaggle T4: **78 s for 14.7 s of speech** (about 5x real time, 50 steps). A 74 s promo is then roughly 6 to 7 minutes of GPU
  time, a small part of the 30 h weekly quota. (Only one 15 s clip was timed; a longer clip is an extrapolation.)
- `--steps 25` makes it faster (default 50 per the upstream code; its config file may differ); fewer steps can look a little less smooth.

### Why the PyTorch route, not TensorRT

The TensorRT engines Ditto ships are built for **Ampere or newer** GPUs. Kaggle's free GPU (a T4, Turing; its docs also mention a Pascal P100) and Colab's T4 are older,
so they would not load, and building new engines means installing TensorRT 8.6.1 from pip, which fails on several setups (upstream issues #2 and #58).
The PyTorch weights in the same Hugging Face repo run on any CUDA GPU. The cloud run is slower than your local Docker image but needs no TensorRT.

## What each free option gives (ranked)

| # | Option | GPU, limits | Card / phone | Disk and internet | Fit for Ditto |
| --- | --- | --- | --- | --- | --- |
| 1 | **Kaggle Notebooks** | 2x T4 (16 GB each) or 1x P100 (16 GB), 4 CPU cores, 29 GB RAM. "30 hours or sometimes higher" a week, resets weekly. 12 h per session. One third-party source says the P100 was retired in September 2026; Kaggle's docs I read still list both (**unconfirmed**). | No card. Phone SMS verification reported by guides, not by Kaggle's pages (**unconfirmed**). | 20 GB auto-saved `/kaggle/working`; scratch disk size **unconfirmed**. Internet switch in Settings (on by default in a new notebook per the docs). | Yes. Needs `pip` + `git` + Hugging Face: all work with Internet on. |
| 2 | **Lightning AI Studios** (Free plan) | Pricing page: 40 monthly free credits (a third-party page says 15 credits = 80 interruptible GPU hours; the dollar value of a credit is **not stated**, so the real hours are **unconfirmed**). T4 / L4 / L40S sessions "unlimited", A100/H100/H200 4 h, 1 GPU per Studio. One free Studio restarts every 4 h. | No card. FAQ says a phone number is asked "to prevent abuse"; whether sign-up needs it is **unconfirmed**. | 50 GB persistent storage (so the model files can stay), full internet. | Yes, and the persistent disk is nicer than Kaggle's. Rank 2 only because the GPU hours are unclear. |
| 3 | **Google Colab free** | T4 16 GB "depending on availability"; max 12 h; idle time-out; usage limits "not published" and fluctuate. | No payment mentioned in the FAQ; a Google account. | Disk size not published; downloads with `wget`/`git` work; Google Drive can be mounted. | Technically yes (upstream even links a Colab). **FAQ disallows "creating deepfakes"** and the free tier may be terminated "without warning"; GPU not guaranteed. |
| 4 | **Amazon SageMaker Studio Lab** | AWS docs (Chinese-language page): a GPU session up to 4 h, 4 h per 24 h. GPU model **unconfirmed**. | No card; access must be requested and approved. Current approval times and whether it is open: **unconfirmed**. | Persistent project storage (size **unconfirmed**). | Probably, but a 4 h/day window and an approval queue; not tried. |
| 5 | **Hugging Face Spaces, ZeroGPU** | Half an RTX Pro 6000 Blackwell (48 GB). Free account: **5 minutes of GPU a day**; a call is 60 s unless you raise it. Free accounts older than 30 days with a verified email can host 2 ZeroGPU Spaces. Gradio apps only. | No card. Email verified, account over 30 days old. | Space can download from Hugging Face. | Poor: you would write a Gradio app, 5 GPU-minutes a day fits one very short clip, and a brand-new Blackwell GPU may not suit this old dependency set. Not covered by this notebook. |

Not "free only", so left out of the ranking: **Modal** gives $30 of compute a month on its Starter plan and charges a T4 about $0.54 an hour (0.000150 per second), which would be
roughly 50 GPU hours; its pages I could read do not say whether a card is needed to start (**unconfirmed**), so check its sign-up before counting it as free.
Hugging Face's ordinary GPU Spaces (T4 from $0.40 an hour) and the big clouds' trials need a card. The notebook should also run on Modal or any
Linux box with an NVIDIA GPU, since it only needs Python, git and ffmpeg.

## Terms and licences (read before you publish anything)

- **Ditto's code is Apache-2.0** (the repo says so; I did not read the LICENSE file itself).
- **The model download includes InsightFace models** (face detection and landmarks: `det_10g.onnx`, `2d106det.onnx` in the PyTorch set, and their TensorRT counterparts). InsightFace's published models are **non-commercial research only**
  unless licensed. This applies on your own GPU too. Check whether a promotional video for the AIVA product counts as commercial use for you; if it does, get a licence from InsightFace or ask whoever reviews your licences.
- **Kaggle Terms, section 3**: services are for "your own internal, personal, non-commercial use, and not on behalf of or for the benefit of any third party". A video promoting a product may not fit that. Its Acceptable Use Policy
  forbids violating others' rights (privacy) and "harmful or offensive content"; deepfakes are not named. Whether a disclosed AI presenter is allowed is not answered by the text (**unconfirmed**; this is my reading, not legal advice).
- **Colab FAQ**: "creating deepfakes" disallowed (no definition). Google's Generative AI Prohibited Use Policy bans impersonating someone "without explicit disclosure, in order to deceive" and using biometrics without legally required consent;
  it makes exceptions for artistic purposes. A clearly disclosed AI presenter is not obviously covered, but nothing I read settles it.
- **Lightning AI**: its terms page I could read is an enterprise-style agreement ("internal business purposes"; no content that "impersonates any person"; no infringement of publicity rights). Its Acceptable Use Policy was not found (**unconfirmed**).
- **Photo**: a photo of a real person needs that person's written consent for this use. Or use an **AI-generated face** and check that the generator's terms allow animating it and commercial or promotional use.
  The photo used for the first video is not on this machine; supply one. Say on screen that the presenter is AI, as the first video does.
- **Voice**: your Sarvam output is subject to Sarvam's terms (check them for use in a promo video).
- **Music** for the video: keep the CC BY 4.0 credit noted in `../README.md`.
- **Do not make an account with a second email** to get more free hours; Colab forbids multiple accounts to get round limits and the others have similar rules.

## If something fails

- `No NVIDIA GPU here`: the accelerator is off. Settings > Accelerator, then restart the session.
- Download errors in `setup`: Internet is off, or Kaggle phone verification is not done.
- `Ditto could not be imported`: copy the printed error back to whoever maintains this folder. The script does not pin Python or PyTorch to what the cloud image has, so a version clash is the likely cause.
- `onnxruntime has no CUDA provider` warning: the 1.4 GB audio model then runs on the CPU. It works but slowly; reinstall `onnxruntime-gpu` as the message says and restart.
- `Failed to allocate memory for requested buffer of size 17601396736` in `hubert_stream.py`: the audio model's CUDA workspace; the current script avoids it by running that model on the CPU (see above). If you still see it, make sure the first cell (`%%writefile ditto_cloud.py`) was run again after updating the script.
- Out of GPU memory elsewhere: a smaller photo (768 px). The diffusion and render stages fit easily on the T4 with the 1920x1080 test photo.
- The run seems to hang after an error: the script now exits at once on any error (Ditto's worker threads otherwise keep the process, and the GPU, alive); if a cell still hangs, press Cancel Run and stop the session.
- A `FaceLandmarker.__del__ ... SHUTTING_DOWN` traceback after "Done:" is harmless exit-time noise from MediaPipe.
- Session died: open the notebook, run cells 2, 3 and 4 again; finished chunks are kept as long as the session's disk survived (Kaggle keeps `/kaggle/temp` only within a session).

## Photo and audio tips

- Photo: front-facing, neutral mouth, even light, the whole head with space around it, no hand or microphone near the mouth. Square 768 to 1024 px recommended; **the output follows the photo's size**: a 1920x1080 webcam photo gave a 1920x1080 video with the person small in a wide room, so crop to a square around the head and shoulders first for a presenter tile.
- Audio: a WAV at any rate is fine, converted to 16 kHz mono for Ditto and the **original** is what ends up in the MP4.
  Every chunk starts the head at rest, so chunk joins are cut in silences to hide the reset.
- One face and one voice per clip: render each scene separately and join them in your editor.
