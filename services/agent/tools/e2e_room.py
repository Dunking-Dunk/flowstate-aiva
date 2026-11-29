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


def lip_sync_report(env: list, motion: list, since: float = 0.0) -> str:
    """How far the mouth lags the voice: both are binned to 40 ms and slid against each other; the best match is the lag.
    Positive = the mouth moves AFTER the sound. Within about +-120 ms looks in sync; the ear notices more than 200 ms."""
    import numpy as np

    env = [(t, x) for t, x in env if t >= since]  # only from the moment the reply was decided: the start-up of the video is not speech
    motion = [(t, x) for t, x in motion if t >= since]
    if len(env) < 50 or len(motion) < 20:
        return "lip sync: not enough audio or video to judge"
    t0 = min(env[0][0], motion[0][0])
    t1 = max(env[-1][0], motion[-1][0])
    n = int((t1 - t0) / 0.04) + 1
    a, v = np.zeros(n), np.zeros(n)
    for t, x in env:
        a[int((t - t0) / 0.04)] = max(a[int((t - t0) / 0.04)], x)
    for t, x in motion:
        v[int((t - t0) / 0.04)] = max(v[int((t - t0) / 0.04)], x)
    def span(series, thr):
        hot = [t for t, x in series if x > thr]
        return (hot[0] - t0, hot[-1] - t0) if hot else (None, None)

    sa, ea = span(env, 300)
    sv, ev = span(motion, 2.5)
    onset = "sound %.2f-%.2f s, mouth %.2f-%.2f s (seconds after the reply was decided)" % (sa or -1, ea or -1, sv or -1, ev or -1)
    k = np.ones(3) / 3
    a, v = np.convolve(a, k, "same"), np.convolve(v, k, "same")
    a, v = a - a.mean(), v - v.mean()
    if a.std() < 1e-6 or v.std() < 1e-6:
        return "lip sync: the sound or the mouth did not move"
    best, best_c = 0, -2.0
    for lag in range(-15, 16):  # +-600 ms
        x, y = (a[: n - lag], v[lag:]) if lag >= 0 else (a[-lag:], v[: n + lag])
        c = float((x * y).mean() / (a.std() * v.std()))
        if c > best_c:
            best, best_c = lag, c
    return f"lip sync: the mouth follows the sound by {best * 40:+d} ms (match {best_c:.2f}); {onset}"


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

    for topic in ("aiva.turn", "aiva.caption", "aiva.status", "aiva.language"):
        room.register_text_stream_handler(topic, lambda r, who: asyncio.create_task(reader(r, who)))

    @room.on("disconnected")
    def _gone(*_: object) -> None:
        extra.append("DISCONNECTED")

    @room.on("track_subscribed")
    def _track(track: rtc.Track, pub, participant) -> None:  # noqa: ANN001
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            audio["audio_from"] = participant.identity  # who is speaking: the agent, or the avatar worker on its behalf

            async def count() -> None:
                import array, math

                async for ev in rtc.AudioStream(track):
                    audio["n"] += 1
                    s = array.array("h", bytes(ev.frame.data))
                    rms = math.sqrt(sum(x * x for x in s) / max(1, len(s)))
                    audio["rms_max"] = max(audio.get("rms_max", 0.0), rms)
                    audio["loud"] = audio.get("loud", 0) + (1 if rms > 300 else 0)
                    audio.setdefault("env", []).append((time.time(), rms))
                    audio["first"] = audio["first"] or time.time()

            asyncio.create_task(count())
        elif track.kind == rtc.TrackKind.KIND_VIDEO:
            audio["video_from"] = participant.identity
            audio["video_attrs"] = dict(participant.attributes)

            async def count_video() -> None:
                async for ev in rtc.VideoStream(track):
                    audio["video"] = audio.get("video", 0) + 1
                    audio["first_video"] = audio.get("first_video") or time.time()
                    audio["video_size"] = (ev.frame.width, ev.frame.height)
                    import numpy as np

                    g = np.frombuffer(bytes(ev.frame.convert(rtc.VideoBufferType.RGBA).data), dtype=np.uint8).reshape(ev.frame.height, ev.frame.width, 4)[::4, ::4, :3].mean(axis=2)
                    lower = g[int(g.shape[0] * 0.55) : int(g.shape[0] * 0.8), int(g.shape[1] * 0.3) : int(g.shape[1] * 0.7)]  # around the mouth
                    prev = audio.get("prev")
                    if prev is not None and prev.shape == lower.shape:
                        m = float(abs(lower - prev).mean())
                        audio["moves"] = audio.get("moves", 0) + (1 if m > 1.5 else 0)
                        audio.setdefault("motion", []).append((time.time(), m))
                    audio["prev"] = lower
                    if audio["video"] in (30, 130):  # keep two pictures, one idle and one while the reply is spoken
                        audio.setdefault("pictures", []).append(ev.frame.convert(rtc.VideoBufferType.RGBA))

            asyncio.create_task(count_video())

    audio["joined_at"] = time.time()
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
            print(f"{i:2}. [{time.time() - t_start:4.0f}s] {text!r:36} -> {res['reply']['text'][:110]!r}  state={res['view']['state']}  answer {time.time() - ended:.1f}s")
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
    ap.add_argument("--tail", type=float, default=6.0, help="seconds to keep listening after the answer (a slower voice, such as Gemini for Hindi, needs more)")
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
        audio["answered"] = answered
        res = data["result"]
        print(f"heard: {[e[len('aiva.caption:'):] for e in extra if e.startswith('aiva.caption')][-2:]}")
        print(f"language events: {[e for e in extra if e.startswith('aiva.language')]}")
        print(f"state: {res['view']['state']}   chips: {[c['label'] + ': ' + c['value'] for c in res['view']['chips']]}")
        print(f"reply: {res['reply']['text']!r}   (agent speaks it: {data['spoken']})")
        print(f"cards: {[c['title'] for c in res['view']['cards']]}")
        print(f"answer arrived {answered - ended:.1f} s after the words ended (spoke for {spoke_for:.1f} s)")
        if data["spoken"]:
            await asyncio.sleep(args.tail)
            print(f"agent audio frames: {audio['n']}  (audio comes from: {audio.get('audio_from')}); loudest {audio.get('rms_max', 0):.0f}, loud frames {audio.get('loud', 0)}")
            if audio.get("first_video"):
                first_sound = next((tt for tt, x in audio.get("env", []) if tt >= audio.get("answered", 0) and x > 300), None)
                print(f"timing: the first picture came {audio['first_video'] - audio['joined_at']:.1f} s after joining; first sound {'%.1f' % (first_sound - audio['answered']) if first_sound else 'never'} s after the reply was decided")
            print(lip_sync_report(audio.get("env", []), audio.get("motion", []), audio.get("answered", 0.0)))
            print(f"mouth-region changes between video frames: {audio.get('moves', 0)} of {audio.get('video', 0)}")
        if audio.get("video_from"):
            for i, pic in enumerate(audio.get("pictures", [])):
                from PIL import Image

                Image.frombytes("RGBA", (pic.width, pic.height), bytes(pic.data)).save(os.path.join(os.environ.get("E2E_PICTURES", "."), f"e2e_picture{i}.png"))
            print(f"avatar video: {audio.get('video', 0)} frames at {audio.get('video_size')} from {audio['video_from']!r}, attributes {audio['video_attrs']}")
        else:
            print("avatar video: none (the kiosk keeps its drawn face)")
        await room.disconnect()
        return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
