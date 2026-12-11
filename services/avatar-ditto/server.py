"""The Ditto face: a drop-in alternative to the MuseTalk renderer. It answers the four calls `services/agent/photoreal.py` makes
(/offer, /humanaudio, /is_speaking, /interrupt_talk) and returns video and audio over WebRTC, so the agent needs no change.

How it keeps up: Ditto draws about 20 frames a second on an RTX 4070, so only every second frame is drawn (12.5 a second), which leaves
room to spare. Ditto needs a whole sentence of audio: the voice is collected until it pauses, then rendered while it plays.
Sound and mouth cannot drift: the audio track is the clock, and it waits (sends quiet) if a picture is not drawn yet.
"""
from __future__ import annotations

import asyncio
import io
import logging
import math
import os
import queue
import sys
import threading
import time
import uuid
import wave
from collections import deque
from fractions import Fraction

import librosa
import numpy as np
from aiohttp import web
from aiortc import MediaStreamTrack, RTCPeerConnection, RTCSessionDescription
from av import AudioFrame, VideoFrame

CODE = os.environ.get("DITTO_CODE", "/opt/ditto")
CKPT = os.environ.get("DITTO_CHECKPOINTS", "/checkpoints")
FACE = os.environ.get("DITTO_FACE", "/face/face_square.png")
STEPS = int(os.environ.get("DITTO_STEPS", "10"))  # diffusion steps for the motion: more is no slower to the eye, but starts later
PORT = int(os.environ.get("PORT", "8010"))
sys.path.insert(0, CODE)
from stream_pipeline_offline import StreamSDK  # noqa: E402

log = logging.getLogger("aiva.ditto")

RATE = 24000  # the agent's voice
SKIP = 2  # draw every second frame
FPS = 25 / SKIP  # drawn frames per second of speech
CHUNK = RATE // 50  # 20 ms of audio
GAP_S = 0.35  # the voice paused this long: the sentence is complete, draw it
START_FRAMES = 3  # drawn before playback starts, to ride out an uneven frame


class Utterance:
    def __init__(self, pcm: bytes) -> None:
        self.audio = np.frombuffer(pcm, dtype=np.int16)
        self.frames: list = []
        self.done = False
        self.cancelled = threading.Event()
        self.pos = 0  # samples already sent


class Ditto(StreamSDK):
    """The offline pipeline, drawing every SKIP-th frame and handing pictures to a callback instead of a video file."""

    sink = None
    cancelled = None  # set on an interruption: the rest of the sentence is let through without being drawn

    def _warp_f3d_worker(self):
        n = -1
        while not self.stop_event.is_set():
            try:
                item = self.warp_f3d_queue.get(timeout=1)
            except queue.Empty:
                continue
            if item is None:
                self.decode_f3d_queue.put(None)
                break
            n += 1
            # (not stop_event: the pipeline's last put would block for ever on a full queue)
            if n % SKIP or self.cancelled.is_set():
                continue
            frame_idx, x_s, x_d = item
            self.decode_f3d_queue.put([frame_idx, self.warp_f3d(self.source_info["f_s_lst"][frame_idx], x_s, x_d)])

    def _writer_worker(self):
        while not self.stop_event.is_set():
            try:
                item = self.writer_queue.get(timeout=1)
            except queue.Empty:
                continue
            if item is None:
                break
            self.sink(item)


class Renderer:
    """One model on one GPU, so one sentence is drawn at a time."""

    def __init__(self) -> None:
        self.ready = False
        self.idle: list = []
        self.jobs: queue.Queue = queue.Queue()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        began = time.time()
        sdk = Ditto(f"{CKPT}/ditto_cfg/v0.4_hubert_cfg_trt.pkl", f"{CKPT}/ditto_trt_Ampere_Plus")
        # a few seconds of silence give the face something alive to do between sentences
        quiet = Utterance(bytes(RATE * 2 * 4))
        self._draw(sdk, quiet)
        self.idle = quiet.frames + quiet.frames[-2:0:-1]  # there and back, so the loop has no jump
        self.ready = True
        log.info("ready after %.0f s: %d idle frames, size %s", time.time() - began, len(self.idle), self.idle[0].shape)
        while True:
            u = self.jobs.get()
            try:
                if not u.cancelled.is_set():
                    self._draw(sdk, u)
            except Exception:  # noqa: BLE001 - one bad sentence must not stop the face
                log.exception("could not draw a sentence")
            finally:
                u.done = True

    def _draw(self, sdk: Ditto, u: Utterance) -> None:
        began = time.time()
        audio = librosa.resample(u.audio.astype(np.float32) / 32768.0, orig_sr=RATE, target_sr=16000)
        audio = np.pad(audio, (0, max(0, 8000 - len(audio))))  # the model needs at least half a second

        def sink(rgb):
            if not u.frames:
                log.info("first picture %.2f s after the sentence was complete", time.time() - began)
            u.frames.append(rgb)

        sdk.sink, sdk.cancelled = sink, u.cancelled
        sdk.setup(FACE, "/tmp/unused.mp4", sampling_timesteps=STEPS)
        sdk.setup_Nd(N_d=math.ceil(len(audio) / 16000 * 25))
        sdk.audio2motion_queue.put(sdk.wav2feat.wav2feat(audio))
        sdk.close()
        log.info("drew %d frames for %.1f s of voice in %.1f s", len(u.frames), len(u.audio) / RATE, time.time() - began)


class Session:
    def __init__(self, renderer: Renderer) -> None:
        self.renderer = renderer
        self.pending = bytearray()
        self.last_upload = 0.0
        self.playlist: deque[Utterance] = deque()
        self.idle_at = 0
        self.builder = asyncio.ensure_future(self._build())

    def add(self, pcm: bytes) -> None:
        self.pending += pcm
        self.last_upload = time.monotonic()

    async def _build(self) -> None:
        while True:
            await asyncio.sleep(0.05)
            if self.pending and time.monotonic() - self.last_upload >= GAP_S:
                u = Utterance(bytes(self.pending))
                self.pending.clear()
                self.playlist.append(u)
                self.renderer.jobs.put(u)

    def interrupt(self) -> None:
        self.pending.clear()
        for u in self.playlist:
            u.cancelled.set()
        self.playlist.clear()

    @property
    def speaking(self) -> bool:
        return bool(self.pending or self.playlist)

    def next_audio(self) -> np.ndarray:
        """20 ms of voice, or quiet while there is nothing to say or its picture is not drawn yet."""
        while self.playlist:
            u = self.playlist[0]
            if u.pos >= len(u.audio) or (u.done and not u.frames):
                self.playlist.popleft()
                continue
            if u.pos == 0 and not u.done and len(u.frames) < START_FRAMES:
                break
            if int(u.pos / RATE * FPS) >= len(u.frames) and not u.done:
                break
            part = u.audio[u.pos : u.pos + CHUNK]
            u.pos += CHUNK
            return np.pad(part, (0, CHUNK - len(part)))
        return np.zeros(CHUNK, dtype=np.int16)

    def picture(self) -> np.ndarray:
        u = self.playlist[0] if self.playlist else None
        if u is not None and u.pos > 0 and u.frames:
            return u.frames[min(int(u.pos / RATE * FPS), len(u.frames) - 1)]
        self.idle_at += 1
        return self.renderer.idle[(self.idle_at // SKIP) % len(self.renderer.idle)]


class Paced(MediaStreamTrack):
    """A track that hands out one frame per `step` ticks of `rate`, on the wall clock."""

    def __init__(self, rate: int, step: int) -> None:
        super().__init__()
        self.rate, self.step, self.began, self.ts = rate, step, None, 0

    async def tick(self) -> None:
        if self.began is None:
            self.began = time.monotonic()
            return
        self.ts += self.step
        await asyncio.sleep(max(0.0, self.began + self.ts / self.rate - time.monotonic()))


class Voice(Paced):
    kind = "audio"

    def __init__(self, session: Session) -> None:
        super().__init__(RATE, CHUNK)
        self.session = session

    async def recv(self) -> AudioFrame:
        await self.tick()
        frame = AudioFrame(format="s16", layout="mono", samples=CHUNK)
        frame.planes[0].update(self.session.next_audio().astype(np.int16).tobytes())
        frame.sample_rate, frame.pts, frame.time_base = RATE, self.ts, Fraction(1, RATE)
        return frame


class Face(Paced):
    kind = "video"

    def __init__(self, session: Session) -> None:
        super().__init__(90000, 3600)  # 25 a second
        self.session = session

    async def recv(self) -> VideoFrame:
        await self.tick()
        frame = VideoFrame.from_ndarray(self.session.picture(), format="rgb24")
        frame.pts, frame.time_base = self.ts, Fraction(1, 90000)
        return frame


def create_app(renderer: Renderer) -> web.Application:
    sessions: dict[str, Session] = {}
    peers: dict[str, RTCPeerConnection] = {}

    async def drop(sid: str) -> None:
        session, pc = sessions.pop(sid, None), peers.pop(sid, None)
        if session:
            session.interrupt()
            session.builder.cancel()
        if pc:
            await pc.close()

    async def offer(request: web.Request) -> web.Response:
        if not renderer.ready:
            return web.json_response({"code": -1, "msg": "the model is still loading"})
        body = await request.json()
        sid, pc = uuid.uuid4().hex[:12], RTCPeerConnection()
        session = sessions[sid] = Session(renderer)
        peers[sid] = pc

        @pc.on("connectionstatechange")
        async def changed() -> None:
            if pc.connectionState in ("failed", "closed"):
                await drop(sid)

        await pc.setRemoteDescription(RTCSessionDescription(sdp=body["sdp"], type=body["type"]))
        pc.addTrack(Voice(session))
        pc.addTrack(Face(session))
        await pc.setLocalDescription(await pc.createAnswer())
        log.info("session %s joined", sid)
        return web.json_response({"sdp": pc.localDescription.sdp, "type": pc.localDescription.type, "sessionid": sid})

    async def humanaudio(request: web.Request) -> web.Response:
        form = await request.post()
        session = sessions.get(str(form.get("sessionid")))
        if session is None:
            return web.json_response({"code": -1, "msg": "no such session"})
        with wave.open(io.BytesIO(form["file"].file.read()), "rb") as w:
            if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
                return web.json_response({"code": -1, "msg": "expected 16-bit mono audio at 24 kHz"})
            session.add(w.readframes(w.getnframes()))
        return web.json_response({"code": 0, "msg": "ok"})

    async def is_speaking(request: web.Request) -> web.Response:
        session = sessions.get(str((await request.json()).get("sessionid")))
        return web.json_response({"code": 0, "data": bool(session and session.speaking)})

    async def interrupt(request: web.Request) -> web.Response:
        session = sessions.get(str((await request.json()).get("sessionid")))
        if session:
            session.interrupt()
        return web.json_response({"code": 0, "msg": "ok"})

    async def health(_: web.Request) -> web.Response:
        return web.json_response({"ready": renderer.ready, "sessions": len(sessions)})

    app = web.Application(client_max_size=16 * 1024 * 1024)
    app.add_routes([web.post("/offer", offer), web.post("/humanaudio", humanaudio), web.post("/is_speaking", is_speaking),
                    web.post("/interrupt_talk", interrupt), web.get("/health", health)])
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    web.run_app(create_app(Renderer()), port=PORT)
