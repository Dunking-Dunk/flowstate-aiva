"""Replay harness: sends the labelled sentences of scripts/bench_cases.json through the REAL pipeline (token -> LiveKit room -> agent -> model -> engine -> voice),
the way the kiosk does, and times each one from the moment it is sent:

  first sound   until the agent's voice starts playing (the "one second" number)
  on screen     until the answer reaches the kiosk screen (aiva.turn)

and prints p50 / p95 per language. Run it after every change that touches speed; compare with the last run (--compare).

It needs the stack running with the live agent (`make up-voice`, or `docker compose --profile voice up -d`) and real keys, and it costs a little
(one model call and one voice answer per sentence: a full run of about 65 sentences is a few US cents). The sentences are typed, not spoken:
the speech-to-text step is not in these numbers (the agent logs "timing:" lines for it on real speech).

Run it inside the agent container, which has the room client and can reach the app:

  make replay                      (copies this file and the sentences into the agent container and runs it; add ARGS="--langs en --limit 5")

Options:  --langs en,hi,ta   --limit N (per language)   --real-only   --json (results as JSON on stdout, the table on stderr)
          --compare FILE (a previous --json run)   --max-p50 SECONDS (exit 1 if any language's first-sound p50 is slower)   --engine URL
"""
import argparse
import array
import asyncio
import json
import os
import statistics
import sys
import time
import uuid
from pathlib import Path

import aiohttp
from livekit import rtc

LOUD = 400  # a sample louder than this (out of 32767) counts as the voice, not line noise
QUIET_S = 1.5  # the voice has finished when it has been quiet this long
SOUND_WAIT_S = 8.0  # how long after the screen answer to wait for a first sound before calling the turn silent
TURN_TIMEOUT_S = 30.0
SEED = {"tickets": "One ticket to Guindy"}  # what a case with this context needs said before it (not timed)
LANG_OF = {"en": "en", "hi": "hi", "ta": "ta", "hinglish": "hinglish"}


def pct(values: list[float], p: float) -> float | None:
    if not values:
        return None
    v = sorted(values)
    return v[min(len(v) - 1, int(round(p * (len(v) - 1))))]


class Customer:
    """One kiosk visit: joins a room in one language and asks questions one after another."""

    def __init__(self, engine: str, lang: str) -> None:
        self.engine, self.lang = engine, lang
        self.room = rtc.Room()
        self.turns: asyncio.Queue = asyncio.Queue()
        self.last_loud = 0.0
        self.first_loud_after: dict[str, float] = {}
        self.mark = 0.0  # when the current question was sent
        self.heard = asyncio.Event()
        self.agent_here = asyncio.Event()
        self.ready = asyncio.Event()

    async def join(self) -> None:
        async with aiohttp.ClientSession() as http:
            async with http.post(f"{self.engine}/api/livekit-token", json={"sessionId": "s_" + uuid.uuid4().hex[:8], "lang": self.lang}) as r:
                if r.status != 200:
                    raise SystemExit(f"the app refused a room for {self.lang}: {r.status} {await r.text()}")
                creds = await r.json()
        room = self.room

        @room.on("participant_connected")
        def _joined(p) -> None:  # noqa: ANN001
            if p.identity.startswith("agent-"):
                self.agent_here.set()

        @room.on("track_subscribed")
        def _track(track, pub, p) -> None:  # noqa: ANN001
            if track.kind == rtc.TrackKind.KIND_AUDIO and p.identity.startswith("agent"):
                asyncio.create_task(self._listen(track))

        async def on_turn(reader, who) -> None:  # noqa: ANN001
            body = json.loads(await reader.read_all())
            await self.turns.put((time.perf_counter(), body))

        async def on_status(reader, who) -> None:  # noqa: ANN001
            await reader.read_all()
            self.ready.set()

        room.register_text_stream_handler("aiva.turn", lambda r, w: asyncio.create_task(on_turn(r, w)))
        room.register_text_stream_handler("aiva.status", lambda r, w: asyncio.create_task(on_status(r, w)))
        await room.connect(creds["url"], creds["token"])
        if any(p.identity.startswith("agent-") for p in room.remote_participants.values()):
            self.agent_here.set()
        await asyncio.wait_for(self.agent_here.wait(), 30)
        await asyncio.wait_for(self.ready.wait(), 30)  # the kiosk waits for this before it says "Listening"

    async def _listen(self, track) -> None:  # noqa: ANN001
        async for ev in rtc.AudioStream(track):
            samples = array.array("h", bytes(ev.frame.data))
            if samples and max(map(abs, samples[::8])) > LOUD:
                now = time.perf_counter()
                self.last_loud = now
                if self.mark and self.mark not in self.first_loud_after:
                    self.first_loud_after[self.mark] = now
                    self.heard.set()

    async def ask(self, text: str) -> dict:
        while not self.turns.empty():
            self.turns.get_nowait()
        self.heard.clear()
        self.mark = t0 = time.perf_counter()
        await self.room.local_participant.send_text(json.dumps({"source": "typed", "text": text, "lang": self.lang}), topic="aiva.input")
        try:
            at, body = await asyncio.wait_for(self.turns.get(), TURN_TIMEOUT_S)
        except asyncio.TimeoutError:
            return {"text": text, "error": "no answer"}
        spoken = bool(body.get("spoken"))
        if spoken:
            try:
                await asyncio.wait_for(self.heard.wait(), SOUND_WAIT_S)
            except asyncio.TimeoutError:
                pass
        sound = self.first_loud_after.get(t0)
        if sound:  # let the voice finish, so the next question does not overlap it
            deadline = time.perf_counter() + 25
            while time.perf_counter() < deadline and time.perf_counter() - self.last_loud < QUIET_S:
                await asyncio.sleep(0.2)
        return {
            "text": text,
            "screen_s": round(at - t0, 3),
            "sound_s": round(sound - t0, 3) if sound else None,
            "spoken": spoken,
            "reply": (body.get("result", {}).get("reply", {}) or {}).get("text", "")[:90],
        }

    async def leave(self) -> None:
        await self.room.disconnect()


def summarise(rows: list[dict]) -> dict:
    sound = [r["sound_s"] for r in rows if r.get("sound_s") is not None]
    screen = [r["screen_s"] for r in rows if r.get("screen_s") is not None]
    return {
        "n": len(rows),
        "errors": sum(1 for r in rows if r.get("error")),
        "silent": sum(1 for r in rows if r.get("spoken") and r.get("sound_s") is None),
        "sound_p50": pct(sound, 0.5), "sound_p95": pct(sound, 0.95),
        "screen_p50": pct(screen, 0.5), "screen_p95": pct(screen, 0.95),
        "under_1s": round(sum(1 for s in sound if s <= 1.0) / len(sound), 2) if sound else None,
    }


def fmt(x: float | None) -> str:
    return "  -  " if x is None else f"{x:5.2f}"


async def run(args: argparse.Namespace) -> dict:
    cases = json.loads(Path(args.cases).read_text(encoding="utf-8"))["cases"]
    langs = [x for x in args.langs.split(",") if x]
    out: dict = {"when": time.strftime("%Y-%m-%d %H:%M:%S"), "engine": args.engine, "langs": {}, "rows": []}
    for lang in langs:
        picked = [c for c in cases if LANG_OF.get(c["lang"]) == lang and (c.get("real") or not args.real_only)]
        if args.limit:
            picked = picked[: args.limit]
        if not picked:
            continue
        print(f"{lang}: {len(picked)} sentences ...", file=sys.stderr, flush=True)
        customer = Customer(args.engine, lang)
        await customer.join()
        rows = []
        for c in picked:
            seed = SEED.get(c.get("ctx", ""))
            if seed:
                await customer.ask(seed)
            row = await customer.ask(c["text"])
            row.update({"id": c["id"], "lang": lang})
            rows.append(row)
            print(f"  {c['id']:14s} sound {fmt(row.get('sound_s'))}  screen {fmt(row.get('screen_s'))}  {row.get('error', '')}", file=sys.stderr, flush=True)
        await customer.leave()
        out["langs"][lang] = summarise(rows)
        out["rows"] += rows
    out["all"] = summarise(out["rows"])
    return out


def report(out: dict, before: dict | None) -> None:
    w = sys.stderr
    print("\nlanguage     n  silent  first sound p50  p95   on screen p50  p95   within 1 s", file=w)
    for lang, s in {**out["langs"], "all": out["all"]}.items():
        line = f"{lang:9s} {s['n']:4d}  {s['silent']:5d}      {fmt(s['sound_p50'])}  {fmt(s['sound_p95'])}       {fmt(s['screen_p50'])}  {fmt(s['screen_p95'])}      "
        line += "  -" if s["under_1s"] is None else f"{int(s['under_1s'] * 100):3d}%"
        if before and lang in {**before.get("langs", {}), "all": before.get("all", {})}:
            old = {**before["langs"], "all": before["all"]}[lang]
            if old.get("sound_p50") is not None and s["sound_p50"] is not None:
                line += f"   (first sound p50 was {old['sound_p50']:.2f}, {s['sound_p50'] - old['sound_p50']:+.2f})"
        print(line, file=w)
    print("\nTyped sentences: speech recognition is not in these numbers. 'silent' = answered on screen but no voice was heard.", file=w)


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", default=str(Path(__file__).with_name("bench_cases.json")))
    ap.add_argument("--engine", default=os.environ.get("ENGINE_URL", "http://app:3000"))
    ap.add_argument("--langs", default="en,hi,ta")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--real-only", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--compare")
    ap.add_argument("--max-p50", type=float)
    args = ap.parse_args()
    before = json.loads(Path(args.compare).read_text(encoding="utf-8")) if args.compare else None
    out = await run(args)
    report(out, before)
    if args.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
    if args.max_p50 is not None:
        slow = [k for k, s in {**out["langs"]}.items() if s["sound_p50"] is not None and s["sound_p50"] > args.max_p50]
        if slow:
            print(f"too slow (first sound p50 over {args.max_p50} s): {', '.join(slow)}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
