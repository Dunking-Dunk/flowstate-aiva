"""Speak every line of script.json with a Sarvam voice and build the master audio track and the timeline. Standard library only.

    python make_voice.py WORK_DIR [--speaker shubh] [--pace 1.0] [--model bulbul:v3]

Reads SARVAM_API_KEY (or SARVAM_KEY) from the repo's .env; the key is never printed. Costs a few hundred characters of Sarvam credit.
Writes WORK_DIR/audio/<id>.wav, WORK_DIR/voice_master.wav (16-bit mono 24 kHz, starts when the kiosk appears) and WORK_DIR/timeline.json.
"""
import argparse
import base64
import json
import re
import sys
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
SR = 24000
PRE_TYPED = 1.4     # seconds the typed sentence sits in the box before it is sent
PRE_VOICE = 0.55    # silence before a line starts
POST_VOICE = 0.65   # silence after it


def api_key() -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*(SARVAM_API_KEY|SARVAM_KEY)\s*=\s*(.*?)\s*$", line)
        if m and m.group(2).strip("\"'"):
            return m.group(2).strip("\"'")
    sys.exit("no SARVAM_API_KEY or SARVAM_KEY in .env")


def speak(key: str, text: str, model: str, speaker: str, pace: float) -> bytes:
    body = {"text": text, "target_language_code": "en-IN", "model": model, "speaker": speaker, "pace": pace,
            "speech_sample_rate": SR, "output_audio_codec": "wav"}
    req = urllib.request.Request("https://api.sarvam.ai/text-to-speech", data=json.dumps(body).encode(),
                                 headers={"api-subscription-key": key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return base64.b64decode(json.loads(r.read())["audios"][0])


def read(path: Path) -> bytes:
    with wave.open(str(path), "rb") as w:
        assert w.getframerate() == SR and w.getnchannels() == 1 and w.getsampwidth() == 2, (path, w.getparams())
        return w.readframes(w.getnframes())


def silence(sec: float) -> bytes:
    return b"\x00\x00" * int(round(sec * SR))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("work", type=Path)
    ap.add_argument("--speaker", default="shubh")
    ap.add_argument("--pace", type=float, default=1.0)
    ap.add_argument("--model", default="bulbul:v3")
    a = ap.parse_args()
    work = a.work.resolve()
    (work / "audio").mkdir(parents=True, exist_ok=True)
    script = json.loads((HERE / "script.json").read_text(encoding="utf-8"))
    key = api_key()

    lines = [(s["id"], s["text"]) for s in script["scenes"] if s.get("text")] + [(script["outro"]["id"], script["outro"]["text"])]
    for lid, text in lines:
        f = work / "audio" / f"{lid}.wav"
        if not f.exists():
            f.write_bytes(speak(key, text, a.model, a.speaker, a.pace))
            print("spoke", lid, f"{len(read(f)) / 2 / SR:.1f}s", flush=True)

    pcm = bytearray()
    t = 0.0
    timeline = {"intro": script["intro"], "segments": [], "speaker": a.speaker}

    def add(pcm_bytes: bytes, shot, line_id=None):
        nonlocal t
        dur = len(pcm_bytes) / 2 / SR
        timeline["segments"].append({"shot": shot, "line": line_id, "start": round(t, 3), "dur": round(dur, 3)})
        pcm.extend(pcm_bytes)
        t += dur

    for s in script["scenes"]:
        if s.get("pre_shot"):
            add(silence(PRE_TYPED), s["pre_shot"])
        if s.get("text"):
            add(silence(PRE_VOICE) + read(work / "audio" / f"{s['id']}.wav") + silence(POST_VOICE), s["shot"], s["id"])
        else:
            add(silence(s["silent_seconds"]), s["shot"])
    o = script["outro"]
    outro_start = t
    add(silence(0.5) + read(work / "audio" / f"{o['id']}.wav") + silence(o["hold_seconds"]), "outro", o["id"])
    timeline["kiosk_seconds"] = round(outro_start, 3)
    timeline["total_seconds"] = round(t, 3)

    with wave.open(str(work / "voice_master.wav"), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes(bytes(pcm))
    (work / "timeline.json").write_text(json.dumps(timeline, indent=2), encoding="utf-8")
    print(f"master {t:.1f}s (kiosk part {outro_start:.1f}s) speaker={a.speaker}")


if __name__ == "__main__":
    main()
