"""Speak every line of lines.json with Sarvam and write WORK_DIR/voices/<id>.wav plus WORK_DIR/voices.json (durations).

    python voices.py WORK_DIR [--aiva ritu] [--cust shubh]

Reads SARVAM_API_KEY (or SARVAM_KEY) from the repo's .env; the key is never printed. Lines already spoken are reused, so delete a wav to redo it.
"""
import argparse, base64, json, re, sys, urllib.request, wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
SR = 24000


def api_key():
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*(SARVAM_API_KEY|SARVAM_KEY)\s*=\s*(.*?)\s*$", line)
        if m and m.group(2).strip("\"'"):
            return m.group(2).strip("\"'")
    sys.exit("no SARVAM_API_KEY or SARVAM_KEY in .env")


def speak(key, text, speaker, pace, lang="en-IN"):
    body = {"text": text, "target_language_code": lang, "model": "bulbul:v3", "speaker": speaker, "pace": pace,
            "speech_sample_rate": SR, "output_audio_codec": "wav"}
    req = urllib.request.Request("https://api.sarvam.ai/text-to-speech", data=json.dumps(body).encode(),
                                 headers={"api-subscription-key": key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return base64.b64decode(json.loads(r.read())["audios"][0])


def dur(path):
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", type=Path)
    ap.add_argument("--aiva", default="ritu")
    ap.add_argument("--cust", default="shubh")
    a = ap.parse_args()
    out = a.work.resolve() / "voices"
    out.mkdir(parents=True, exist_ok=True)
    lines = json.loads((HERE / "lines.json").read_text(encoding="utf-8"))["lines"]
    key = api_key()
    info = {}
    for lid, l in lines.items():
        f = out / f"{lid}.wav"
        if not f.exists():
            who, pace = (a.aiva, 1.05) if l["role"] == "aiva" else (a.cust, 1.05)
            f.write_bytes(speak(key, l["text"], l.get("speaker", who), pace, l.get("lang", "en-IN")))
        info[lid] = round(dur(f), 3)
        print(lid, info[lid], flush=True)
    # per-recording-step view for record.py pass 2
    steps = {}
    for lid, d in info.items():
        base, _, who = lid.rpartition("_")
        if who in ("c", "a") and base:
            steps.setdefault(base, {})["customer_dur" if who == "c" else "aiva_dur"] = d
    for s in steps.values():
        s.setdefault("customer_dur", 1.0)
        s["tail"] = 0.7
    (a.work.resolve() / "voices.json").write_text(json.dumps({**steps, "_lines": info}, indent=2), encoding="utf-8")
    print("total speech", round(sum(info.values()), 1), "s")


if __name__ == "__main__":
    main()
