"""Join AIVA's kiosk lines into the one audio file the face clip is rendered from, and note where each line sits in it.

    python kiosk_audio.py WORK_DIR

Needs WORK_DIR/voices/ (voices.py). Writes WORK_DIR/aiva_kiosk.wav and WORK_DIR/kiosk_offsets.json (line id -> [offset s, duration s]).
Render it with ../ditto-cloud (photo face.png, audio aiva_kiosk.wav) and save the result as WORK_DIR/kiosk_aiva.mp4.
The silent seconds at the start are not waste: edit.py shows them while she is listening.

It also writes the audio of the later renders: aiva_more.wav with aiva_more_offsets.json (her Hinglish and Tamil replies and the answer in the
opening; same photo, save the result as aiva_more.mp4) and young.wav, man.wav, elder.wav for the three people of the opening (photos in
assets/people; save the results as young.mp4, man.mp4, elder.mp4).
"""
import json
import sys
import wave
from pathlib import Path

LINES = ["c_ask_a", "c_seats_a", "c_yes_a", "c_done_a", "k_ask_a", "k_compare_a", "k_choose_a", "k_stove_a", "k_stove_pick_a", "k_hose_a", "staff", "lang"]
MORE = ["h_ask_a", "t_ask_a", "o_aiva"]
PEOPLE = {"young": "o_en_c", "man": "o_hi_c", "elder": "o_ta_c"}
LEAD, GAP = 4.0, 0.5

work = Path(sys.argv[1]).resolve()


def read(lid: str) -> tuple:
    with wave.open(str(work / "voices" / f"{lid}.wav"), "rb") as w:
        return w.getframerate(), w.readframes(w.getnframes()), w.getnframes() / w.getframerate()


def write(name: str, rate: int, sound: bytes):
    with wave.open(str(work / name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(sound)


def silence(rate: int, seconds: float) -> bytes:
    return b"\0\0" * int(seconds * rate)


for audio, listing, lines in (("aiva_kiosk.wav", "kiosk_offsets.json", LINES), ("aiva_more.wav", "aiva_more_offsets.json", MORE)):
    sound, offsets, t, rate = b"", {}, LEAD, None
    for lid in lines:
        rate, data, seconds = read(lid)
        if not sound:
            sound = silence(rate, LEAD)
        offsets[lid] = [round(t, 3), round(seconds, 3)]
        sound += data + silence(rate, GAP)
        t += seconds + GAP
    write(audio, rate, sound)
    (work / listing).write_text(json.dumps(offsets, indent=1) + "\n", encoding="utf-8")
    print(f"{audio}: {len(lines)} lines, {t:.1f} s")
for who, lid in PEOPLE.items():
    rate, data, _ = read(lid)
    write(f"{who}.wav", rate, silence(rate, 0.3) + data + silence(rate, 0.5))
