"""Makes short audio samples of Sarvam voices so a person can LISTEN and pick, and times each one (no libraries needed, reads SARVAM_API_KEY or SARVAM_KEY from .env).

  python scripts/voice_samples.py                 # all candidates -> data/bench/voices/*.wav and a table of the time each took
  python scripts/voice_samples.py --lang hi       # one language
  python scripts/voice_samples.py --text "Your own sentence" --lang en

The sentences are what the guide really says (digits and all). It costs a few thousand characters of Sarvam credit. Then set the winners in .env:
SARVAM_TTS_MODEL, SARVAM_SPEAKER, SARVAM_PACE, SARVAM_TEMPERATURE (see .env.example).
"""
import argparse
import base64
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LINES = {
    "en": ("en-IN", "Take the Blue Line towards the airport for 9 stops to Guindy. The fare is Rs 30."),
    "hi": ("hi-IN", "यहाँ से ब्लू लाइन पर एयरपोर्ट की ओर 9 स्टॉप जाकर गिंडी पर उतरिए। किराया 30 रुपये है।"),
    "ta": ("ta-IN", "இங்கிருந்து ப்ளூ லைனில் விமான நிலையம் நோக்கி 9 நிறுத்தங்கள் சென்று கிண்டியில் இறங்குங்கள். கட்டணம் 30 ரூபாய்."),
}
# (label, model, speaker, extra settings). v4-flash has only men's voices in Tamil, so Tamil stays on v3.
CANDIDATES = {
    "en": [
        ("v3-ritu (today)", "bulbul:v3", "ritu", {}),
        ("v3-ritu-t0.4", "bulbul:v3", "ritu", {"temperature": 0.4}),
        ("v3-ritu-t0.8", "bulbul:v3", "ritu", {"temperature": 0.8}),
        ("v3-priya", "bulbul:v3", "priya", {}),
        ("v3-neha", "bulbul:v3", "neha", {}),
        ("v3-pooja", "bulbul:v3", "pooja", {}),
        ("v4-simran-customer", "bulbul:v4-flash", "simran_en_customer", {}),
        ("v4-neha-customer", "bulbul:v4-flash", "neha_en_customer", {}),
        ("v4-ishita-customer", "bulbul:v4-flash", "ishita_en_customer", {}),
        ("v4-simran-conversation", "bulbul:v4-flash", "simran_en_conversation", {}),
    ],
    "hi": [
        ("v3-ritu (today)", "bulbul:v3", "ritu", {}),
        ("v3-ritu-t0.4", "bulbul:v3", "ritu", {"temperature": 0.4}),
        ("v3-ritu-t0.8", "bulbul:v3", "ritu", {"temperature": 0.8}),
        ("v3-priya", "bulbul:v3", "priya", {}),
        ("v3-kavya", "bulbul:v3", "kavya", {}),
        ("v4-ritu-customer-warm", "bulbul:v4-flash", "ritu_hi_customer_warm", {}),
        ("v4-ritu-conversation", "bulbul:v4-flash", "ritu_hi_conversation", {}),
        ("v4-aparna-customer", "bulbul:v4-flash", "aparna_hi_customer", {}),
        ("v4-simran-assistant", "bulbul:v4-flash", "simran_hi_assistant", {}),
        ("v4-sanchita-assistant", "bulbul:v4-flash", "sanchita_hi_assistant", {}),
    ],
    "ta": [
        ("v3-ritu (today)", "bulbul:v3", "ritu", {}),
        ("v3-ritu-t0.4", "bulbul:v3", "ritu", {"temperature": 0.4}),
        ("v3-priya", "bulbul:v3", "priya", {}),
        ("v3-neha", "bulbul:v3", "neha", {}),
        ("v3-pooja", "bulbul:v3", "pooja", {}),
        ("v3-kavya", "bulbul:v3", "kavya", {}),
    ],
}


def key() -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*(SARVAM_API_KEY|SARVAM_KEY)\s*=\s*(.*?)\s*$", line)
        if m and m.group(2).strip("\"'"):
            return m.group(2).strip("\"'")
    sys.exit("no SARVAM_API_KEY or SARVAM_KEY in .env")


def speak(api_key: str, text: str, code: str, model: str, speaker: str, extra: dict) -> tuple[bytes, float]:
    body = {"text": text, "target_language_code": code, "model": model, "speaker": speaker, "speech_sample_rate": 24000, "output_audio_codec": "wav", **extra}
    req = urllib.request.Request(
        "https://api.sarvam.ai/text-to-speech",
        data=json.dumps(body).encode(),
        headers={"api-subscription-key": api_key, "Content-Type": "application/json"},
    )
    t = time.perf_counter()
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    took = time.perf_counter() - t
    return base64.b64decode(data["audios"][0]), took


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lang", default="en,hi,ta")
    ap.add_argument("--text")
    args = ap.parse_args()
    api_key = key()
    out = ROOT / "data" / "bench" / "voices"
    out.mkdir(parents=True, exist_ok=True)
    print(f"{'language':8s} {'voice':26s} {'seconds':>8s}  file")
    for lang in [x for x in args.lang.split(",") if x]:
        code, line = LINES[lang]
        for label, model, speaker, extra in CANDIDATES[lang]:
            name = re.sub(r"[^a-z0-9.]+", "-", f"{lang}-{label}".lower()).strip("-") + ".wav"
            try:
                audio, took = speak(api_key, args.text or line, code, model, speaker, extra)
                (out / name).write_bytes(audio)
                print(f"{lang:8s} {label:26s} {took:8.2f}  data/bench/voices/{name}")
            except Exception as e:  # noqa: BLE001
                detail = getattr(e, "read", lambda: b"")().decode("utf-8", "ignore")[:120]
                print(f"{lang:8s} {label:26s}   failed: {type(e).__name__} {detail}")


if __name__ == "__main__":
    main()
