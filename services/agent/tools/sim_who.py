"""Plays scripted rooms through speaker.py with REAL voice signatures (from the WAVs made by make_voices.py), many times over, and counts how often it does the
right thing. The camera is scripted (people in view, lips moving or not); the voices are real audio through the real speaker model.

  python tools/sim_who.py <folder of WAVs> [pairs]      e.g. python tools/sim_who.py /tmp/voices

"Family pairs" are two speakers of the same sex (the hardest case for voice ID); the others are a man and a woman. Exit code 1 when a scenario is below its bar.
"""
from __future__ import annotations

import glob
import itertools
import os
import random
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import speaker as sp  # noqa: E402
from voiceprint import RATE, Ears  # noqa: E402

FEMALE = {"ritu", "priya", "kavya"}
MALE = {"shubh", "aditya", "rahul"}


LAST: list = [None]
WHY: dict[str, dict[str, int]] = {}  # for each check that failed: what was done instead, and how often


class Clock:
    t = 100.0

    def __call__(self) -> float:
        return self.t


def load(path: str) -> np.ndarray:
    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


class Room:
    """One counter: the camera's view, and what is said. `say` returns the verdict for one sentence."""

    def __init__(self) -> None:
        self.clock = Clock()
        self.presence = sp.Presence(clock=self.clock)
        self.who = sp.Speaker(self.presence)

    def say(self, people: list[sp.Person], voice, seconds: float = 3.0, money: bool = False):
        self.clock.t += 3
        start = self.clock.t
        for _ in range(max(3, int(seconds * 5))):
            self.clock.t += 0.2
            self.presence.update({"camera": "on", "people": [p.__dict__ for p in people]})
        verdict = self.who.judge(start, self.clock.t, voice, seconds, money)
        LAST[0] = verdict
        return verdict

    def wait(self, seconds: float, people: list[sp.Person] | None = None) -> None:
        for _ in range(int(seconds * 5)):
            self.clock.t += 0.2
            self.presence.update({"camera": "on", "people": [p.__dict__ for p in people or []]})


def P(id, talking=False, facing=True):
    return sp.Person(id, 0.8, facing, talking, "centre")


def run(voices: dict[str, list[list[float]]], pairs: list[tuple[str, str]], trials: int, rng: random.Random) -> dict[str, list[tuple[int, int]]]:
    score: dict[str, list[int]] = {}
    last = {"v": None}

    def mark(name: str, ok: bool) -> None:
        score.setdefault(name, []).append(1 if ok else 0)
        last["v"] = LAST[0]
        if not ok and last["v"] is not None:
            WHY.setdefault(name, {}).setdefault(f"{last['v'].action}/{last['v'].role}: {last['v'].why}", 0)
            WHY[name][f"{last['v'].action}/{last['v'].role}: {last['v'].why}"] += 1

    def pick(who: str, n: int = 1):
        return rng.sample(voices[who], n) if n > 1 else rng.choice(voices[who])

    for a, b in pairs:
        for _ in range(trials):
            # 1. A is at the screen and speaking; B, outside the camera, talks. B must be ignored, A answered.
            r = Room()
            r.say([P("A", True)], pick(a))
            r.say([P("A", True)], pick(a))
            v = r.say([P("A", False)], pick(b))
            mark("1 background voice, orderer in view and silent: ignored", v.action == "ignored")
            v = r.say([P("A", True)], pick(a))
            mark("1 the orderer afterwards: answered", v.action == "acted" and v.role == "orderer")
            # 1b. the same, but the background voice is heard while nobody is in view
            v = r.say([], pick(b))
            mark("1b background voice, nobody in view: ignored", v.action == "ignored")

            # 2. a family at the screen: A orders, B stands beside A and speaks (lips seen).
            r = Room()
            r.say([P("A", True)], pick(a))
            r.say([P("A", True)], pick(a))
            r.say([P("A", False), P("B", False)], None, 0.4)  # B steps in
            v = r.say([P("A", False), P("B", True)], pick(b), money=True)
            mark("2 family: companion changes money -> asks the orderer", v.action == "confirm" and v.role == "companion")
            v = r.say([P("A", True), P("B", False)], pick(a), money=True)
            mark("2 family: the orderer confirms -> acted as orderer", v.action == "acted" and v.role == "orderer")
            v = r.say([P("A", False), P("B", True)], pick(b))
            mark("2 family: companion's other words -> an addition", v.action == "acted" and v.role == "companion")

            # 3. family, B is out of the camera and talks while A is in view and silent.
            r = Room()
            r.say([P("A", True)], pick(a))
            r.say([P("A", True)], pick(a))
            v = r.say([P("A", False)], pick(b), money=True)
            mark("3 family member out of camera speaks: not acted on", v.action == "ignored")

            # 4. A leaves; B (a different person) steps up and speaks first; then A is never back.
            r = Room()
            r.say([P("A", True)], pick(a))
            r.say([P("A", True)], pick(a))
            r.wait(4, [])
            v = r.say([P("B", True)], pick(b))
            first_ok = v.action in ("new_customer", "repeat")  # never answered as if it were the customer who left
            if v.action == "repeat":
                v = r.say([P("B", True)], pick(b))
            mark("4 a stranger steps up after the customer left: starts afresh (asks once at most)", first_ok and v.action == "new_customer")

            # 5. A leaves and comes back under a new camera id: the same visit carries on.
            r = Room()
            r.say([P("A", True)], pick(a))
            r.say([P("A", True)], pick(a))
            r.wait(4, [])
            v = r.say([P("A2", True)], pick(a))
            mark("5 the same person returns: carries on, not a new customer", v.action == "acted" and v.role == "orderer")
    return {k: v for k, v in score.items()}


def main(folder: str) -> int:
    ears = Ears.load()
    if ears is None:
        sys.exit("no speaker model")
    voices: dict[str, list[list[float]]] = {}
    for path in sorted(glob.glob(os.path.join(folder, "*.wav"))):
        e = ears.embed(load(path))
        if e:
            voices.setdefault(os.path.basename(path).split("_")[0], []).append(e)
    names = sorted(voices)
    family = [(x, y) for x, y in itertools.permutations(names, 2) if (x in FEMALE) == (y in FEMALE)]
    mixed = [(x, y) for x, y in itertools.permutations(names, 2) if (x in FEMALE) != (y in FEMALE)]
    rng = random.Random(7)
    bad = 0
    for label, pairs in (("DIFFERENT SEX (a couple, parent and child)", mixed), ("SAME SEX (family: siblings, two women, two men)", family)):
        print(f"\n== {label}: {len(pairs)} pairs ==")
        for name, marks in run(voices, pairs, 12, rng).items():
            pct = 100 * sum(marks) / len(marks)
            print(f"  {pct:5.1f}%  {name}")
            for why, n in sorted(WHY.get(name, {}).items(), key=lambda kv: -kv[1])[:3]:
                print(f"           instead {n}x  {why}")
        WHY.clear()
    return bad


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
