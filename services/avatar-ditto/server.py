"""The Ditto face: a drop-in alternative to the MuseTalk renderer. It answers the four calls `services/agent/photoreal.py` makes
(/offer, /humanaudio, /is_speaking, /interrupt_talk, and /end_talk when a reply is complete) and returns video and audio over WebRTC.

How it keeps up: Ditto draws about 20 frames a second on an RTX 4070, so only every second frame is drawn (12.5 a second), which leaves
room to spare. Ditto draws a piece of audio at a time, so a reply's voice is cut into pieces at pauses between words (chunking.py): the first is short
and is drawn as soon as it has arrived, the next ones are drawn while the earlier ones play. Playing a piece starts only when the drawing is far enough
ahead that it will not be caught up with, so a piece is never broken in the middle, and the pieces follow each other without a gap.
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

import cv2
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
SIZE = int(os.environ.get("DITTO_SIZE", "512"))  # the size the agent publishes: larger pictures only cost encoding time
sys.path.insert(0, CODE)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from stream_pipeline_offline import StreamSDK  # noqa: E402
import chunking  # noqa: E402

log = logging.getLogger("aiva.ditto")

RATE = 24000  # the agent's voice
SKIP = 2  # draw every second frame
FPS = 25 / SKIP  # drawn frames per second of speech
CHUNK = RATE // 50  # 20 ms of audio
GAP_S = 2.0  # only if /end_talk never comes. Pieces arrive about 0.6 s apart, so a short gap would cut a reply into fragments
FADE = 8  # pictures (a third of a second) from the end of a reply back to the still face
START_FRAMES = 6  # drawn before the drawing speed is judged
HEADROOM = 1.25  # the drawing must be this much further ahead than strictly needed
# The sound takes longer through WebRTC than the picture (measured: the lips ran 130 ms ahead), so the picture is held back.
PICTURE_DELAY = int(float(os.environ.get("DITTO_PICTURE_DELAY_MS", "100")) / 1000 * RATE)
IDLE_S = float(os.environ.get("DITTO_IDLE_S", "6"))  # seconds of silence drawn once at start-up and looped while nobody is being spoken to (blinks, a little head sway); 0 = one still picture
IDLE_DEBUG = os.environ.get("DITTO_IDLE_DEBUG", "/tmp/idle_sheet.png")  # a file name: the idle pictures are saved there as one contact sheet, to check the mouth stays shut
POLL_LIMIT_S = 10.0  # the agent asks ten times a second while it is there; a silent session is dropped, so it stops costing CPU


class Utterance:
    def __init__(self, pcm: bytes) -> None:
        self.audio = np.frombuffer(pcm, dtype=np.int16)
        self.frames: list = []
        self.done = False
        self.cancelled = threading.Event()
        self.pos = 0  # samples already sent
        self.expected = math.ceil(len(self.audio) / RATE * FPS)  # pictures this will take
        self.first_at = 0.0  # when the first picture was drawn
        self.waited = 0  # samples of quiet sent in the middle, waiting for a picture

    def can_start(self) -> bool:
        """Enough is drawn that the rest will be ready before it is needed, at the speed seen so far."""
        n = len(self.frames)
        if self.done:
            return True
        if n < START_FRAMES:
            return False
        speed = (n - 1) / max(time.monotonic() - self.first_at, 1e-3)  # pictures a second
        return (self.expected - n) / speed * HEADROOM <= self.expected / FPS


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
        self.idle: np.ndarray | None = None
        self.idle_frames: list = []  # the looped silence (see _run)
        self.jobs: queue.Queue = queue.Queue()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        began = time.time()
        sdk = Ditto(f"{CKPT}/ditto_cfg/v0.4_hubert_cfg_trt.pkl", f"{CKPT}/ditto_trt_Ampere_Plus")
        # Between replies the face is a still picture: movement with no voice looks like talking to itself.
        quiet = Utterance(bytes(int(RATE * max(IDLE_S, 2.0)) * 2))
        self._draw(sdk, quiet)
        self.idle = quiet.frames[0]
        # Silence drawn by Ditto still blinks and sways a little: looped back and forth it is a face that is simply there. (With IDLE_S 0 it is one still picture.)
        self.idle_frames = quiet.frames if IDLE_S > 0 and len(quiet.frames) > 3 else [self.idle]
        if IDLE_DEBUG:
            step = max(1, len(quiet.frames) // 12)
            cv2.imwrite(IDLE_DEBUG, cv2.cvtColor(np.concatenate([cv2.resize(f, (256, 256)) for f in quiet.frames[::step][:12]], axis=1), cv2.COLOR_RGB2BGR))
        self.ready = True
        log.info("ready after %.0f s, size %s", time.time() - began, self.idle.shape)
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
                u.first_at = time.monotonic()
                log.info("first picture %.2f s after the sentence was complete", time.time() - began)
            u.frames.append(cv2.resize(rgb, (SIZE, SIZE), interpolation=cv2.INTER_AREA))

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
        self.cut_any = False  # a piece of this reply has been handed to the renderer already
        self.last_upload = 0.0
        self.playlist: deque[Utterance] = deque()
        self.last: np.ndarray | None = None  # the picture on screen when a reply ended, faded into the still one
        self.fade = 0
        self.idle_tick = 0
        self.polled = time.monotonic()
        self.builder = asyncio.ensure_future(self._build())

    def add(self, pcm: bytes) -> None:
        self.pending += pcm
        self.last_upload = time.monotonic()
        self._cut()

    def _send(self, pcm: bytes) -> None:
        u = Utterance(pcm)
        self.playlist.append(u)
        self.renderer.jobs.put(u)
        self.cut_any = True

    def _cut(self, final: bool = False) -> None:
        """Hand the renderer every piece of the waiting voice that is ready to be drawn."""
        while self.pending:
            audio = np.frombuffer(bytes(self.pending), dtype=np.int16)
            at = chunking.find_cut(audio, RATE, first=not self.cut_any, final=final)
            if at is None or at <= 0 or at >= len(audio):
                break
            self._send(audio[:at].tobytes())
            del self.pending[: at * 2]
        if final and self.pending:
            self._send(bytes(self.pending))
            self.pending.clear()

    def end(self) -> None:
        """The reply is complete: draw what is left of it."""
        self._cut(final=True)
        self.cut_any = False

    async def _build(self) -> None:
        while True:
            await asyncio.sleep(0.1)
            if self.pending and time.monotonic() - self.last_upload >= GAP_S:
                self.end()

    def interrupt(self) -> None:
        self.pending.clear()
        self.cut_any = False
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
                if u.waited:
                    log.warning("a reply paused %.1f s in the middle: drawing fell behind", u.waited / RATE)
                self.playlist.popleft()
                continue
            if u.pos == 0 and not u.can_start():
                break
            if int(u.pos / RATE * FPS) >= len(u.frames) and not u.done:
                u.waited += CHUNK
                break
            part = u.audio[u.pos : u.pos + CHUNK]
            u.pos += CHUNK
            return np.pad(part, (0, CHUNK - len(part)))
        return np.zeros(CHUNK, dtype=np.int16)

    def picture(self) -> np.ndarray:
        u = self.playlist[0] if self.playlist else None
        if u is not None and u.pos > 0 and u.frames:
            self.last = u.frames[min(int(max(0, u.pos - PICTURE_DELAY) / RATE * FPS), len(u.frames) - 1)]
            self.fade = FADE
            return self.last
        if u is not None and self.last is not None and self.fade == FADE:
            return self.last  # the next piece of the same reply is being drawn: keep the face as it was for those few milliseconds
        idle = self.idle_now()
        if self.fade and self.last is not None:  # no snap from the last word back to the idle face
            self.fade -= 1
            return cv2.addWeighted(self.last, self.fade / FADE, idle, 1 - self.fade / FADE, 0)
        return idle

    def idle_now(self) -> np.ndarray:
        """The face while nobody is being spoken to: the drawn silence played forwards and then backwards, so it never jumps, one picture per two ticks like speech."""
        frames = self.renderer.idle_frames
        n = len(frames)
        if n < 2:
            return self.renderer.idle
        self.idle_tick += 1
        k = (self.idle_tick // 2) % (2 * n - 2)
        return frames[k if k < n else 2 * n - 2 - k]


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

    async def reap(app: web.Application) -> None:
        while True:
            await asyncio.sleep(2)
            for sid in [k for k, v in sessions.items() if time.monotonic() - v.polled > POLL_LIMIT_S]:
                log.info("session %s is gone", sid)
                await drop(sid)

    async def background(app: web.Application):
        task = asyncio.ensure_future(reap(app))
        yield
        task.cancel()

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
        if session:
            session.polled = time.monotonic()
        return web.json_response({"code": 0, "data": bool(session and session.speaking)})

    async def end_talk(request: web.Request) -> web.Response:
        session = sessions.get(str((await request.json()).get("sessionid")))
        if session:
            session.end()
        return web.json_response({"code": 0, "msg": "ok"})

    async def interrupt(request: web.Request) -> web.Response:
        session = sessions.get(str((await request.json()).get("sessionid")))
        if session:
            session.interrupt()
        return web.json_response({"code": 0, "msg": "ok"})

    async def health(_: web.Request) -> web.Response:
        return web.json_response({"ready": renderer.ready, "sessions": len(sessions)})

    app = web.Application(client_max_size=16 * 1024 * 1024)
    app.add_routes([web.post("/offer", offer), web.post("/humanaudio", humanaudio), web.post("/is_speaking", is_speaking),
                    web.post("/interrupt_talk", interrupt), web.post("/end_talk", end_talk), web.get("/health", health)])
    app.cleanup_ctx.append(background)
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    web.run_app(create_app(Renderer()), port=PORT)
