"""A record of every spoken sentence the camera-and-voice judge decided on, and the numbers it decided with, so the thresholds can be set from real sessions
instead of guesses. One JSON line per sentence, and one more per label a person gives it ("that was right" / "that was wrong", from the kiosk's judge view).

Nothing leaves the machine: the file is a plain log in a folder the operator chooses (AIVA_CALIBRATION_DIR, a mounted folder in docker-compose). The sentence's
words are kept only when they hold no number, e-mail or other personal data, and are cut short. Voices are not stored, only scores. Switch it off with
AIVA_CALIBRATION=off. Never in the way of a conversation: any failure to write is swallowed."""
import json
import logging
import os
import time

import chat

log = logging.getLogger("aiva.calibration")


def folder() -> str | None:
    if os.environ.get("AIVA_CALIBRATION", "on").strip().lower() in ("0", "off", "false", "no"):
        return None
    path = os.environ.get("AIVA_CALIBRATION_DIR", "").strip() or "/app/calibration"
    return path if os.path.isdir(path) and os.access(path, os.W_OK) else None


class Recorder:
    def __init__(self, session: str, root: str | None = None) -> None:
        self.session = session
        self.root = root if root is not None else folder()
        self.count = 0

    @property
    def on(self) -> bool:
        return self.root is not None

    def _write(self, line: dict) -> None:
        if not self.on:
            return
        try:
            with open(os.path.join(self.root, time.strftime("%Y-%m-%d") + ".jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps(line, ensure_ascii=False) + "\n")
        except OSError as e:
            log.warning("could not write the calibration log: %s", type(e).__name__)

    def sentence(self, verdict, trace: dict, text: str, seconds: float) -> int:  # noqa: ANN001  (speaker.Verdict)
        """Record one judged sentence; returns its number in this session (the kiosk shows it, and a label refers to it)."""
        self.count += 1
        words = "" if chat.has_personal_data(text) else text.strip()[:120]
        self._write({
            "type": "sentence", "session": self.session, "n": self.count, "ts": round(time.time(), 2),
            "action": verdict.action, "role": verdict.role, "who": verdict.who, "why": verdict.why, "voice": verdict.voice,
            "speech_s": round(seconds, 2), "words": words, **trace,
        })
        return self.count

    def label(self, n: object, ok: object = None, customer: object = None) -> None:
        """`customer`: who it really was, said by the person testing (True = the customer at the counter, False = someone else). Clearer than `ok`
        ("the judge was right"), which can be read as a verdict on the reply instead of on the speaker, and is kept for the labels given that way."""
        if not (isinstance(n, int) and not isinstance(n, bool)):
            return
        if isinstance(customer, bool):
            self._write({"type": "label", "session": self.session, "n": n, "customer": customer, "ts": round(time.time(), 2)})
        elif isinstance(ok, bool):
            self._write({"type": "label", "session": self.session, "n": n, "ok": ok, "ts": round(time.time(), 2)})
