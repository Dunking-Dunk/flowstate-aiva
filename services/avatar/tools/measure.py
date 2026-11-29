"""Measures the renderer from the inside: joins like a viewer, counts video frames, speaks, and times it.

Run inside the avatar container (aiortc is installed there):
  docker cp services/avatar/tools/measure.py aiva-avatar-test:/tmp/measure.py
  docker exec aiva-avatar-test python3 /tmp/measure.py "Hello, two tickets to Central please."
"""
from __future__ import annotations

import asyncio
import json
import sys
import time

import aiohttp
import numpy as np
from aiortc import RTCPeerConnection, RTCSessionDescription

BASE = "http://127.0.0.1:8010"
TEXT = sys.argv[1] if len(sys.argv) > 1 else "Hello. Welcome to the counter. How can I help you today?"


async def main() -> None:
    pc = RTCPeerConnection()
    pc.addTransceiver("video", direction="recvonly")
    pc.addTransceiver("audio", direction="recvonly")
    pc.createDataChannel("chat")
    frames: list[tuple[float, np.ndarray]] = []
    audio_frames = {"n": 0, "first": None}
    state: dict = {}
    shots: list = []

    @pc.on("track")
    def on_track(track):  # noqa: ANN001
        async def read_video():
            while True:
                f = await track.recv()
                img = f.to_ndarray(format="gray")
                frames.append((time.time(), img[::8, ::8].astype(np.int16)))
                if "say_at" in state and len(shots) < 3 and time.time() - state["say_at"] > 2.5 + 0.9 * len(shots):
                    shots.append(f.to_ndarray(format="rgb24"))

        async def read_audio():
            while True:
                f = await track.recv()
                a = f.to_ndarray().astype(np.float64)
                audio_frames["rms_max"] = max(audio_frames.get("rms_max", 0.0), float(np.sqrt((a * a).mean())))
                audio_frames["n"] += 1
                audio_frames["first"] = audio_frames["first"] or time.time()

        asyncio.ensure_future(read_video() if track.kind == "video" else read_audio())

    await pc.setLocalDescription(await pc.createOffer())
    async with aiohttp.ClientSession() as http:
        async with http.post(f"{BASE}/offer", json={"sdp": pc.localDescription.sdp, "type": pc.localDescription.type, "avatar": "aiva_face"}) as r:
            ans = await r.json()
        await pc.setRemoteDescription(RTCSessionDescription(sdp=ans["sdp"], type=ans["type"]))
        sid = ans["sessionid"]
        print("connected, session", sid)
        await asyncio.sleep(6)  # idle
        idle = [t for t, _ in frames]
        n_idle = len(idle)
        if n_idle > 5:
            print(f"idle: {n_idle} frames in 6 s ~ {(n_idle - 1) / (idle[-1] - idle[0]):.1f} fps, frame (subsampled) {frames[-1][1].shape}")
        else:
            print("idle: only", n_idle, "frames")

        t_say = time.time()
        state["say_at"] = t_say
        async with http.post(f"{BASE}/human", json={"sessionid": sid, "type": "echo", "text": TEXT, "interrupt": True}) as r:
            print("say:", r.status, (await r.text())[:120])
        await asyncio.sleep(14)

    after = [(t, im) for t, im in frames if t >= t_say]
    if len(after) > 5:
        ts = [t for t, _ in after]
        print(f"speaking window: {len(after)} frames in {ts[-1] - ts[0]:.1f} s ~ {(len(after) - 1) / (ts[-1] - ts[0]):.1f} fps")
        # motion between consecutive frames, to see when the mouth really moves
        motion = [float(np.abs(after[i][1] - after[i - 1][1]).mean()) for i in range(1, len(after))]
        moving = [i for i, m in enumerate(motion) if m > 0.35]
        if moving:
            print(f"first visible movement {after[moving[0] + 1][0] - t_say:.2f} s after the request; last {after[moving[-1] + 1][0] - t_say:.2f} s; {len(moving)} moving frames")
        else:
            print("no visible movement after the request (max motion %.2f)" % max(motion))
    print("audio frames:", audio_frames["n"], "loudest rms", round(audio_frames.get("rms_max", 0), 1), "first at", None if not audio_frames["first"] else f"{audio_frames['first'] - t_say:.2f} s")
    gaps = np.diff([t for t, _ in frames])
    print(f"longest gap between video frames: {gaps.max():.2f} s")
    from PIL import Image

    for i, s in enumerate(shots):
        Image.fromarray(s).save(f"/tmp/shot{i}.png")
    print("saved", len(shots), "frames of", shots[0].shape if shots else None)
    await pc.close()


asyncio.run(main())
