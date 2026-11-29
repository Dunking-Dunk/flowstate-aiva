"""A test customer. Joins a real LiveKit room the way the kiosk does, speaks a sentence, and checks what comes back.

  python tools/e2e_room.py --say "two tickets to Central"               (English, spoken by a Deepgram voice)
  python tools/e2e_room.py --wav hinglish.wav --lang hinglish           (any 16 kHz mono WAV)

Needs the app running (ENGINE_URL), the agent running, and DEEPGRAM_API_KEY only for --say. Prints no keys.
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


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--say", help="English text, spoken by a Deepgram voice")
    ap.add_argument("--wav", help="a 16 kHz mono WAV to speak instead")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--engine", default=os.environ.get("ENGINE_URL", "http://localhost:3000"))
    ap.add_argument("--wait", type=float, default=25.0, help="seconds to wait for the answer")
    ap.add_argument("--session", default=f"e2e_{int(time.time())}")
    args = ap.parse_args()

    async with aiohttp.ClientSession() as http:
        if args.wav:
            pcm = pcm_from_wav(open(args.wav, "rb").read())
        elif args.say:
            pcm = pcm_from_wav(await deepgram_say(http, args.say))
        else:
            print("give --say or --wav")
            return 2

        # 1. a token, the way the kiosk asks for one
        for attempt in range(12):
            async with http.post(f"{args.engine}/api/livekit-token", json={"sessionId": args.session, "lang": args.lang}) as r:
                body = await r.json()
                if r.status == 200:
                    break
                print(f"token refused ({r.status}): {body.get('error')}  (attempt {attempt + 1})")
                if body.get("error") != "agent_not_running":
                    return 1
                await asyncio.sleep(5)
        else:
            print("the agent never reported in")
            return 1
        print(f"room: {body['room']}")

        # 2. join and listen for what the agent publishes
        room = rtc.Room()
        turns: asyncio.Queue = asyncio.Queue()
        captions: list[str] = []
        states: list[str] = []
        audio_frames = {"n": 0, "first": None}

        async def reader(r: rtc.TextStreamReader, who: str) -> None:
            data = json.loads(await r.read_all())
            if r.info.topic == "aiva.turn":
                await turns.put(data)
            elif r.info.topic == "aiva.caption":
                captions.append(data["text"] + (" [final]" if data["final"] else ""))
            elif r.info.topic == "aiva.status":
                states.append(data["state"])

        for topic in ("aiva.turn", "aiva.caption", "aiva.status"):
            room.register_text_stream_handler(topic, lambda r, who: asyncio.create_task(reader(r, who)))

        @room.on("track_subscribed")
        def _track(track: rtc.Track, pub, participant) -> None:  # noqa: ANN001
            if track.kind == rtc.TrackKind.KIND_AUDIO:
                async def count() -> None:
                    async for _ in rtc.AudioStream(track):
                        audio_frames["n"] += 1
                        audio_frames["first"] = audio_frames["first"] or time.time()

                asyncio.create_task(count())

        await room.connect(body["url"], body["token"])
        source = rtc.AudioSource(SAMPLE_RATE, 1)
        track = rtc.LocalAudioTrack.create_audio_track("mic", source)
        await room.local_participant.publish_track(track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
        await asyncio.sleep(3)  # let the agent join and start listening

        # 3. speak the sentence in real time, then a little silence so the turn ends
        frame_len = SAMPLE_RATE // 100  # 10 ms
        pcm += b"\x00\x00" * SAMPLE_RATE * 2  # two seconds of silence after the words
        t0 = time.time()
        for i in range(0, len(pcm), frame_len * 2):
            chunk = pcm[i : i + frame_len * 2]
            if len(chunk) < frame_len * 2:
                chunk += b"\x00" * (frame_len * 2 - len(chunk))
            await source.capture_frame(rtc.AudioFrame(chunk, SAMPLE_RATE, 1, frame_len))
            await asyncio.sleep(0.01)
        spoke_for = time.time() - t0
        end_of_speech = time.time() - 2.0

        # 4. wait for the brain's answer to arrive
        try:
            data = await asyncio.wait_for(turns.get(), timeout=args.wait)
        except asyncio.TimeoutError:
            print("NO ANSWER within", args.wait, "s")
            print("captions heard:", captions)
            await room.disconnect()
            return 1
        answered = time.time()
        res = data["result"]
        print(f"heard (captions): {captions[-3:]}")
        print(f"state: {res['view']['state']}   chips: {[c['label'] + ': ' + c['value'] for c in res['view']['chips']]}")
        print(f"reply: {res['reply']['text']!r}   (agent speaks it: {data['spoken']})")
        print(f"cards: {[c['title'] for c in res['view']['cards']]}")
        print(f"answer arrived {answered - end_of_speech:.1f} s after the words ended (spoke for {spoke_for:.1f} s)")
        if data["spoken"]:
            await asyncio.sleep(6)
            first = audio_frames["first"]
            print(f"agent audio frames: {audio_frames['n']}" + (f", first {first - end_of_speech:.1f} s after the words ended" if first else ""))
        print(f"agent states: {states}")
        await room.disconnect()
        return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
