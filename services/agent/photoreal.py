"""The photoreal face (Part 4, step two): a `VideoGenerator` that hands the voice to a LiveTalking/MuseTalk renderer and returns its video.

  agent voice (24 kHz) ──push_audio──▶ [buffer until the sentence ends] ──POST /humanaudio──▶ renderer (GPU)
  kiosk ◀── runner ◀── this generator ◀── the renderer's WebRTC video + the SAME audio it lip-synced (so sound and mouth cannot drift)

Safe by design: if the renderer is not there, or stops answering, the generator switches to the drawn face (`avatar.FaceGenerator`) for
the rest of the session. The conversation never waits for a face.

Cost to know: LiveTalking takes a whole audio file, so a sentence is buffered until the voice finishes producing it (usually well under a
second for these short replies), then the renderer needs about 0.7 s to start. The first mouth movement is about 1 to 1.5 s after the
reply is decided.
"""
from __future__ import annotations

import asyncio
import io
import logging
import time
import wave
from collections import deque

import aiohttp
from livekit import rtc
from livekit.agents.voice.avatar import AudioSegmentEnd, AvatarOptions, VideoGenerator

from avatar import FaceGenerator

log = logging.getLogger("aiva.photoreal")

CONNECT_TIMEOUT_S = 12.0
FRAME_TIMEOUT_S = 3.0  # no video from the renderer for this long: fall back to the drawn face
SPEECH_START_TIMEOUT_S = 8.0  # an uploaded sentence that never starts playing is dropped, so the agent is not left waiting
SPEAKING_POLL_S = 0.1
END_TAIL_S = 0.35  # the renderer says "done" a little before the last sound has left the pipe: keep forwarding audio this long


def wav_bytes(pcm: bytes, rate: int, channels: int) -> bytes:
    """16-bit PCM as a WAV file, which is what the renderer's /humanaudio takes."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class PhotorealFaceGenerator(VideoGenerator):
    def __init__(self, options: AvatarOptions, renderer_url: str, avatar_id: str) -> None:
        self._o = options
        self._url = renderer_url.rstrip("/")
        self._avatar = avatar_id
        self._fallback = FaceGenerator(options)
        self._use_fallback = False
        self._pc = None
        self._sid: str | None = None
        self._http: aiohttp.ClientSession | None = None
        self._video: asyncio.Queue = asyncio.Queue(maxsize=8)  # newest frames win: a slow consumer must not build a delay
        self._audio: deque = deque(maxlen=400)
        self._resampler = None
        self._pcm = bytearray()
        self._pending_end: AudioSegmentEnd | None = None
        self._uploaded_at = 0.0
        self._heard_speech = False
        self._speaking = False
        self._finished_at: float | None = None
        self._tasks: list[asyncio.Task] = []
        self.frames_out = 0

    # --- start / stop -----------------------------------------------------------------------------
    @property
    def using_fallback(self) -> bool:
        return self._use_fallback

    async def connect(self) -> bool:
        """Joins the renderer. False (and the drawn face) if it cannot."""
        try:
            return await asyncio.wait_for(self._connect(), CONNECT_TIMEOUT_S)
        except Exception as e:  # noqa: BLE001 - any failure means the drawn face
            log.warning("photoreal renderer unavailable (%s): using the drawn face", e)
            await self.aclose()
            self._use_fallback = True
            return False

    async def _connect(self) -> bool:
        from aiortc import RTCPeerConnection, RTCSessionDescription

        self._http = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15))
        pc = RTCPeerConnection()
        self._pc = pc
        pc.addTransceiver("video", direction="recvonly")
        pc.addTransceiver("audio", direction="recvonly")
        pc.createDataChannel("aiva")

        @pc.on("track")
        def _on_track(track) -> None:  # noqa: ANN001
            self._tasks.append(asyncio.ensure_future(self._read(track)))

        await pc.setLocalDescription(await pc.createOffer())
        async with self._http.post(
            f"{self._url}/offer", json={"sdp": pc.localDescription.sdp, "type": pc.localDescription.type, "avatar": self._avatar}
        ) as r:
            ans = await r.json()
        if "sdp" not in ans:
            raise RuntimeError(ans.get("msg", "the renderer refused the session"))
        await pc.setRemoteDescription(RTCSessionDescription(sdp=ans["sdp"], type=ans["type"]))
        self._sid = ans["sessionid"]
        # wait for the first picture, so "started" means a face is really coming
        frame = await self._video.get()
        self._video.put_nowait(frame)
        self._tasks.append(asyncio.ensure_future(self._poll_speaking()))
        log.info("photoreal renderer connected, session %s", self._sid)
        return True

    async def aclose(self) -> None:
        for t in self._tasks:
            t.cancel()
        self._tasks.clear()
        if self._pc is not None:
            try:
                await self._pc.close()
            except Exception:  # noqa: BLE001
                pass
            self._pc = None
        if self._http is not None:
            await self._http.close()
            self._http = None

    # --- reading the renderer's media ---------------------------------------------------------------
    async def _read(self, track) -> None:  # noqa: ANN001
        import av

        try:
            while True:
                frame = await track.recv()
                if track.kind == "video":
                    if self._video.full():
                        self._video.get_nowait()
                    self._video.put_nowait(frame)
                else:
                    if self._resampler is None:
                        self._resampler = av.AudioResampler(format="s16", layout="mono", rate=self._o.audio_sample_rate)
                    for f in self._resampler.resample(frame):
                        self._audio.append(f.to_ndarray().tobytes())
        except Exception:  # noqa: BLE001 - the track ended: the video loop notices the silence and falls back
            return

    async def _poll_speaking(self) -> None:
        while True:
            await asyncio.sleep(SPEAKING_POLL_S)
            if self._http is None or self._sid is None:
                return
            try:
                async with self._http.post(f"{self._url}/is_speaking", json={"sessionid": self._sid}) as r:
                    body = await r.json()
                self._speaking = bool(body.get("data"))
            except Exception:  # noqa: BLE001
                continue

    async def _post_json(self, path: str, body: dict) -> None:
        if self._http is None:
            return
        try:
            async with self._http.post(f"{self._url}{path}", json=body) as r:
                await r.read()
        except Exception as e:  # noqa: BLE001
            log.debug("%s failed: %s", path, e)

    # --- the VideoGenerator contract -----------------------------------------------------------------
    async def push_audio(self, frame: rtc.AudioFrame | AudioSegmentEnd) -> None:
        if self._use_fallback:
            await self._fallback.push_audio(frame)
            return
        if isinstance(frame, AudioSegmentEnd):
            await self._send_sentence(frame)
        else:
            self._pcm += bytes(frame.data)

    async def _send_sentence(self, end: AudioSegmentEnd) -> None:
        pcm, self._pcm = bytes(self._pcm), bytearray()
        if not pcm:  # nothing to say: report the end on the next frame
            self._pending_end = end
            self._uploaded_at = time.monotonic()
            self._heard_speech = True
            return
        try:
            assert self._http is not None and self._sid is not None
            form = aiohttp.FormData()
            form.add_field("sessionid", self._sid)
            form.add_field("file", wav_bytes(pcm, self._o.audio_sample_rate, self._o.audio_channels), filename="say.wav", content_type="audio/wav")
            async with self._http.post(f"{self._url}/humanaudio", data=form) as r:
                body = await r.json()
            if body.get("code") != 0:
                raise RuntimeError(body.get("msg", "upload refused"))
        except Exception as e:  # noqa: BLE001
            log.warning("could not hand the sentence to the renderer (%s): drawn face from now on", e)
            self._use_fallback = True
            await self._fallback.push_audio(rtc.AudioFrame(pcm, self._o.audio_sample_rate, self._o.audio_channels, len(pcm) // (2 * self._o.audio_channels)))
            await self._fallback.push_audio(end)
            return
        self._pending_end = end
        self._uploaded_at = time.monotonic()
        self._heard_speech = False
        self._finished_at = None
        self._audio.clear()  # silence from before this sentence

    def clear_buffer(self) -> None:
        """The customer interrupted."""
        self._pcm.clear()
        self._pending_end = None
        self._audio.clear()
        if self._use_fallback:
            self._fallback.clear_buffer()
        else:
            asyncio.ensure_future(self._post_json("/interrupt_talk", {"sessionid": self._sid}))

    async def __aiter__(self):
        while True:
            if self._use_fallback:
                async for item in self._fallback:
                    yield item
                return
            try:
                av_frame = await asyncio.wait_for(self._video.get(), FRAME_TIMEOUT_S)
            except asyncio.TimeoutError:
                log.warning("the renderer stopped sending video: drawn face from now on")
                self._use_fallback = True
                if self._pending_end is not None:  # the agent is waiting for this sentence to finish: do not leave it waiting
                    end, self._pending_end = self._pending_end, None
                    await self._fallback.push_audio(end)
                continue

            w, h = self._o.video_width, self._o.video_height
            rgba = av_frame.reformat(width=w, height=h, format="rgba").to_ndarray().tobytes()
            yield rtc.VideoFrame(w, h, rtc.VideoBufferType.RGBA, rgba)
            self.frames_out += 1

            # The renderer's own audio for this stretch of picture: only while a sentence is being played (it sends quiet the rest of the time).
            if self._pending_end is not None or self._speaking:
                while self._audio:
                    pcm = self._audio.popleft()
                    n = len(pcm) // (2 * self._o.audio_channels)
                    if n:
                        yield rtc.AudioFrame(pcm, self._o.audio_sample_rate, self._o.audio_channels, n)
            else:
                self._audio.clear()

            if self._pending_end is not None:
                if self._speaking:
                    self._heard_speech = True
                elapsed = time.monotonic() - self._uploaded_at
                if self._heard_speech and not self._speaking and self._finished_at is None:
                    self._finished_at = time.monotonic()
                elif self._speaking:
                    self._finished_at = None
                finished = self._finished_at is not None and time.monotonic() - self._finished_at >= END_TAIL_S
                never_started = not self._heard_speech and elapsed > SPEECH_START_TIMEOUT_S
                if finished or never_started:
                    self._finished_at = None
                    end, self._pending_end = self._pending_end, None
                    yield end
