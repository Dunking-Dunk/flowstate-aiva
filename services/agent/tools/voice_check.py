"""Does voice ID tell your people apart? Record each person saying a few different sentences (16 kHz mono WAV, the kiosk's own microphone is best) and name the
files <person>_<anything>.wav, then run:

    python tools/voice_check.py recordings/*.wav

It prints how alike every pair of recordings is (cosine, 1 = the same voice) and the lowest score between two recordings of the SAME person and the highest between
DIFFERENT people. speaker.MATCH must sit between them; the more room there is, the safer. Needs the speaker model in models/ (see the Dockerfile) and sherpa-onnx.
"""
import os
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from speaker import MATCH, cosine  # noqa: E402
from voiceprint import RATE, Ears  # noqa: E402


def read(path: str) -> np.ndarray:
    with wave.open(path) as w:
        if w.getframerate() != RATE or w.getnchannels() != 1 or w.getsampwidth() != 2:
            sys.exit(f"{path}: needs 16 kHz, mono, 16-bit")
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


def main(paths: list[str]) -> None:
    ears = Ears.load()
    if ears is None:
        sys.exit("no speaker model or no sherpa-onnx: see the Dockerfile")
    prints = {}
    for p in paths:
        e = ears.embed(read(p))
        if e is None:
            print(f"{p}: too short to read, skipped")
        else:
            prints[p] = e
    names = list(prints)
    person = lambda p: os.path.basename(p).split("_")[0]  # noqa: E731
    same, other = [], []
    for i, a in enumerate(names):
        for b in names[i + 1 :]:
            c = cosine(prints[a], prints[b])
            (same if person(a) == person(b) else other).append(c)
            print(f"{c:5.2f}  {'same     ' if person(a) == person(b) else 'different'}  {os.path.basename(a)}  {os.path.basename(b)}")
    if same and other:
        lo, hi = min(same), max(other)
        print(f"\nlowest between the same person: {lo:.2f}    highest between different people: {hi:.2f}    speaker.MATCH is {MATCH}")
        print("OK: MATCH is between them" if hi < MATCH < lo else "NOT OK: move MATCH between those two numbers, or record better samples" if lo > hi else "The same person scores lower than two different people: voice ID cannot be trusted with this microphone")


if __name__ == "__main__":
    main(sys.argv[1:]) if len(sys.argv) > 1 else sys.exit(__doc__)
