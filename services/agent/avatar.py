"""Avatar worker (Part 4, step one): the talking face, through LiveKit's own avatar protocol.

How it works (the same protocol the avatar vendors use):
  1. the agent stops publishing its own audio and streams it to a second participant, the avatar worker, with
     `DataStreamAudioOutput`;
  2. the worker joins the same room as a participant of kind "agent" with the attribute `lk.publish_on_behalf` = the agent's identity,
     which is how the kiosk finds its tracks;
  3. the worker's `VideoGenerator` turns that audio into video frames and the `AvatarRunner` publishes audio and video in sync.

`FaceGenerator` is a STAND-IN: a drawn face whose mouth opens with the loudness of the voice. It proves the whole road (worker, sync,
interruptions, kiosk video, fallback) with no GPU and no downloads. A photoreal renderer (MuseTalk through LiveTalking) replaces only this
class: it receives the same audio frames and returns video frames. Nothing else changes.
"""
from __future__ import annotations

import array
import asyncio
import logging
import math
import os
import time
from collections import deque

from livekit import api, rtc
from livekit.agents import AgentSession, JobContext
from livekit.agents.voice.avatar import (
    AudioSegmentEnd,
    AvatarOptions,
    AvatarRunner,
    DataStreamAudioOutput,
    DataStreamAudioReceiver,
    VideoGenerator,
)

log = logging.getLogger("aiva.avatar")

AVATAR_IDENTITY = "aiva-avatar"
WIDTH, HEIGHT, FPS = 512, 512, 25
SAMPLE_RATE, CHANNELS = 24000, 1  # what the agent's voices produce


def mouth_openness(pcm: bytes) -> float:
    """0 (closed) to 1 (wide open) from the loudness of one slice of 16-bit audio."""
    if len(pcm) < 2:
        return 0.0
    samples = array.array("h")
    samples.frombytes(pcm[: len(pcm) - (len(pcm) % 2)])
    if not samples:
        return 0.0
    rms = math.sqrt(sum(s * s for s in samples) / len(samples))
    return min(1.0, rms / 5000.0)


class FaceGenerator(VideoGenerator):
    """Draws a face and opens its mouth with the audio it is given. Real time: one video frame every 1/FPS second."""

    def __init__(self, options: AvatarOptions) -> None:
        self._o = options
        self._queue: deque[rtc.AudioFrame | AudioSegmentEnd] = deque()
        self._wake = asyncio.Event()
        self._cleared = False
        self._mouth = 0.0
        self._base = None  # the still part of the face, drawn once
        self.frames_out = 0

    # --- the VideoGenerator contract -------------------------------------------------------------
    async def push_audio(self, frame: rtc.AudioFrame | AudioSegmentEnd) -> None:
        self._queue.append(frame)
        self._wake.set()

    def clear_buffer(self) -> None:
        """The customer interrupted: drop what has not been played, at once."""
        self._queue.clear()
        self._cleared = True

    async def __aiter__(self):
        spf = int(self._o.audio_sample_rate / self._o.video_fps)  # audio samples per video frame
        want = spf * 2 * self._o.audio_channels  # bytes
        buf = bytearray()
        pending_end: AudioSegmentEnd | None = None
        started = time.monotonic()
        tick = 0
        while True:
            if self._cleared:
                buf.clear()
                pending_end = None
                self._cleared = False
            while self._queue:
                item = self._queue.popleft()
                if isinstance(item, AudioSegmentEnd):
                    pending_end = item
                else:
                    buf += bytes(item.data)

            chunk = b""
            if len(buf) >= want or (pending_end is not None and buf):
                chunk = bytes(buf[:want])
                del buf[:want]
                chunk += b"\x00" * (want - len(chunk))  # a short last slice is padded with quiet

            target = mouth_openness(chunk) if chunk else 0.0
            self._mouth = 0.55 * self._mouth + 0.45 * target  # a little smoothing, so the mouth does not flutter
            yield self._frame(tick)
            if chunk:
                yield rtc.AudioFrame(chunk, self._o.audio_sample_rate, self._o.audio_channels, spf)
            if pending_end is not None and not buf:
                yield pending_end
                pending_end = None

            tick += 1
            self.frames_out += 1
            # Pace at real time. If the machine fell behind, do not sleep: catch up.
            delay = started + tick / self._o.video_fps - time.monotonic()
            await asyncio.sleep(max(0.0, delay))

    # --- drawing ---------------------------------------------------------------------------------
    def _face(self):
        from PIL import Image, ImageDraw

        if self._base is None:
            img = Image.new("RGBA", (self._o.video_width, self._o.video_height), (243, 244, 246, 255))
            d = ImageDraw.Draw(img)
            w, h = img.size
            cx, cy, r = w // 2, int(h * 0.46), int(w * 0.27)  # smaller than the frame: the kiosk crops video to fill its portrait frame
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(239, 246, 255, 255), outline=(37, 99, 235, 255), width=8)
            self._base = img
        return self._base

    def _frame(self, tick: int) -> rtc.VideoFrame:
        from PIL import ImageDraw

        img = self._face().copy()
        d = ImageDraw.Draw(img)
        w, h = img.size
        cx, cy, r = w // 2, int(h * 0.46), int(w * 0.27)  # smaller than the frame: the kiosk crops video to fill its portrait frame
        blink = (tick % (FPS * 4)) < 3  # a blink every four seconds
        ex, ey, er = int(r * 0.42), int(cy - r * 0.18), int(r * 0.075)
        for sign in (-1, 1):
            x = cx + sign * ex
            if blink:
                d.line([x - er * 2, ey, x + er * 2, ey], fill=(17, 17, 17, 255), width=6)
            else:
                d.ellipse([x - er, ey - er, x + er, ey + er], fill=(17, 17, 17, 255))
        mw = int(r * 0.5)
        my = int(cy + r * 0.38)
        mh = int(6 + self._mouth * r * 0.42)
        if self._mouth < 0.04:
            d.line([cx - mw, my, cx + mw, my], fill=(17, 17, 17, 255), width=7)  # a closed, slightly smiling line
        else:
            d.ellipse([cx - mw, my - mh // 2, cx + mw, my + mh // 2], fill=(17, 17, 17, 255))
        return rtc.VideoFrame(w, h, rtc.VideoBufferType.RGBA, img.tobytes())


class AvatarHandle:
    """What the agent keeps, so it can stop the worker when the room closes."""

    def __init__(self, room: rtc.Room, runner: AvatarRunner, generator: VideoGenerator) -> None:
        self.room = room
        self.runner = runner
        self.generator = generator

    async def aclose(self) -> None:
        try:
            await self.runner.aclose()
        finally:
            close = getattr(self.generator, "aclose", None)
            if close is not None:
                await close()
            await self.room.disconnect()


async def make_generator(options: AvatarOptions) -> VideoGenerator:
    """The photoreal renderer if AVATAR_RENDERER_URL is set and answers, otherwise the drawn stand-in."""
    url = os.environ.get("AVATAR_RENDERER_URL", "").strip()
    if url:
        from photoreal import PhotorealFaceGenerator  # imported here: it needs aiortc, which the stand-in does not

        photoreal = PhotorealFaceGenerator(options, url, os.environ.get("AVATAR_ID", "aiva_face").strip() or "aiva_face")
        if await photoreal.connect():
            return photoreal
        log.warning("AVATAR_RENDERER_URL is set but the renderer did not answer: using the drawn face")
    return FaceGenerator(options)


async def start_avatar(ctx: JobContext, session: AgentSession) -> AvatarHandle | None:
    """Starts the worker in the customer's room and routes the agent's voice through it. Returns None if it cannot start,
    in which case the agent keeps speaking directly and the kiosk keeps its drawn face."""
    url = os.environ.get("LIVEKIT_URL", "").strip()
    key = os.environ.get("LIVEKIT_API_KEY", "").strip()
    secret = os.environ.get("LIVEKIT_API_SECRET", "").strip()
    if not (url and key and secret):
        return None
    try:
        token = (
            api.AccessToken(key, secret)
            .with_identity(AVATAR_IDENTITY)
            .with_name("AIVA avatar")
            .with_kind("agent")
            .with_grants(api.VideoGrants(room_join=True, room=ctx.room.name, can_publish=True, can_subscribe=True, can_publish_data=True))
            .with_attributes({"lk.publish_on_behalf": ctx.room.local_participant.identity})
            .to_jwt()
        )
        room = rtc.Room()
        await room.connect(url, token)
        options = AvatarOptions(video_width=WIDTH, video_height=HEIGHT, video_fps=FPS, audio_sample_rate=SAMPLE_RATE, audio_channels=CHANNELS)
        generator = await make_generator(options)
        runner = AvatarRunner(
            room,
            audio_recv=DataStreamAudioReceiver(room, sender_identity=ctx.room.local_participant.identity),
            video_gen=generator,
            options=options,
        )
        await runner.start()
        # From here the agent's voice goes to the worker, which plays it with the face. The worker waits for its first video frame
        # before it publishes, so the agent waits for the video track before it sends anything.
        session.output.audio = DataStreamAudioOutput(
            ctx.room, destination_identity=AVATAR_IDENTITY, wait_remote_track=rtc.TrackKind.KIND_VIDEO, wait_playback_start=True
        )
        handle = AvatarHandle(room, runner, generator)
        ctx.add_shutdown_callback(handle.aclose)
        log.info("avatar worker started in %s", ctx.room.name)
        return handle
    except Exception as e:  # never stop the conversation for a face
        log.warning("avatar worker could not start: %s", e)
        return None
