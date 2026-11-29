"""Checks of the stand-in avatar's face generator, without LiveKit's network: run with `python test_avatar.py`."""
import array
import asyncio
import math
import time

from livekit import rtc
from livekit.agents.voice.avatar import AudioSegmentEnd, AvatarOptions

import avatar

OPTS = AvatarOptions(video_width=avatar.WIDTH, video_height=avatar.HEIGHT, video_fps=avatar.FPS, audio_sample_rate=avatar.SAMPLE_RATE, audio_channels=1)
SPF = int(avatar.SAMPLE_RATE / avatar.FPS)  # audio samples per video frame


def tone(seconds: float, loud: bool = True) -> rtc.AudioFrame:
    n = int(avatar.SAMPLE_RATE * seconds)
    amp = 12000 if loud else 0
    pcm = array.array("h", (int(amp * math.sin(2 * math.pi * 220 * i / avatar.SAMPLE_RATE)) for i in range(n)))
    return rtc.AudioFrame(pcm.tobytes(), avatar.SAMPLE_RATE, 1, n)


async def take(gen, seconds: float):
    """Collects what the generator yields for a while: (video frames, audio frames, segment ends)."""
    out = {"video": [], "audio": [], "end": []}

    async def run():
        async for item in gen:
            if isinstance(item, rtc.VideoFrame):
                out["video"].append(item)
            elif isinstance(item, rtc.AudioFrame):
                out["audio"].append(item)
            elif isinstance(item, AudioSegmentEnd):
                out["end"].append(item)

    task = asyncio.create_task(run())
    await asyncio.sleep(seconds)
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
    return out


def test_mouth_follows_the_loudness():
    assert avatar.mouth_openness(b"") == 0.0
    assert avatar.mouth_openness(b"\x00\x00" * 480) == 0.0
    loud = array.array("h", [12000, -12000] * 240).tobytes()
    assert avatar.mouth_openness(loud) == 1.0
    quiet = array.array("h", [400, -400] * 240).tobytes()
    assert 0.0 < avatar.mouth_openness(quiet) < 0.2


def test_idle_face_is_video_only_at_real_time_pace():
    async def go():
        gen = avatar.FaceGenerator(OPTS)
        t0 = time.monotonic()
        out = await take(gen, 1.0)
        return out, time.monotonic() - t0

    out, took = asyncio.run(go())
    assert not out["audio"] and not out["end"]
    assert 20 <= len(out["video"]) <= 30, f"expected about {avatar.FPS} frames a second, got {len(out['video'])}"
    f = out["video"][0]
    assert (f.width, f.height) == (avatar.WIDTH, avatar.HEIGHT)
    assert took < 1.5


def test_speech_is_played_back_in_step_with_moving_video_and_ends_cleanly():
    async def go():
        gen = avatar.FaceGenerator(OPTS)
        await gen.push_audio(tone(0.5))
        await gen.push_audio(AudioSegmentEnd())
        out = await take(gen, 1.2)
        return gen, out

    gen, out = asyncio.run(go())
    spoken = sum(a.samples_per_channel for a in out["audio"])
    assert abs(spoken - avatar.SAMPLE_RATE * 0.5) <= SPF, f"played {spoken} samples, expected about {avatar.SAMPLE_RATE // 2}"
    assert len(out["end"]) == 1, "the end of the segment must be reported once, so the agent knows playback finished"
    # the mouth opened while the voice played: frames differ
    assert len({hash(bytes(v.data)) for v in out["video"][:14]}) > 3  # the mouth is low in the picture: compare whole frames


def test_interrupting_stops_the_voice_at_once():
    async def go():
        gen = avatar.FaceGenerator(OPTS)
        await gen.push_audio(tone(3.0))
        task = asyncio.create_task(take(gen, 1.0))
        await asyncio.sleep(0.3)
        gen.clear_buffer()
        return await task

    out = asyncio.run(go())
    spoken = sum(a.samples_per_channel for a in out["audio"])
    assert spoken < avatar.SAMPLE_RATE * 0.8, f"kept talking after the interruption: {spoken} samples"


def test_quiet_audio_keeps_the_mouth_closed():
    async def go():
        gen = avatar.FaceGenerator(OPTS)
        await gen.push_audio(tone(0.4, loud=False))
        out = await take(gen, 0.6)
        return gen, out

    gen, out = asyncio.run(go())
    assert gen._mouth < 0.04


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
