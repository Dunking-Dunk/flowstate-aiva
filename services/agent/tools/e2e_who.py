"""A test counter with two customers, in a real LiveKit room: checks that the agent greets, finds the orderer, takes a companion's words, ignores a passer-by and asks
to repeat when two people talk at once. The camera is scripted (this tool sends the `aiva.presence` messages a kiosk would), the two voices are WAV files.

  python tools/e2e_who.py --orderer david.wav --companion zira.wav [--orderer2 david2.wav] [--companion2 zira2.wav]

16 kHz mono WAVs of two different voices, a few seconds each. Needs the app and the agent running (as for tools/e2e_room.py) and DEEPGRAM_API_KEY in the agent's
environment (it hears the room). Prints no keys. Exit code 1 when a step did not behave as the plan says.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time

import aiohttp
from livekit import rtc

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_room import FRAME, SAMPLE_RATE, SILENCE, get_token, pcm_from_wav  # noqa: E402


def person(id: str, talking: bool, facing: bool = True, side: str = "centre") -> dict:
    return {"id": id, "near": 0.8, "facing": facing, "talking": talking, "side": side}


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--orderer", required=True, help="the first customer's voice (WAV)")
    ap.add_argument("--companion", required=True, help="a second person's voice (WAV)")
    ap.add_argument("--orderer2", help="a second sentence by the first customer (default: the first again)")
    ap.add_argument("--companion2", help="a second sentence by the second person (default: the first again)")
    ap.add_argument("--yes", help="the first customer saying just \"yes\" (WAV): checks that a short word is still theirs after the camera loses and finds them")
    ap.add_argument("--engine", default=os.environ.get("ENGINE_URL", "http://localhost:3000"))
    ap.add_argument("--lang", default="en")
    ap.add_argument("--session", default=f"who_{int(time.time())}")
    args = ap.parse_args()
    clips = {k: pcm_from_wav(open(v or getattr(args, "orderer" if k.startswith("o") else "companion"), "rb").read()) for k, v in (("o1", args.orderer), ("o2", args.orderer2), ("c1", args.companion), ("c2", args.companion2))}

    async with aiohttp.ClientSession() as http:
        body = await get_token(http, args.engine, args.session, args.lang)
    if body is None:
        return 1

    turns: asyncio.Queue = asyncio.Queue()
    heard: asyncio.Queue = asyncio.Queue()
    room = rtc.Room()

    async def reader(r: rtc.TextStreamReader, who: str) -> None:
        data = json.loads(await r.read_all())
        await (turns if r.info.topic == "aiva.turn" else heard).put(data)

    for topic in ("aiva.turn", "aiva.heard"):
        room.register_text_stream_handler(topic, lambda r, who: asyncio.create_task(reader(r, who)))
    await room.connect(body["url"], body["token"])
    source = rtc.AudioSource(SAMPLE_RATE, 1)
    await room.local_participant.publish_track(rtc.LocalAudioTrack.create_audio_track("mic", source), rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
    await asyncio.sleep(3)

    people: list[dict] = []
    stop = asyncio.Event()

    async def camera() -> None:  # a kiosk sends who it sees about five times a second
        while not stop.is_set():
            await room.local_participant.send_text(json.dumps({"camera": "on", "people": people}), topic="aiva.presence")
            await asyncio.sleep(0.2)

    cam = asyncio.create_task(camera())

    async def play(pcm: bytes) -> None:
        pcm = pcm + SILENCE * SAMPLE_RATE * 2  # two seconds of quiet so the turn ends
        for i in range(0, len(pcm), FRAME * 2):
            chunk = pcm[i : i + FRAME * 2]
            await source.capture_frame(rtc.AudioFrame(chunk + b"\x00" * (FRAME * 2 - len(chunk)), SAMPLE_RATE, 1, FRAME))
            await asyncio.sleep(0.01)

    async def sentence(who: list[dict], pcm: bytes, label: str, wait: float = 25.0):
        """Say it with the camera showing `who`; returns the verdict (aiva.heard) and the screen's answer (aiva.turn) if there was one."""
        for q in (turns, heard):
            while not q.empty():
                q.get_nowait()
        people[:] = who
        await play(pcm)
        people[:] = [dict(p, talking=False) for p in who]
        try:
            verdict = await asyncio.wait_for(heard.get(), timeout=wait)
        except asyncio.TimeoutError:
            print(f"{label}: no verdict from the agent in {wait:.0f} s")
            return None, None
        try:
            answer = (await asyncio.wait_for(turns.get(), timeout=6))["result"]["reply"]["text"]
        except asyncio.TimeoutError:
            answer = None
        print(f"{label}: {verdict['action']:8} {verdict['role']:9} from={verdict['from']} voice={verdict['voice']}  why: {verdict['why']}  | screen: {answer!r}")
        return verdict, answer

    failures = 0

    def check(ok: bool, what: str) -> None:
        nonlocal failures
        failures += 0 if ok else 1
        print(("  ok    " if ok else "  FAIL  ") + what)

    # 1. someone stops at the kiosk: the browser sends "greet" and the agent answers with the pack's greeting
    people[:] = [person("p1", False)]
    await room.local_participant.send_text(json.dumps({"source": "tap", "system": "greet"}), topic="aiva.input")
    try:
        greeting = (await asyncio.wait_for(turns.get(), timeout=20))["result"]["reply"]["text"]
    except asyncio.TimeoutError:
        greeting = None
    print(f"greet: {greeting!r}")
    check(bool(greeting), "greeting answered")
    await asyncio.sleep(6)  # she speaks it

    # 2. the first person to speak is the orderer
    v, a = await sentence([person("p1", True), person("p2", False, side="right")], clips["o1"], "orderer says something")
    check(bool(v) and v["action"] == "acted" and v["role"] == "orderer" and v["from"] == "p1", "the orderer is acted on")
    await asyncio.sleep(8)

    # 3. a companion talks: taken as an addition
    v, a = await sentence([person("p1", False), person("p2", True, side="right")], clips["c1"], "companion says something")
    check(bool(v) and v["role"] == "companion" and v["action"] in ("acted", "confirm"), "the companion is recognised, not mistaken for the orderer")
    await asyncio.sleep(8)

    # 4. the orderer again, with the camera blind to their lips: the voice matches
    v, a = await sentence([person("p1", False), person("p2", False, side="right")], clips["o2"], "orderer, lips not seen")
    check(bool(v) and v["role"] == "orderer" and v["action"] == "acted", "the orderer's voice is recognised without the lips")
    await asyncio.sleep(8)

    # 5. a passer-by: a voice that is not the orderer's, and nobody in view is moving their lips
    v, a = await sentence([person("p1", False)], clips["c2"], "a voice nobody in view is making")
    check(bool(v) and v["action"] == "ignored" and a is None, "it is ignored and the screen does not change")
    await asyncio.sleep(3)

    # 6. both talk at once, in a voice that is not the orderer's: one polite request to repeat
    v, a = await sentence([person("p1", True), person("p2", True, side="right")], clips["c1"], "two people at once")
    check(bool(v) and v["action"] == "repeat", "she asks to repeat")

    if args.yes:
        # 7. the orderer steps out of view and comes back: the camera gives them a new id, and "yes" is too short to compare as a voice
        await asyncio.sleep(8)
        people[:] = []
        await asyncio.sleep(3)
        v, a = await sentence([person("p3", True)], pcm_from_wav(open(args.yes, "rb").read()), "orderer back under a new id, short yes")
        check(bool(v) and v["role"] == "orderer" and v["action"] == "acted", "the short yes is still the orderer's")

    stop.set()
    await cam
    await room.disconnect()
    print("\n" + ("all steps behaved as planned" if not failures else f"{failures} step(s) did not behave as planned"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
