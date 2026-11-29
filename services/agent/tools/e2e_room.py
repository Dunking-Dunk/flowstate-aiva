"""A test customer. Joins a real LiveKit room the way the kiosk does, speaks, and checks what comes back.

  python tools/e2e_room.py --say "two tickets to Central"                 (one sentence, English, spoken by a Deepgram voice)
  python tools/e2e_room.py --wav hinglish.wav --lang hinglish             (any 16 kHz mono WAV)
  python tools/e2e_room.py --convo "Hello|Two tickets to Central|Single journey|No thanks|Yes"   (a whole conversation in ONE room)

Needs the app running (--engine or ENGINE_URL), the agent running, and DEEPGRAM_API_KEY for --say and --convo. Prints no keys.
"""
from __future__ import annotations

import argparse
import asyncio
import io
import json
import os
import sys
import time
import wave

import aiohttp
from livekit import rtc

SAMPLE_RATE = 16000
FRAME = SAMPLE_RATE // 100  # 10 ms
SILENCE = b"\x00\x00"


async def deepgram_say(http: aiohttp.ClientSession, text: str) -> bytes:
    key = os.environ["DEEPGRAM_API_KEY"].strip()
    url = f"https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate={SAMPLE_RATE}&container=wav"
    async with http.post(url, json={"text": text}, headers={"Authorization": f"Token {key}"}) as r:
        r.raise_for_status()
        return await r.read()


def pcm_from_wav(data: bytes) -> bytes:
    with wave.open(io.BytesIO(data)) as w:
        assert w.getnchannels() == 1 and w.getframerate() == SAMPLE_RATE, f"need {SAMPLE_RATE} Hz mono, got {w.getframerate()} Hz x{w.getnchannels()}"
        return w.readframes(w.getnframes())


async def get_token(http: aiohttp.ClientSession, engine: str, session: str, lang: str) -> dict | None:
    for attempt in range(12):
        async with http.post(f"{engine}/api/livekit-token", json={"sessionId": session, "lang": lang}) as r:
            body = await r.json()
            if r.status == 200:
                return body
            print(f"token refused ({r.status}): {body.get('error')}  (attempt {attempt + 1})")
            if body.get("error") != "agent_not_running":
                return None
            await asyncio.sleep(5)
    print("the agent never reported in")
    return None


async def speak(source: rtc.AudioSource, pcm: bytes) -> float:
    """Plays the clip into the microphone in real time, then two seconds of quiet so the turn ends. Returns when the words ended."""
    pcm = pcm + SILENCE * SAMPLE_RATE * 2
    for i in range(0, len(pcm), FRAME * 2):
        chunk = pcm[i : i + FRAME * 2]
        chunk += b"\x00" * (FRAME * 2 - len(chunk))
        await source.capture_frame(rtc.AudioFrame(chunk, SAMPLE_RATE, 1, FRAME))
        await asyncio.sleep(0.01)
    return time.time() - 2.0


async def join(body: dict, turns: asyncio.Queue, audio: dict, extra: list[str]) -> tuple[rtc.Room, rtc.AudioSource]:
    room = rtc.Room()

    async def reader(r: rtc.TextStreamReader, who: str) -> None:
        data = json.loads(await r.read_all())
        if r.info.topic == "aiva.turn":
            await turns.put(data)
        else:
            extra.append(f"{r.info.topic}:{data}")

    for topic in ("aiva.turn", "aiva.caption", "aiva.status"):
        room.register_text_stream_handler(topic, lambda r, who: asyncio.create_task(reader(r, who)))

    @room.on("disconnected")
    def _gone(*_: object) -> None:
        extra.append("DISCONNECTED")

    @room.on("track_subscribed")
    def _track(track: rtc.Track, pub, participant) -> None:  # noqa: ANN001
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            audio["audio_from"] = participant.identity  # who is speaking: the agent, or the avatar worker on its behalf

            async def count() -> None:
                async for _ in rtc.AudioStream(track):
                    audio["n"] += 1
                    audio["first"] = audio["first"] or time.time()

            asyncio.create_task(count())
        elif track.kind == rtc.TrackKind.KIND_VIDEO:
            audio["video_from"] = participant.identity
            audio["video_attrs"] = dict(participant.attributes)

            async def count_video() -> None:
                async for ev in rtc.VideoStream(track):
                    audio["video"] = audio.get("video", 0) + 1
                    audio["video_size"] = (ev.frame.width, ev.frame.height)

            asyncio.create_task(count_video())

    await room.connect(body["url"], body["token"])
    source = rtc.AudioSource(SAMPLE_RATE, 1)
    track = rtc.LocalAudioTrack.create_audio_track("mic", source)
    await room.local_participant.publish_track(track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
    await asyncio.sleep(3)  # let the agent join and start listening
    return room, source


async def convo(http: aiohttp.ClientSession, args) -> int:
    """A long conversation in one room: finds what goes wrong after a while (stalls, dropped turns, a silent agent)."""
    sentences = [s.strip() for s in args.convo.split("|") if s.strip()]
    clips = [pcm_from_wav(await deepgram_say(http, s)) for s in sentences]
    body = await get_token(http, args.engine, args.session, args.lang)
    if body is None:
        return 1
    turns: asyncio.Queue = asyncio.Queue()
    audio = {"n": 0, "first": None}
    extra: list[str] = []
    t_start = time.time()
    room, source = await join(body, turns, audio, extra)
    failures = 0
    for i, (text, pcm) in enumerate(zip(sentences, clips), 1):
        ended = await speak(source, pcm)
        try:
            data = await asyncio.wait_for(turns.get(), timeout=20)
            res = data["result"]
            print(f"{i:2}. [{time.time() - t_start:4.0f}s] {text!r:36} -> {res['reply']['text'][:60]!r}  state={res['view']['state']}  answer {time.time() - ended:.1f}s")
        except asyncio.TimeoutError:
            failures += 1
            print(f"{i:2}. [{time.time() - t_start:4.0f}s] {text!r:36} -> NO ANSWER in 20 s  <<<<<<")
        await asyncio.sleep(args.pause + 3)  # the agent's speech plays out, then the customer pauses
    print(f"agent audio frames: {audio['n']}; unanswered turns: {failures} of {len(sentences)}; room events: {[e for e in extra if e == 'DISCONNECTED']}")
    await room.disconnect()
    return 1 if failures else 0


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--say", help="English text, spoken by a Deepgram voice")
    ap.add_argument("--wav", help="a 16 kHz mono WAV to speak instead")
    ap.add_argument("--convo", help="several English sentences separated by | spoken one after another in ONE room")
    ap.add_argument("--pause", type=float, default=2.0, help="seconds of quiet between sentences with --convo")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--engine", default=os.environ.get("ENGINE_URL", "http://localhost:3000"))
    ap.add_argument("--wait", type=float, default=25.0, help="seconds to wait for the answer")
    ap.add_argument("--session", default=f"e2e_{int(time.time())}")
    args = ap.parse_args()

    async with aiohttp.ClientSession() as http:
        if args.convo:
            return await convo(http, args)
        if args.wav:
            pcm = pcm_from_wav(open(args.wav, "rb").read())
        elif args.say:
            pcm = pcm_from_wav(await deepgram_say(http, args.say))
        else:
            print("give --say, --wav or --convo")
            return 2

        body = await get_token(http, args.engine, args.session, args.lang)
        if body is None:
            return 1
        print(f"room: {body['room']}")
        turns: asyncio.Queue = asyncio.Queue()
        audio = {"n": 0, "first": None}
        extra: list[str] = []
        room, source = await join(body, turns, audio, extra)
        spoke = time.time()
        ended = await speak(source, pcm)
        spoke_for = time.time() - spoke

        try:
            data = await asyncio.wait_for(turns.get(), timeout=args.wait)
        except asyncio.TimeoutError:
            print("NO ANSWER within", args.wait, "s")
            print("heard so far:", [e for e in extra if e.startswith("aiva.caption")][-3:])
            await room.disconnect()
            return 1
        answered = time.time()
        res = data["result"]
        print(f"heard: {[e[len('aiva.caption:'):] for e in extra if e.startswith('aiva.caption')][-2:]}")
        print(f"state: {res['view']['state']}   chips: {[c['label'] + ': ' + c['value'] for c in res['view']['chips']]}")
        print(f"reply: {res['reply']['text']!r}   (agent speaks it: {data['spoken']})")
        print(f"cards: {[c['title'] for c in res['view']['cards']]}")
        print(f"answer arrived {answered - ended:.1f} s after the words ended (spoke for {spoke_for:.1f} s)")
        if data["spoken"]:
            await asyncio.sleep(6)
            print(f"agent audio frames: {audio['n']}  (audio comes from: {audio.get('audio_from')})")
        if audio.get("video_from"):
            print(f"avatar video: {audio.get('video', 0)} frames at {audio.get('video_size')} from {audio['video_from']!r}, attributes {audio['video_attrs']}")
        else:
            print("avatar video: none (the kiosk keeps its drawn face)")
        await room.disconnect()
        return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
