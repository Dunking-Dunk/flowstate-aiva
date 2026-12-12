"""The calibration log: one line per judged sentence, personal words never written, labels tied to a sentence. Run with `python test_calibration.py`."""
import glob
import json
import os
import tempfile

import calibration
from speaker import Verdict


def lines(folder):
    out = []
    for path in glob.glob(os.path.join(folder, "*.jsonl")):
        out += [json.loads(line) for line in open(path, encoding="utf-8")]
    return out


def test_a_sentence_and_its_label_are_logged_without_personal_words():
    folder = tempfile.mkdtemp()
    r = calibration.Recorder("s1", folder)
    n = r.sentence(Verdict("acted", "orderer", "p1", "lips and voice agree", 0.61), {"mine": 0.61, "people": []}, "show me the TVs", 1.8)
    m = r.sentence(Verdict("ignored", why="quiet"), {"mine": 0.1}, "my number is 98765 43210", 1.2)
    r.label(n, False)
    r.label("x", True)  # not a number: nothing is written
    r.label(m, "yes")  # not a bool: nothing is written
    r.label(m, customer=False)  # who it really was
    got = lines(folder)
    assert [g["type"] for g in got] == ["sentence", "sentence", "label", "label"]
    assert got[3]["customer"] is False and got[3]["n"] == 2
    assert got[0]["n"] == 1 and got[0]["words"] == "show me the TVs" and got[0]["mine"] == 0.61 and got[0]["action"] == "acted"
    assert got[1]["words"] == "" and got[1]["n"] == 2  # a phone number is never written
    assert got[2] == {**got[2], "n": 1, "ok": False, "session": "s1"}


def test_with_no_folder_nothing_happens():
    r = calibration.Recorder("s1", None)
    assert not r.on and r.sentence(Verdict("acted"), {}, "hello", 1.0) == 1  # still numbered, so the kiosk's buttons need no special case
    r.label(1, True)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
