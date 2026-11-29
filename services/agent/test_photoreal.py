"""Checks of the photoreal bridge that need no GPU and no renderer: run with `python test_photoreal.py`."""
import asyncio
import io
import wave

from livekit import rtc
from livekit.agents.voice.avatar import AudioSegmentEnd, AvatarOptions

import avatar
import photoreal

OPTS = AvatarOptions(video_width=avatar.WIDTH, video_height=avatar.HEIGHT, video_fps=avatar.FPS, audio_sample_rate=avatar.SAMPLE_RATE, audio_channels=1)


def test_wav_has_the_right_header_and_samples():
    pcm = b"\x01\x00" * 2400
    data = photoreal.wav_bytes(pcm, 24000, 1)
    with wave.open(io.BytesIO(data)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (24000, 1, 2)
        assert w.readframes(w.getnframes()) == pcm


def test_no_renderer_means_the_drawn_face_not_a_failure():
    async def go():
        gen = photoreal.PhotorealFaceGenerator(OPTS, "http://127.0.0.1:9", "aiva_face")  # nothing listens on port 9
        ok = await gen.connect()
        assert ok is False and gen.using_fallback
        # speech still plays, through the drawn face, and its end is reported (the agent waits for that)
        n = int(avatar.SAMPLE_RATE * 0.3)
        await gen.push_audio(rtc.AudioFrame(b"\x10\x27" * n, avatar.SAMPLE_RATE, 1, n))
        await gen.push_audio(AudioSegmentEnd())
        got = {"video": 0, "audio": 0, "end": 0}

        async def run():
            async for item in gen:
                if isinstance(item, rtc.VideoFrame):
                    got["video"] += 1
                elif isinstance(item, rtc.AudioFrame):
                    got["audio"] += 1
                elif isinstance(item, AudioSegmentEnd):
                    got["end"] += 1

        task = asyncio.create_task(run())
        await asyncio.sleep(1.0)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        return got

    got = asyncio.run(go())
    assert got["video"] > 10 and got["audio"] > 0 and got["end"] == 1, got


def test_make_generator_without_a_url_is_the_drawn_face(monkeypatch=None):
    import os

    os.environ.pop("AVATAR_RENDERER_URL", None)
    gen = asyncio.run(avatar.make_generator(OPTS))
    assert isinstance(gen, avatar.FaceGenerator)


def test_make_generator_with_a_dead_url_is_the_drawn_face():
    import os

    os.environ["AVATAR_RENDERER_URL"] = "http://127.0.0.1:9"
    try:
        gen = asyncio.run(avatar.make_generator(OPTS))
    finally:
        os.environ.pop("AVATAR_RENDERER_URL", None)
    assert isinstance(gen, avatar.FaceGenerator)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
