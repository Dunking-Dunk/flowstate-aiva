"""Join AIVA's kiosk lines into the one audio file the face clip is rendered from, and note where each line sits in it.

    python kiosk_audio.py WORK_DIR

Needs WORK_DIR/voices/ (voices.py). Writes WORK_DIR/aiva_kiosk.wav and WORK_DIR/kiosk_offsets.json (line id -> [offset s, duration s]).
Render it with ../ditto-cloud (photo face.png, audio aiva_kiosk.wav) and save the result as WORK_DIR/kiosk_aiva.mp4.
The silent seconds at the start are not waste: edit.py shows them while she is listening.
"""
import json
import sys
import wave
from pathlib import Path

LINES = ["c_ask_a", "c_seats_a", "c_yes_a", "c_done_a", "k_ask_a", "k_compare_a", "k_choose_a", "k_stove_a", "k_stove_pick_a", "k_hose_a", "staff", "lang"]
LEAD, GAP = 4.0, 0.5

work = Path(sys.argv[1]).resolve()
sound, offsets, t, rate = b"", {}, LEAD, None
for lid in LINES:
    with wave.open(str(work / "voices" / f"{lid}.wav"), "rb") as w:
        rate = w.getframerate()
        data, seconds = w.readframes(w.getnframes()), w.getnframes() / rate
    if not sound:
        sound = b"\0\0" * int(LEAD * rate)
    offsets[lid] = [round(t, 3), round(seconds, 3)]
    sound += data + b"\0\0" * int(GAP * rate)
    t += seconds + GAP
with wave.open(str(work / "aiva_kiosk.wav"), "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(sound)
(work / "kiosk_offsets.json").write_text(json.dumps(offsets, indent=1) + "\n", encoding="utf-8")
print(f"{len(LINES)} lines, {t:.1f} s")
