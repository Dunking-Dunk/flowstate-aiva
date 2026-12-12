"""Between-speaker and within-speaker voice scores for the WAVs made by make_voices.py: python tools/voice_matrix.py <folder>"""
import glob, itertools, os, sys, wave
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from speaker import cosine  # noqa: E402
from voiceprint import RATE, Ears  # noqa: E402

def load(p):
    with wave.open(p) as w:
        assert w.getframerate() == RATE
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768

ears = Ears.load()
emb = {}
for p in sorted(glob.glob(os.path.join(sys.argv[1], "*.wav"))):
    e = ears.embed(load(p))
    if e: emb.setdefault(os.path.basename(p).split("_")[0], []).append(e)
names = sorted(emb)
for a, b in itertools.combinations_with_replacement(names, 2):
    s = [cosine(x, y) for i, x in enumerate(emb[a]) for j, y in enumerate(emb[b]) if (a != b or i < j)]
    print(f"{a:8} {b:8} mean {np.mean(s):5.2f}  min {min(s):5.2f}  max {max(s):5.2f}")
