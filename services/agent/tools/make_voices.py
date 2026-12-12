"""Makes the test voices for tools/sim_who.py: a few sentences each from several Sarvam speakers, as 16 kHz mono WAVs in the folder given.

  python tools/make_voices.py <folder> [speaker ...]

Needs SARVAM_API_KEY (or SARVAM_KEY). Synthetic voices are steadier than people, so a pass here is a better case than a real room: voice_check.py measures real ones.
"""
import base64
import json
import os
import sys
import urllib.request

SENTENCES = [
    "I would like three tickets to Government Estate please.",
    "Can you show me the other stations on the list?",
    "Yes, that is correct, please go ahead with it.",
    "No, I want to change the destination to Guindy.",
    "How far is the airport from here and what is the fare?",
]


def speak(key: str, speaker: str, text: str) -> bytes:
    body = json.dumps({"text": text, "target_language_code": "en-IN", "speaker": speaker, "model": "bulbul:v3", "speech_sample_rate": 16000}).encode()
    req = urllib.request.Request("https://api.sarvam.ai/text-to-speech", body, {"api-subscription-key": key, "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return base64.b64decode(json.load(r)["audios"][0])


def main(folder: str, speakers: list[str]) -> None:
    key = os.environ.get("SARVAM_API_KEY") or os.environ.get("SARVAM_KEY") or ""
    if not key:
        sys.exit("no SARVAM_API_KEY")
    os.makedirs(folder, exist_ok=True)
    for sp in speakers:
        for i, text in enumerate(SENTENCES):
            path = os.path.join(folder, f"{sp}_{i}.wav")
            if os.path.exists(path):
                continue
            try:
                open(path, "wb").write(speak(key, sp, text))
            except Exception as e:  # noqa: BLE001
                print(f"{sp}: {type(e).__name__} {getattr(e, 'read', lambda: b'')()[:200]}")
                break
        print("made", sp)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:] or ["ritu", "shubh", "priya", "aditya"])
