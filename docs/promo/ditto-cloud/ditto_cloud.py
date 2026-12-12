#!/usr/bin/env python3
"""Render a talking-head video with Ditto (https://github.com/antgroup/ditto-talkinghead) on a free cloud GPU.

One photo + one audio file in, one MP4 (original audio muxed in) out. Made for Kaggle / Colab / Lightning notebooks:

    python ditto_cloud.py setup                       # once per session: install, clone, download ~2.3 GB of model files
    python ditto_cloud.py render PHOTO AUDIO OUT.mp4  # resumable; run it again after a disconnect

Why the PyTorch route and not TensorRT: the free GPUs (T4 = Turing, P100 = Pascal) are older than the Ampere the shipped
TensorRT engines need, and building engines for them is the fragile part of Ditto's install. The PyTorch weights run anywhere.

Long audio is cut into chunks at the quietest moment near each boundary, every chunk is rendered to its own file, and a rerun
skips chunks that are already done. Cuts sit on whole video frames (1/25 s), so the parts join with no drift.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import wave
from pathlib import Path

DITTO_REPO = "https://github.com/antgroup/ditto-talkinghead"
DITTO_COMMIT = "c3e47eee2e626500017a0556b470d6d4182f85e8"  # the commit the repo's own Docker image uses
HF_REPO = "digital-avatar/ditto-talkinghead"
HF_PATTERNS = ["ditto_cfg/*", "ditto_pytorch/**"]  # ~2.3 GB; skips the 2 GB ONNX and 2 GB TensorRT copies
CFG = "ditto_cfg/v0.4_hubert_cfg_pytorch.pkl"
DATA = "ditto_pytorch"
FPS = 25
SR = 16000
SAMPLES_PER_FRAME = SR // FPS  # 640: chunk lengths are multiples of this, so chunks hold a whole number of frames

PIP_BASE = ["librosa", "tqdm", "filetype", "imageio", "imageio-ffmpeg", "opencv-python-headless", "scikit-image", "cython",
            "colored", "scipy", "soundfile", "einops", "onnxruntime-gpu", "mediapipe", "huggingface_hub"]
# import name -> pip name, for anything the import smoke test finds missing
PIP_NAMES = {"cv2": "opencv-python-headless", "skimage": "scikit-image", "onnxruntime": "onnxruntime-gpu", "cuda": "cuda-python",
             "PIL": "pillow", "yaml": "pyyaml", "sklearn": "scikit-learn"}


def default_work() -> Path:
    if Path("/kaggle/temp").exists():
        return Path("/kaggle/temp/ditto")  # scratch disk: not saved with the notebook's output, unlike /kaggle/working
    if Path("/kaggle/working").exists():
        return Path("/kaggle/working/ditto")
    if Path("/content").exists():
        return Path("/content/ditto")  # Colab: wiped when the session ends
    return Path.home() / "ditto"  # Lightning AI studios and others: persistent


def sh(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    print("$", " ".join(map(str, cmd)), flush=True)
    return subprocess.run(cmd, check=True, **kw)


def pip(*pkgs: str) -> None:
    sh([sys.executable, "-m", "pip", "install", "-q", *pkgs])


# --------------------------------------------------------------------------------------------------------------------- setup
def setup(work: Path) -> None:
    work.mkdir(parents=True, exist_ok=True)
    gpu = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,compute_cap", "--format=csv,noheader"],
                         capture_output=True, text=True)
    if gpu.returncode != 0 or not gpu.stdout.strip():
        sys.exit("No NVIDIA GPU here. Turn on a GPU in the notebook settings (Kaggle: Accelerator; Colab: Runtime > Change runtime type).")
    print("GPU:", gpu.stdout.strip())
    if not shutil.which("ffmpeg"):
        sh(["apt-get", "install", "-y", "-q", "ffmpeg"])

    repo = work / "ditto-talkinghead"
    if not (repo / "inference.py").exists():
        sh(["git", "clone", DITTO_REPO, str(repo)])
    sh(["git", "-C", str(repo), "checkout", "-q", DITTO_COMMIT])

    pip(*PIP_BASE)
    ckpt = work / "checkpoints"
    if not (ckpt / CFG).exists() or not (ckpt / DATA / "models" / "warp_network.pth").exists():
        from huggingface_hub import snapshot_download  # resumes a half-finished download by itself

        print("Downloading model files (~2.3 GB)...", flush=True)
        snapshot_download(HF_REPO, local_dir=str(ckpt), allow_patterns=HF_PATTERNS)
    else:
        print("Model files already there:", ckpt)

    # Ditto's one Cython piece (the Dockerfile does the same) and a smoke test. Missing modules are installed one at a time,
    # because which extras the PyTorch route pulls in is not documented upstream.
    smoke = "import sys; sys.path.insert(0, '.'); import torch, onnxruntime; from core.utils.blend import blend_images_cy; import stream_pipeline_offline"
    for _ in range(12):
        r = subprocess.run([sys.executable, "-c", smoke], cwd=repo, capture_output=True, text=True)
        if r.returncode == 0:
            break
        m = re.search(r"No module named '([\w.]+)'", r.stderr)
        if not m:
            print(r.stderr[-3000:])
            sys.exit("Ditto could not be imported (see above). Paste that error to whoever maintains this script.")
        mod = m.group(1).split(".")[0]
        print(f"missing module {mod}: installing", flush=True)
        pip(PIP_NAMES.get(mod, mod))
    else:
        sys.exit("Still missing modules after 12 tries; see the last error above.")

    check = subprocess.run([sys.executable, "-c",
                            "import torch, onnxruntime as o; print('torch', torch.__version__, 'cuda', torch.cuda.is_available(), torch.cuda.get_device_name(0));"
                            "print('onnxruntime providers', o.get_available_providers())"], capture_output=True, text=True)
    print(check.stdout, check.stderr[-500:])
    if "CUDAExecutionProvider" not in check.stdout:
        print("WARNING: onnxruntime has no CUDA provider, so the audio model (1.4 GB) runs on the CPU. It still works, slowly.\n"
              "         Fix: pip uninstall -y onnxruntime onnxruntime-gpu; pip install onnxruntime-gpu, then restart the session.")
    print("\nSetup done.")


# ------------------------------------------------------------------------------------------------------------------- chunking
def plan_chunks(samples: "list[float] | object", max_seconds: float, window: float = 8.0) -> list[tuple[int, int]]:
    """Split 16 kHz mono samples into (start, end) pieces of at most max_seconds, each cut at the quietest moment in the last
    `window` seconds of the piece, and always on a multiple of SAMPLES_PER_FRAME. A piece shorter than max_seconds is not cut."""
    import numpy as np

    n = len(samples)
    if max_seconds <= 0 or n <= max_seconds * SR:
        return [(0, n)]
    x = np.abs(np.asarray(samples, dtype=np.float32))
    hop = SAMPLES_PER_FRAME  # one rms value per video frame
    frames = len(x) // hop
    rms = np.sqrt((x[: frames * hop].reshape(frames, hop) ** 2).mean(axis=1))
    out, start = [], 0
    while n - start > max_seconds * SR:
        hi = (start + int(max_seconds * SR)) // hop  # latest allowed cut, in frames
        lo = max(start // hop + int(2 * FPS), hi - int(window * FPS))  # never make a piece under 2 s
        cut = lo + int(np.argmin(rms[lo:hi])) if hi > lo else hi
        out.append((start, cut * hop))
        start = cut * hop
    out.append((start, n))
    return out


def read_wav(path: Path):
    import numpy as np

    with wave.open(str(path), "rb") as w:
        assert w.getframerate() == SR and w.getnchannels() == 1 and w.getsampwidth() == 2
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)


def write_wav(path: Path, pcm) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def md5(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


# -------------------------------------------------------------------------------------------------------------------- render
def render(work: Path, photo: Path, audio: Path, out: Path, chunk_s: float, steps: int | None, stop_after_min: float) -> None:
    began = time.monotonic()
    work, photo, audio, out = (p.resolve() for p in (work, photo, audio, out))
    repo, ckpt = work / "ditto-talkinghead", work / "checkpoints"
    if not (repo / "inference.py").exists() or not (ckpt / CFG).exists():
        sys.exit("Run `python ditto_cloud.py setup` first.")
    for p in (photo, audio):
        if not p.exists():
            sys.exit(f"Not found: {p}")
    out.parent.mkdir(parents=True, exist_ok=True)
    parts = work / "parts" / out.stem
    key = json.dumps({"photo": md5(photo), "audio": md5(audio), "chunk": chunk_s, "steps": steps, "commit": DITTO_COMMIT})
    if (parts / "key.json").exists() and (parts / "key.json").read_text() != key:
        print("Inputs or settings changed since the last run: starting this clip over.")
        shutil.rmtree(parts)
    parts.mkdir(parents=True, exist_ok=True)
    (parts / "key.json").write_text(key)

    mono = parts / "audio16k.wav"
    if not mono.exists():
        sh(["ffmpeg", "-loglevel", "error", "-y", "-i", str(audio), "-ac", "1", "-ar", str(SR), "-c:a", "pcm_s16le", str(mono)])
    pcm = read_wav(mono)
    plan = plan_chunks(pcm, chunk_s)
    print(f"{len(pcm) / SR:.1f} s of audio -> {len(plan)} chunk(s): " + ", ".join(f"{(b - a) / SR:.1f}s" for a, b in plan))

    todo = [i for i in range(len(plan)) if not (parts / f"part_{i:03d}.mp4").exists()]
    if todo:
        # Same call chain as the upstream inference.py: StreamSDK(cfg, data_root) once, then run() per piece.
        sys.path.insert(0, str(repo))
        os.chdir(repo)
        import torch  # noqa: F401  (before onnxruntime: it loads the CUDA libraries onnxruntime then finds)
        import onnxruntime

        # Measured on a Kaggle T4 (15 GB): the audio model (HuBERT) makes onnxruntime ask cuDNN for a 17.6 GB conv
        # workspace ("Failed to allocate memory for requested buffer of size 17601396736"), whatever the clip length,
        # and a smaller-workspace setting did not help. HuBERT is small and runs on 6480-sample chunks, so it runs on
        # the CPU here; every other model stays on the GPU.
        _session = onnxruntime.InferenceSession

        def _hubert_on_cpu(path, sess_options=None, providers=None, provider_options=None, **kw):
            if "hubert" in str(path).lower() and not os.environ.get("DITTO_HUBERT_GPU"):
                providers, provider_options = ["CPUExecutionProvider"], None
                print("audio model on CPU:", path, flush=True)
            return _session(path, sess_options, providers, provider_options, **kw)

        onnxruntime.InferenceSession = _hubert_on_cpu
        if hasattr(onnxruntime, "preload_dlls"):
            try:
                onnxruntime.preload_dlls()
            except Exception as e:  # noqa: BLE001
                print("onnxruntime.preload_dlls failed:", e)
        import inference  # the repo's own inference.py
        from stream_pipeline_offline import StreamSDK

        sdk = StreamSDK(str(ckpt / CFG), str(ckpt / DATA))
        extra = {"setup_kwargs": {"sampling_timesteps": steps}} if steps else {}
        for i in todo:
            if stop_after_min and (time.monotonic() - began) / 60 > stop_after_min:
                print(f"Stopping after {stop_after_min:.0f} min as asked. Run the same command again to carry on.")
                return
            a, b = plan[i]
            wav = parts / f"chunk_{i:03d}.wav"
            write_wav(wav, pcm[a:b])
            tmp = parts / f"part_{i:03d}.partial.mp4"
            t0 = time.monotonic()
            try:
                inference.run(sdk, str(wav), str(photo), str(tmp), dict(extra))
            except BaseException:  # noqa: BLE001 - Ditto's worker threads would keep the process (and the GPU) alive after an error
                import traceback

                traceback.print_exc()
                sys.stdout.flush(), sys.stderr.flush()
                os._exit(1)
            if not tmp.exists() or tmp.stat().st_size < 1000:
                sys.exit(f"Chunk {i} produced no video; see the messages above.")
            tmp.rename(parts / f"part_{i:03d}.mp4")
            for junk in (wav, Path(str(tmp) + ".tmp.mp4")):
                junk.unlink(missing_ok=True)
            print(f"chunk {i + 1}/{len(plan)}: {(b - a) / SR:.1f} s of speech in {time.monotonic() - t0:.0f} s", flush=True)

    # Join the picture of every part, then lay the ORIGINAL audio (not the 16 kHz copy) over it.
    listing = parts / "list.txt"
    listing.write_text("".join(f"file '{(parts / f'part_{i:03d}.mp4').as_posix()}'\n" for i in range(len(plan))))
    video = parts / "video_only.mp4"
    sh(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing), "-an", "-c:v", "copy", str(video)])
    sh(["ffmpeg", "-loglevel", "error", "-y", "-i", str(video), "-i", str(audio), "-map", "0:v", "-map", "1:a", "-c:v", "copy",
        "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(out)])
    print(f"\nDone: {out} ({out.stat().st_size / 1e6:.1f} MB) in {(time.monotonic() - began) / 60:.1f} min")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--work", type=Path, default=default_work(), help="where Ditto, the model files and the parts live")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("setup", help="install Ditto and download the model files (resumable)")
    r = sub.add_parser("render", help="photo + audio -> mp4")
    r.add_argument("photo", type=Path)
    r.add_argument("audio", type=Path, help="wav, mp3, m4a ... anything ffmpeg reads")
    r.add_argument("out", type=Path)
    r.add_argument("--chunk-seconds", type=float, default=45, help="longest piece rendered at once; 0 = no cutting (default 45)")
    r.add_argument("--steps", type=int, default=None, help="diffusion steps (upstream default 50 unless its config says otherwise); fewer = faster")
    r.add_argument("--stop-after-minutes", type=float, default=0, help="finish the current chunk, then stop; run again to resume")
    a = ap.parse_args()
    if a.cmd == "setup":
        setup(a.work)
    else:
        render(a.work, a.photo, a.audio, a.out, a.chunk_seconds, a.steps, a.stop_after_minutes)


if __name__ == "__main__":
    main()
