"""Builds the test audio for the crowd-noise benchmark (scripts/crowd_bench.py plays it).

A customer says a sentence (a Sarvam voice) with a noisy place behind them, at several signal-to-noise ratios:
  noise    the customer over a REAL recording of a place (DEMAND: cafeteria, restaurant, train station, metro train), at 20, 10, 5 and 0 dB
  babble   the customer over three Sarvam voices talking over each other (bystanders), at 10 and 5 dB
  bystander  only the bystanders, no customer: AIVA should not answer anyone (two loudness levels)
  clean    the customer alone (the baseline)

  python scripts/crowd_make.py            # speech (cached, a few thousand characters of Sarvam credit), then the mixes
  python scripts/crowd_make.py --mix-only

Needs ffmpeg, numpy, a Sarvam key in .env, and the DEMAND recordings as data/bench/noise/<NAME>/ch01.wav: download <NAME>_16k.zip for PCAFETER, PRESTO, PSTATION and
TMETRO (about 465 MB together) from https://zenodo.org/records/1227121 and unzip each into data/bench/noise/. DEMAND (Thiemann, Ito, Vincent) is licensed CC BY-SA
(see the record): credit it wherever results made with it are shown. The recordings and the mixes are not committed.
Writes data/bench/noise/speech/*.wav, data/bench/noise/mix/*.wav (16 kHz mono) and data/bench/noise/mix/manifest.json.
"""
import argparse
import base64
import json
import random
import re
import subprocess
import sys
import urllib.request
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
NOISE = ROOT / "data" / "bench" / "noise"
SPEECH = NOISE / "speech"
MIX = NOISE / "mix"
RATE = 16000
LEAD_S, TAIL_S = 2.5, 4.5  # noise alone before the customer starts, and after they stop (the turn must close inside it)
PLACES = ["PCAFETER", "PRESTO", "PSTATION", "TMETRO"]
SNRS = [20, 10, 5, 0]

# (id, language, text, Sarvam voice): the customer
CUSTOMER = [
    ("en1", "en", "Two tickets to Egmore", "shubh"),
    ("en2", "en", "Which metro station is nearest to Apollo Hospital?", "priya"),
    ("en3", "en", "How do I get to Guindy?", "shubh"),
    ("en4", "en", "Then we can go to Guindy for 3 tickets.", "priya"),
    ("hi1", "hi", "मुझे गिंडी जाना है", "shubh"),
    ("hi2", "hi", "एग्मोर के लिए दो टिकट", "priya"),
    ("hi3", "hi", "अपोलो अस्पताल के पास कौन सा स्टेशन है?", "shubh"),
    ("ta1", "ta", "எக்மோர் போகணும்", "priya"),
    ("ta2", "ta", "ஏர்போர்ட் போக ரெண்டு டிக்கெட்", "shubh"),
    ("ta3", "ta", "கிண்டிக்கு எப்படி போறது?", "priya"),
]
# Other people at the counter, talking to each other
BYSTANDER = [
    ("b1", "en", "Honey, did you get the tickets for the evening show?", "neha"),
    ("b2", "en", "I told him the meeting is at five, but he never listens.", "pooja"),
    ("b3", "en", "Which platform is the train to the airport on?", "kavya"),
    ("b4", "hi", "अरे यार, आज बहुत भीड़ है, जल्दी चलो।", "neha"),
    ("b5", "hi", "चलो जल्दी करो, गाड़ी निकल जाएगी।", "pooja"),
    ("b6", "ta", "அண்ணா, இங்க கொஞ்சம் வழி விடுங்க.", "kavya"),
    ("b7", "ta", "நாளைக்கு எத்தனை மணிக்கு வரணும்?", "neha"),
    ("b8", "en", "No, no, the blue one, not that one, the other bag.", "pooja"),
]
CODE = {"en": "en-IN", "hi": "hi-IN", "ta": "ta-IN"}


def key() -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*(SARVAM_API_KEY|SARVAM_KEY)\s*=\s*(.*?)\s*$", line)
        if m and m.group(2).strip("\"'"):
            return m.group(2).strip("\"'")
    sys.exit("no SARVAM_API_KEY or SARVAM_KEY in .env")


def speak(api_key: str, text: str, lang: str, speaker: str, out: Path) -> None:
    """Sarvam text-to-speech, saved as 16 kHz mono (one file per sentence and voice; not asked again when it is there)."""
    if out.exists():
        return
    body = {"text": text, "target_language_code": CODE[lang], "model": "bulbul:v3", "speaker": speaker, "speech_sample_rate": 24000, "output_audio_codec": "wav"}
    req = urllib.request.Request("https://api.sarvam.ai/text-to-speech", data=json.dumps(body).encode(), headers={"api-subscription-key": api_key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        wav = base64.b64decode(json.loads(r.read())["audios"][0])
    raw = out.with_suffix(".raw.wav")
    raw.write_bytes(wav)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-ar", str(RATE), "-ac", "1", str(out)], check=True)
    raw.unlink()


def read(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        assert w.getframerate() == RATE and w.getnchannels() == 1, f"{path}: need 16 kHz mono"
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0


def write(path: Path, x: np.ndarray) -> None:
    x = np.clip(x, -1.0, 1.0)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((x * 32767).astype("<i2").tobytes())


def active_rms(x: np.ndarray) -> float:
    """Loudness of the voice while it is speaking (frames of 20 ms louder than a tenth of the loudest one), so pauses do not make a voice look quiet."""
    n = len(x) // 320 * 320
    frames = x[:n].reshape(-1, 320)
    r = np.sqrt((frames**2).mean(axis=1))
    loud = frames[r > 0.1 * r.max()]
    return float(np.sqrt((loud**2).mean())) if loud.size else 1e-6


def rms(x: np.ndarray) -> float:
    return float(np.sqrt((x**2).mean())) + 1e-9


def babble(rng: random.Random, length: int, lines: dict[str, np.ndarray]) -> np.ndarray:
    """Three people talking at once: each says one line after another, with gaps, for the whole length."""
    out = np.zeros(length, dtype=np.float32)
    names = sorted(lines)
    for _ in range(3):
        pos = rng.randint(0, RATE)
        while pos < length:
            x = lines[rng.choice(names)]
            seg = x[: length - pos]
            out[pos : pos + len(seg)] += seg * rng.uniform(0.6, 1.0)
            pos += len(x) + rng.randint(int(0.3 * RATE), int(1.5 * RATE))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mix-only", action="store_true")
    args = ap.parse_args()
    SPEECH.mkdir(parents=True, exist_ok=True)
    MIX.mkdir(parents=True, exist_ok=True)
    if not args.mix_only:
        k = key()
        for sid, lang, text, voice in CUSTOMER + BYSTANDER:
            speak(k, text, lang, voice, SPEECH / f"{sid}.wav")
            print("speech", sid, voice)

    rng = random.Random(7)
    customers = {sid: read(SPEECH / f"{sid}.wav") for sid, *_ in CUSTOMER}
    by = {sid: read(SPEECH / f"{sid}.wav") for sid, *_ in BYSTANDER}
    beds = {p: read(NOISE / p / "ch01.wav") for p in PLACES}
    manifest = []
    lead, tail = int(LEAD_S * RATE), int(TAIL_S * RATE)

    def add(name: str, scenario: str, track: np.ndarray, sid: str | None, lang: str | None, text: str | None, **extra) -> None:
        peak = float(np.abs(track).max())
        if peak > 0.95:
            track = track * (0.95 / peak)
        write(MIX / f"{name}.wav", track)
        manifest.append({"name": name, "scenario": scenario, "sentence": sid, "lang": lang, "text": text, "seconds": round(len(track) / RATE, 2), **extra})

    for sid, lang, text, _ in CUSTOMER:
        voice = customers[sid]
        voice = voice * (0.1 / active_rms(voice))  # every voice at the same level (-20 dBFS while speaking): a person at arm's length from a microphone
        total = lead + len(voice) + tail
        speech = np.zeros(total, dtype=np.float32)
        speech[lead : lead + len(voice)] = voice
        meta = dict(speech_start=LEAD_S, speech_end=round((lead + len(voice)) / RATE, 2))

        add(f"clean_{sid}", "clean", speech, sid, lang, text, snr=None, place=None, **meta)
        for place in PLACES:
            bed = beds[place]
            off = rng.randint(0, len(bed) - total)
            seg = bed[off : off + total]
            for snr in SNRS:
                gain = active_rms(voice) / (rms(seg) * 10 ** (snr / 20))
                add(f"noise_{place}_{snr}_{sid}", "noise", speech + seg * gain, sid, lang, text, snr=snr, place=place, **meta)
        for snr in (10, 5):
            bab = babble(rng, total, by)
            gain = active_rms(voice) / (rms(bab) * 10 ** (snr / 20))
            add(f"babble_{snr}_{sid}", "babble", speech + bab * gain, sid, lang, text, snr=snr, place="babble", **meta)

    for level_db, label in ((-30, "quiet"), (-20, "loud")):  # bystanders alone, as loud as a near stranger (-30) and as loud as the customer would be (-20)
        for i in range(3):
            total = int(14 * RATE)
            bab = babble(rng, total, by)
            bab = bab * (10 ** (level_db / 20) / rms(bab))
            add(f"bystander_{label}_{i}", "bystander", bab, None, None, None, snr=None, place="babble", level_db=level_db)

    (MIX / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    total_s = sum(m["seconds"] for m in manifest)
    print(f"{len(manifest)} clips, {total_s / 60:.1f} minutes of audio -> {MIX}")


if __name__ == "__main__":
    main()
