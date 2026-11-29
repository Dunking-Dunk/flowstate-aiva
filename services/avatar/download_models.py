"""Downloads the model files MuseTalk 1.5 needs for LiveTalking, into ./models (git-ignored). About 4 GB in total.

    python download_models.py

Resumable: run it again after an interruption and it continues. Files already complete are skipped.
Sources are public Hugging Face repositories and download.pytorch.org; no account or key is needed.
"""
from __future__ import annotations

import os
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "models")

HF = "https://huggingface.co/{repo}/resolve/main/{path}"
FILES = [
    # (url, destination under models/, what it is)
    (HF.format(repo="TMElyralab/MuseTalk", path="musetalkV15/unet.pth"), "musetalkV15/unet.pth", "MuseTalk 1.5 UNet (the lip-sync model)"),
    (HF.format(repo="TMElyralab/MuseTalk", path="musetalkV15/musetalk.json"), "musetalkV15/musetalk.json", "its config"),
    (HF.format(repo="stabilityai/sd-vae-ft-mse", path="config.json"), "sd-vae/config.json", "image encoder config"),
    (HF.format(repo="stabilityai/sd-vae-ft-mse", path="diffusion_pytorch_model.bin"), "sd-vae/diffusion_pytorch_model.bin", "image encoder (VAE)"),
    (HF.format(repo="openai/whisper-tiny", path="config.json"), "whisper/config.json", "speech features config"),
    (HF.format(repo="openai/whisper-tiny", path="preprocessor_config.json"), "whisper/preprocessor_config.json", "speech features preprocessor"),
    (HF.format(repo="openai/whisper-tiny", path="pytorch_model.bin"), "whisper/pytorch_model.bin", "speech features model (whisper tiny)"),
    (HF.format(repo="ManyOtherFunctions/face-parse-bisent", path="79999_iter.pth"), "face-parse-bisent/79999_iter.pth", "face parsing"),
    ("https://download.pytorch.org/models/resnet18-5c106cde.pth", "face-parse-bisent/resnet18-5c106cde.pth", "face parsing backbone"),
]


def head_size(url: str) -> int | None:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "aiva-avatar-setup"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            n = r.headers.get("Content-Length")
            return int(n) if n else None
    except Exception:
        return None


def fetch(url: str, dest: str, label: str) -> None:
    path = os.path.join(MODELS, dest)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    total = head_size(url)
    have = os.path.getsize(path) if os.path.exists(path) else 0
    if total is not None and have == total:
        print(f"ok      {dest}  ({total / 1e6:.0f} MB)  {label}")
        return
    if have and total is not None and have > total:
        have = 0
        os.remove(path)
    headers = {"User-Agent": "aiva-avatar-setup"}
    if have:
        headers["Range"] = f"bytes={have}-"
    req = urllib.request.Request(url, headers=headers)
    print(f"get     {dest}  ({(total or 0) / 1e6:.0f} MB, from {have / 1e6:.0f} MB)  {label}", flush=True)
    started = time.time()
    with urllib.request.urlopen(req, timeout=120) as r, open(path, "ab" if have else "wb") as f:
        done = have
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            if total and (done // (1 << 20)) % 200 == 0:
                print(f"          {done / 1e6:.0f} / {total / 1e6:.0f} MB  {(done - have) / max(1, time.time() - started) / 1e6:.1f} MB/s", flush=True)
    size = os.path.getsize(path)
    if total is not None and size != total:
        raise SystemExit(f"incomplete: {dest} is {size} bytes, expected {total}. Run again to resume.")
    print(f"done    {dest}  ({size / 1e6:.0f} MB)", flush=True)


def main() -> int:
    for url, dest, label in FILES:
        for attempt in range(1, 21):  # a stalled connection resumes where it stopped
            try:
                fetch(url, dest, label)
                break
            except (OSError, TimeoutError) as e:
                print(f"retry {attempt}/20 for {dest}: {e}", flush=True)
                time.sleep(3)
        else:
            raise SystemExit(f"gave up on {dest}")
    print("all model files are in place:", MODELS)
    return 0


if __name__ == "__main__":
    sys.exit(main())
