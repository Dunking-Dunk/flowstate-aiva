"""Plays the crowd-noise clips (scripts/crowd_make.py) into the REAL voice pipeline as a kiosk microphone and scores what the agent made of them.

Each clip gets its own room, like a customer walking up: token -> LiveKit room -> the agent's voice detector, Sarvam speech-to-text and turn taking -> answer.
The audio goes straight into the room, so the browser's own echo and noise suppression is NOT in front of it: these are the numbers for the server side alone.

Per clip it records what the agent heard (the captions), when each turn closed and how many turns it made. Scores:
  WER        word errors against the sentence the customer said (lower is better)
  one turn   the customer's sentence became exactly one turn (the goal); more is a split sentence or a bystander's words, none is a turn that never closed
  closed in  seconds from the end of the customer's speech to the turn
  bystanders only: any turn at all is an answer to somebody who was not talking to AIVA

Run inside the agent container (`make crowd`):
  python /tmp/crowd_bench.py run --clips /tmp/mix --out /tmp/crowd.json [--only noise,babble,clean,bystander] [--limit N] [--workers 4]
and anywhere (needs only the JSON):
  python scripts/crowd_bench.py report data/bench/crowd-baseline.json [--compare data/bench/crowd-after.json]
"""
import argparse
import asyncio
import json
import os
import re
import statistics
import sys
import time
import unicodedata
import uuid
import wave
from pathlib import Path

SETTLE_S = 2.0  # after a turn closes, wait this long for a second one (a split sentence)
TOKEN_EVERY_S = 3.5  # the app allows 20 room tokens a minute for one client: ask for one at most this often, whatever the number of workers
GIVE_UP_S = 7.0  # after the customer stops, wait this long for any turn before calling it "never closed"
NUMBERS = {"one": "1", "two": "2", "three": "3", "दो": "2", "तीन": "3", "ரெண்டு": "2", "இரண்டு": "2", "மூன்று": "3"}


def words(text: str) -> list[str]:
    """Lower case, punctuation removed (not the vowel signs of Hindi and Tamil), number words as digits."""
    kept = "".join(" " if unicodedata.category(c)[0] in "PS" else c for c in text.lower())
    return [NUMBERS.get(w, w) for w in kept.split()]


def wer(ref: str, hyp: str) -> float:
    r, h = words(ref), words(hyp)
    if not r:
        return 0.0
    d = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        prev, d[0] = d[0], i
        for j, hw in enumerate(h, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (rw != hw))
    return d[len(h)] / len(r)


_token_gate = {"next": 0.0}


async def token_slot() -> None:
    """One token request at a time, spaced out (the app's limiter stays as it is)."""
    now = time.monotonic()
    wait = max(0.0, _token_gate["next"] - now)
    _token_gate["next"] = max(now, _token_gate["next"]) + TOKEN_EVERY_S
    await asyncio.sleep(wait)


class Listener:
    """One room: the clip goes in as the microphone, captions and turns come out."""

    def __init__(self, engine: str, lang: str) -> None:
        from livekit import rtc

        self.rtc, self.engine, self.lang = rtc, engine, lang
        self.room = rtc.Room()
        self.captions: list[tuple[float, str, bool]] = []
        self.turns: list[tuple[float, str]] = []
        self.state = ""
        self.ready = asyncio.Event()
        self.t0 = 0.0

    async def join(self) -> None:
        import aiohttp

        rtc = self.rtc
        async with aiohttp.ClientSession() as http:
            for _ in range(4):
                await token_slot()
                async with http.post(f"{self.engine}/api/livekit-token", json={"sessionId": "s_" + uuid.uuid4().hex[:8], "lang": self.lang}) as r:
                    if r.status == 429:  # still too fast: wait for the minute to turn
                        await asyncio.sleep(20)
                        continue
                    if r.status != 200:
                        raise RuntimeError(f"the app refused a room: {r.status} {await r.text()}")
                    creds = await r.json()
                    break
            else:
                raise RuntimeError("the app kept saying slow_down")
        agent_here = asyncio.Event()

        @self.room.on("participant_connected")
        def _joined(p) -> None:  # noqa: ANN001
            if p.identity.startswith("agent-"):
                agent_here.set()

        def on(topic, fn) -> None:  # noqa: ANN001
            async def read(reader, who) -> None:  # noqa: ANN001
                try:
                    fn(json.loads(await reader.read_all()))
                except Exception:  # noqa: BLE001 - one odd message must not stop a clip
                    pass

            self.room.register_text_stream_handler(topic, lambda r, w: asyncio.create_task(read(r, w)))

        def caption(b: dict) -> None:
            self.captions.append((time.perf_counter() - self.t0, b.get("text", ""), bool(b.get("final"))))

        def turn(b: dict) -> None:
            self.turns.append((time.perf_counter() - self.t0, (b.get("result", {}).get("reply", {}) or {}).get("text", "")[:80]))

        def status(b: dict) -> None:
            self.state = b.get("state", "")
            self.ready.set()

        on("aiva.caption", caption)
        on("aiva.turn", turn)
        on("aiva.status", status)
        await self.room.connect(creds["url"], creds["token"])
        if any(p.identity.startswith("agent-") for p in self.room.remote_participants.values()):
            agent_here.set()
        await asyncio.wait_for(agent_here.wait(), 30)
        await asyncio.wait_for(self.ready.wait(), 30)

    async def play(self, samples: bytes, rate: int) -> None:
        """Feed the clip in real time as the microphone, then keep listening until the turn has closed (or has plainly never will)."""
        rtc = self.rtc
        for _ in range(60):  # let the agent finish its own greeting first, like a customer waiting for "Listening"
            if "listening" in self.state:
                break
            await asyncio.sleep(0.25)
        source = rtc.AudioSource(rate, 1)
        track = rtc.LocalAudioTrack.create_audio_track("mic", source)
        await self.room.local_participant.publish_track(track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
        await asyncio.sleep(0.5)
        chunk = rate // 100  # 10 ms
        self.t0 = time.perf_counter()
        for i in range(len(samples) // 2 // chunk):
            frame = rtc.AudioFrame(samples[i * chunk * 2 : (i + 1) * chunk * 2], rate, 1, chunk)
            await source.capture_frame(frame)
            ahead = self.t0 + (i + 1) * 0.01 - time.perf_counter()
            if ahead > 0.2:
                await asyncio.sleep(ahead - 0.2)
        await source.wait_for_playout()
        ended = time.perf_counter() - self.t0
        deadline = time.perf_counter() + GIVE_UP_S
        while time.perf_counter() < deadline:
            await asyncio.sleep(0.25)
            if self.turns and time.perf_counter() - self.t0 - self.turns[-1][0] > SETTLE_S:
                break
        self.ended = ended

    async def leave(self) -> None:
        await self.room.disconnect()


def read_wav(path: Path) -> tuple[bytes, int]:
    with wave.open(str(path), "rb") as w:
        return w.readframes(w.getnframes()), w.getframerate()


async def run_clip(engine: str, clips: Path, m: dict) -> dict:
    lang = m["lang"] or "en"
    row = {k: m.get(k) for k in ("name", "scenario", "place", "snr", "sentence", "lang", "text", "speech_start", "speech_end", "level_db")}
    for attempt in range(2):
        who = Listener(engine, lang)
        try:
            await who.join()
            data, rate = read_wav(clips / f"{m['name']}.wav")
            await who.play(data, rate)
            heard = " ".join(t for _, t, final in who.captions if final).strip() or " ".join(t for _, t, _ in who.captions[-1:])
            row.update(
                heard=heard,
                turns=len(who.turns),
                turn_at=[round(t, 2) for t, _ in who.turns],
                replies=[r for _, r in who.turns],
                closed_in=round(who.turns[0][0] - (m["speech_end"] or 0), 2) if who.turns and m.get("speech_end") else None,
            )
            if m["text"]:
                row["wer"] = round(wer(m["text"], heard), 3)
            return row
        except Exception as e:  # noqa: BLE001 - a lost room is retried once, then reported
            row["error"] = f"{type(e).__name__}: {e}"[:120]
        finally:
            try:
                await who.leave()
            except Exception:  # noqa: BLE001
                pass
    return row


async def run(args: argparse.Namespace) -> None:
    clips = Path(args.clips)
    manifest = json.loads((clips / "manifest.json").read_text(encoding="utf-8"))
    only = set(args.only.split(","))
    picked = [m for m in manifest if m["scenario"] in only and (not args.names or re.search(args.names, m["name"]))]
    if args.limit:
        picked = picked[: args.limit]
    out_path = Path(args.out)
    done = {r["name"]: r for r in json.loads(out_path.read_text(encoding="utf-8"))} if out_path.exists() and args.resume else {}
    todo = [m for m in picked if m["name"] not in done]
    print(f"{len(todo)} clips to play ({len(done)} already done), {args.workers} at a time", file=sys.stderr, flush=True)
    queue: asyncio.Queue = asyncio.Queue()
    for m in todo:
        queue.put_nowait(m)
    rows = list(done.values())

    async def worker() -> None:
        while not queue.empty():
            m = queue.get_nowait()
            row = await run_clip(args.engine, clips, m)
            rows.append(row)
            out_path.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
            flag = row.get("error") or f"turns {row.get('turns')} wer {row.get('wer')}"
            print(f"  {len(rows):3d}/{len(picked)}  {m['name']:34s} {flag}", file=sys.stderr, flush=True)

    await asyncio.gather(*[worker() for _ in range(args.workers)])


def cell(rows: list[dict]) -> dict:
    ok = [r for r in rows if not r.get("error")]
    with_text = [r for r in ok if "wer" in r]
    closed = [r["closed_in"] for r in ok if r.get("closed_in") is not None]
    return {
        "n": len(rows),
        "errors": len(rows) - len(ok),
        "wer": statistics.median(r["wer"] for r in with_text) if with_text else None,  # the median: one badly mispronounced sentence must not hide the other nine
        "exact": sum(1 for r in with_text if r["wer"] == 0) / len(with_text) if with_text else None,
        "extra": sum(1 for r in with_text if len(words(r["heard"])) - len(words(r["text"])) >= 3) / len(with_text) if with_text else None,
        "one": sum(1 for r in ok if r["turns"] == 1) / len(ok) if ok else None,
        "none": sum(1 for r in ok if r["turns"] == 0) / len(ok) if ok else None,
        "split": sum(1 for r in ok if r["turns"] > 1) / len(ok) if ok else None,
        "closed_p50": statistics.median(closed) if closed else None,
        "any_turn": sum(1 for r in ok if r["turns"] > 0) / len(ok) if ok else None,
    }


def pc(x: float | None) -> str:
    return "  -" if x is None else f"{round(x * 100):3d}%"


def report(args: argparse.Namespace) -> None:
    rows = json.loads(Path(args.file).read_text(encoding="utf-8"))
    before = {(r["name"]): r for r in json.loads(Path(args.compare).read_text(encoding="utf-8"))} if args.compare else {}

    def groups(rs: list[dict]) -> dict:
        g: dict = {}
        for r in rs:
            if r["scenario"] == "bystander":
                key = ("bystander", f"{r['level_db']} dBFS", "")
            elif r["scenario"] == "clean":
                key = ("clean", "-", "")
            else:
                key = (r["scenario"], r["place"], r["snr"])
            g.setdefault(key, []).append(r)
        return g

    print(f"{'condition':34s} {'n':>3s} {'WER':>5s} {'exact':>6s} {'+3 words':>9s} {'one turn':>9s} {'split':>6s} {'no turn':>8s} {'closed in (s)':>14s}")
    for key, rs in sorted(groups(rows).items(), key=lambda kv: (kv[0][0], str(kv[0][1]), -(kv[0][2] if isinstance(kv[0][2], int) else 0))):
        c = cell(rs)
        label = f"{key[0]} {key[1]} {'' if key[2] == '' else str(key[2]) + ' dB'}".strip()
        if key[0] == "bystander":
            print(f"{label:34s} {c['n']:3d}   answered a bystander in {pc(c['any_turn'])} of clips")
            continue
        w = "  -  " if c["wer"] is None else f"{c['wer'] * 100:4.0f}%"
        cl = "-" if c["closed_p50"] is None else f"{c['closed_p50']:.1f}"
        print(f"{label:34s} {c['n']:3d} {w:>5s} {pc(c['exact']):>6s} {pc(c['extra']):>9s} {pc(c['one']):>9s} {pc(c['split']):>6s} {pc(c['none']):>8s} {cl:>14s}" + (f"   ({c['errors']} failed)" if c["errors"] else ""))
    print("\nWER = word errors against what the customer said. one turn = the sentence became exactly one turn. Audio went in without the browser's own noise suppression.")


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--clips", default="/tmp/mix")
    r.add_argument("--out", default="/tmp/crowd.json")
    r.add_argument("--only", default="clean,noise,babble,bystander")
    r.add_argument("--names", default="", help="only clips whose name matches this regular expression, e.g. '(PCAFETER|PRESTO)_(5|0)_|babble|bystander|clean'")
    r.add_argument("--limit", type=int, default=0)
    r.add_argument("--workers", type=int, default=4)
    r.add_argument("--resume", action="store_true")
    r.add_argument("--engine", default=os.environ.get("ENGINE_URL", "http://app:3000"))
    p = sub.add_parser("report")
    p.add_argument("file")
    p.add_argument("--compare")
    args = ap.parse_args()
    if args.cmd == "run":
        asyncio.run(run(args))
    else:
        report(args)


if __name__ == "__main__":
    main()
