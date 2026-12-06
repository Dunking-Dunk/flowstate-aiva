#!/usr/bin/env python
"""Which model should lead the live assistant? Runs candidate models through OpenRouter on the Chennai Metro guide's REAL prompt and tools
(services/agent/shopper.py) with the labelled sentences in scripts/bench_cases.json, and reports for each model:

  * speed: time to the first useful word and to the full answer (p50 and p95)
  * accuracy: does it call the right tool with the right station, line, ticket kind and passenger count; does it invent a station id
  * the words call: after the tool result, how fast does it speak, and does the store's own guard (shopper.reply_ok) accept what it says
  * cost: what the calls cost, and a rough cost per conversation

Needs OPENROUTER_API_KEY (in the environment or in .env; it is never printed) and the agent's Python package aiohttp.
A hard spending cap (--cap, in US dollars) stops the run. Results go to data/bench/ (which git ignores).

  python scripts/bench_models.py --models google/gemini-3.1-flash-lite --limit 3 --runs 1 --phase2 0   # a tiny smoke test
  python scripts/bench_models.py                                                                        # the full run
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import http.client
import json
import os
import re
import statistics
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services" / "agent"))
sys.stdout.reconfigure(encoding="utf-8")

import metro as M  # noqa: E402
import role as R  # noqa: E402
import shopper  # noqa: E402

DEFAULT_MODELS = [
    "google/gemini-3.1-flash-lite",  # the model in use today
    "google/gemini-3.5-flash-lite",
    "anthropic/claude-haiku-5.5",
    "openai/gpt-4.1-mini",
    "openai/gpt-4.1-nano",
    "openai/gpt-5-mini",
    "deepseek/deepseek-v4-flash",
    "meta-llama/llama-4-scout",
    "mistralai/mistral-small-2603",
]
# Thinking costs seconds: ask for as little as each model allows.
EXTRA = {
    "google/gemini-3.1-flash-lite": {"reasoning": {"effort": "minimal"}},
    "google/gemini-3.5-flash-lite": {"reasoning": {"effort": "minimal"}},
    "openai/gpt-5-mini": {"reasoning": {"effort": "minimal"}},
    "deepseek/deepseek-v4-flash": {"reasoning": {"enabled": False}},
}
HERE = "central"
BASE = {"hinglish": "hi", "thanglish": "ta"}


def load_key() -> str:
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not key and (ROOT / ".env").exists():
        for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*OPENROUTER_API_KEY\s*=\s*(.*?)\s*$", line)
            if m:
                key = m.group(1).strip("\"'")
    return key


def to_openai(decl: dict) -> dict:
    def fix(x):
        if isinstance(x, dict):
            return {k: (v.lower() if k == "type" and isinstance(v, str) else fix(v)) for k, v in x.items()}
        if isinstance(x, list):
            return [fix(i) for i in x]
        return x

    params = fix(decl.get("parameters") or {"type": "object", "properties": {}})
    return {"type": "function", "function": {"name": decl["name"], "description": decl["description"], "parameters": params}}


class Spend:
    def __init__(self, cap: float) -> None:
        self.cap, self.total, self.lock = cap, 0.0, threading.Lock()

    def add(self, x: float) -> None:
        with self.lock:
            self.total += x

    @property
    def over(self) -> bool:
        return self.total >= self.cap


class Client:
    """One keep-alive connection to OpenRouter per thread."""

    def __init__(self, key: str) -> None:
        self.key, self.conn = key, None

    def _connect(self) -> None:
        self.conn = http.client.HTTPSConnection("openrouter.ai", timeout=40)

    def stream(self, body: dict) -> dict:
        """Send one streaming chat request. Returns timings and the parsed answer; never raises."""
        data = json.dumps(body).encode()
        headers = {"Authorization": f"Bearer {self.key}", "Content-Type": "application/json", "Accept": "text/event-stream", "X-Title": "AIVA model benchmark"}
        out = {"ok": False, "error": None, "ttft": None, "ttfa": None, "total": None, "text": "", "calls": [], "cost": 0.0, "provider": None, "status": None}
        for attempt in range(3):
            try:
                if self.conn is None:
                    self._connect()
                t0 = time.perf_counter()
                self.conn.request("POST", "/api/v1/chat/completions", body=data, headers=headers)
                resp = self.conn.getresponse()
                out["status"] = resp.status
                if resp.status != 200:
                    raw = resp.read().decode("utf-8", "replace")
                    try:
                        msg = json.loads(raw).get("error", {}).get("message", raw)
                    except Exception:  # noqa: BLE001
                        msg = raw
                    out["error"] = f"http {resp.status}: {str(msg)[:200]}"
                    if resp.status in (429, 502, 503) and attempt < 2:
                        time.sleep(2 + attempt * 2)
                        continue
                    return out
                calls: dict[int, dict] = {}
                while True:
                    line = resp.readline()
                    if not line:
                        break
                    line = line.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        ev = json.loads(payload)
                    except Exception:  # noqa: BLE001
                        continue
                    now = time.perf_counter() - t0
                    if ev.get("error"):
                        out["error"] = f"stream: {str(ev['error'])[:200]}"
                    out["provider"] = ev.get("provider") or out["provider"]
                    if ev.get("usage"):
                        out["cost"] = float(ev["usage"].get("cost") or 0.0)
                    for ch in ev.get("choices") or []:
                        d = ch.get("delta") or {}
                        has_reasoning = bool(d.get("reasoning") or d.get("reasoning_details"))
                        if (d.get("content") or d.get("tool_calls") or has_reasoning) and out["ttfa"] is None:
                            out["ttfa"] = now
                        if d.get("content"):
                            out["text"] += d["content"]
                            out["ttft"] = out["ttft"] if out["ttft"] is not None else now
                        for tc in d.get("tool_calls") or []:
                            c = calls.setdefault(tc.get("index", 0), {"id": None, "name": "", "arguments": ""})
                            c["id"] = tc.get("id") or c["id"]
                            f = tc.get("function") or {}
                            c["name"] += f.get("name") or ""
                            c["arguments"] += f.get("arguments") or ""
                            out["ttft"] = out["ttft"] if out["ttft"] is not None else now
                out["total"] = time.perf_counter() - t0
                try:
                    resp.read()  # finish the body, so the connection can be reused for the next call
                except Exception:  # noqa: BLE001
                    self.conn = None
                out["calls"] = [calls[i] for i in sorted(calls)]
                out["ok"] = out["error"] is None
                return out
            except Exception as e:  # noqa: BLE001 - network trouble: reconnect and try again
                out["error"] = f"{type(e).__name__}: {str(e)[:120]}"
                try:
                    self.conn.close()
                except Exception:  # noqa: BLE001
                    pass
                self.conn = None
                time.sleep(1)
        return out


def norm_args(raw: str) -> dict:
    try:
        v = json.loads(raw or "{}")
        return v if isinstance(v, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def check(case: dict, calls: list, metro: M.Metro) -> dict:
    exp = case["expect"]
    want = exp["tool"] if isinstance(exp["tool"], list) else [exp["tool"]]
    got_tool = calls[0]["name"] if calls else "none"
    args = norm_args(calls[0]["arguments"]) if calls else {}
    tool_ok = got_tool in want
    bad_id = False
    for k in ("destination", "station"):
        if k in args and isinstance(args[k], str) and metro.resolve(args[k])[0] is None and metro.resolve(args[k])[1] is None:
            bad_id = True
    if isinstance(args.get("place_ids"), list):
        bad_id = bad_id or any(p not in metro.places for p in args["place_ids"])
    args_ok = tool_ok
    if tool_ok:
        for k, v in (exp.get("args") or {}).items():
            g = args.get(k)
            if k in ("destination", "station"):
                args_ok = args_ok and isinstance(g, str) and metro.resolve(g)[0] == v
            elif k == "passengers":
                args_ok = args_ok and isinstance(g, (int, float)) and int(g) == v
            elif k == "search":
                args_ok = args_ok and isinstance(g, str) and v in g.lower()
            else:
                args_ok = args_ok and isinstance(g, str) and g.strip().lower() == v
    return {"got": got_tool, "tool_ok": tool_ok, "args_ok": args_ok, "bad_id": bad_id, "n_calls": len(calls)}


def build(case: dict, role: R.Role, metro: M.Metro) -> tuple[list, list]:
    lang = case["lang"]
    tools = shopper.MetroTools(metro, HERE, lang)
    system = tools.system(role, lang, R.style_block(role))
    if case.get("ctx") == "tickets":
        screen = {"state": "BROWSE", "details_given": {"To": "Guindy", "Passengers": "2 adults"}, "cards": [{"id": "single", "name": "Single journey", "price": 60}, {"id": "return", "name": "Return journey", "price": 120}], "cart": []}
        asked = "Which ticket would you like?"
    else:
        screen = {"state": "DISCOVER", "details_given": {}, "cards": [], "cart": []}
        asked = "Which station are you going to?"
    first = {"customer_said": case["text"][:300], "kiosk_just_asked": asked, "screen_now": screen, "earlier": []}
    msgs = [{"role": "system", "content": system}, {"role": "user", "content": json.dumps(first, ensure_ascii=False)}]
    return msgs, [to_openai(d) for d in tools.declarations]


def request_body(model: str, msgs: list, tools: list, tool_choice: str, dc_allow: bool, drop_extra: bool) -> dict:
    body = {
        "model": model, "messages": msgs, "tools": tools, "tool_choice": tool_choice, "stream": True, "temperature": 0.3, "max_tokens": 400,
        "usage": {"include": True}, "provider": {"sort": "latency", "data_collection": "allow" if dc_allow else "deny"},
    }
    if not drop_extra:
        body.update(EXTRA.get(model, {}))
    return body


def call(client: Client, model: str, msgs: list, tools: list, tool_choice: str, state: dict, spend: Spend) -> dict:
    """One call, with the two fallbacks a benchmark needs: a model with no provider that keeps no data, and a model that rejects the thinking switch."""
    r = client.stream(request_body(model, msgs, tools, tool_choice, state["dc_allow"], state["drop_extra"]))
    err = (r["error"] or "").lower()
    if not r["ok"] and ("data policy" in err or "no endpoints" in err or "data_collection" in err) and not state["dc_allow"]:
        state["dc_allow"] = True
        r = client.stream(request_body(model, msgs, tools, tool_choice, True, state["drop_extra"]))
    err = (r["error"] or "").lower()
    if not r["ok"] and r["status"] == 400 and ("reasoning" in err or "unsupported" in err or "parameter" in err) and not state["drop_extra"]:
        state["drop_extra"] = True
        r = client.stream(request_body(model, msgs, tools, tool_choice, state["dc_allow"], True))
    spend.add(r["cost"])
    return r


def run_model(model: str, cases: list, runs: int, phase2: int, key: str, spend: Spend, role: R.Role, metro: M.Metro) -> dict:
    client = Client(key)
    state = {"dc_allow": False, "drop_extra": False}
    res = {"model": model, "rows": [], "words": [], "errors": [], "dc_allow": False, "drop_extra": False, "providers": {}}
    for run in range(runs):
        for case in cases:
            if spend.over:
                res["errors"].append("stopped: spending cap reached")
                break
            msgs, tools = build(case, role, metro)
            r = call(client, model, msgs, tools, "auto", state, spend)
            if not r["ok"]:
                res["errors"].append(f"{case['id']}: {r['error']}")
                continue
            c = check(case, r["calls"], metro)
            res["rows"].append({"id": case["id"], "lang": case["lang"], "run": run, **c, "ttft": r["ttft"], "ttfa": r["ttfa"], "total": r["total"], "cost": r["cost"], "text": r["text"][:200]})
            if r["provider"]:
                res["providers"][r["provider"]] = res["providers"].get(r["provider"], 0) + 1
            if run == 0 and len(res["words"]) < phase2 and r["calls"] and r["calls"][0]["name"] in ("route_info", "nearest_station") and c["tool_ok"]:
                words = words_call(client, model, case, msgs, tools, r["calls"][0], state, spend, role, metro)
                if words:
                    res["words"].append(words)
    res["dc_allow"], res["drop_extra"] = state["dc_allow"], state["drop_extra"]
    return res


def words_call(client, model, case, msgs, tools, tc, state, spend, role, metro):
    args = norm_args(tc["arguments"])
    sid = metro.resolve(str(args.get("station", "")))[0]
    if not sid:
        return None
    lang = case["lang"]
    if tc["name"] == "route_info":
        text = metro.route_text(HERE, sid, lang)
    else:
        text = metro.nearest(str(args.get("place", "")), sid, args.get("distance") if args.get("distance") in ("near", "far", "none") else "far", HERE, lang)
    if not text:
        return None
    facts = {"ok": True, "store_says": text, "route_card_shown": True}
    m2 = msgs + [
        {"role": "assistant", "content": None, "tool_calls": [{"id": tc["id"] or "call_1", "type": "function", "function": {"name": tc["name"], "arguments": tc["arguments"] or "{}"}}]},
        {"role": "tool", "tool_call_id": tc["id"] or "call_1", "content": json.dumps(facts, ensure_ascii=False)},
    ]
    r = call(client, model, m2, tools, "none", state, spend)
    if not r["ok"]:
        return {"id": case["id"], "error": r["error"]}
    tools_obj = shopper.MetroTools(metro, HERE, lang)
    first = json.loads(msgs[1]["content"])
    seen = [json.dumps(first["screen_now"], ensure_ascii=False), case["text"], first["kiosk_just_asked"], json.dumps(facts, ensure_ascii=False)]
    said = r["text"].strip()
    ok, why = shopper.reply_ok(said, " ".join(seen) + " " + tools_obj.facts_for(said), tools_obj.names(), BASE.get(lang, lang))
    return {"id": case["id"], "lang": lang, "ttft": r["ttft"], "ttfa": r["ttfa"], "total": r["total"], "cost": r["cost"], "guard_ok": ok, "guard_why": why, "said": said[:240], "store": text[:160]}


def pct(xs: list, p: float):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    if len(xs) == 1:
        return xs[0]
    k = (len(xs) - 1) * p
    lo, hi = int(k), min(int(k) + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)


def f(x, d=2):
    return "-" if x is None else f"{x:.{d}f}"


def report(results: list, cases: list, spend: Spend) -> None:
    print("\n=== Decision call (picks the tool): speed in seconds, accuracy in % of calls ===")
    print(f"{'model':36s} {'n':>4s} {'err':>4s} {'ttft50':>7s} {'ttft95':>7s} {'tot50':>6s} {'tot95':>6s} {'tool%':>6s} {'full%':>6s} {'badid':>6s} {'$/call':>8s}")
    for r in results:
        rows = r["rows"]
        n = len(rows)
        if not n:
            print(f"{r['model']:36s} {0:4d} {len(r['errors']):4d}  (no successful calls: {r['errors'][:1]})")
            continue
        print(
            f"{r['model']:36s} {n:4d} {len(r['errors']):4d} {f(pct([x['ttft'] for x in rows], .5)):>7s} {f(pct([x['ttft'] for x in rows], .95)):>7s} "
            f"{f(pct([x['total'] for x in rows], .5)):>6s} {f(pct([x['total'] for x in rows], .95)):>6s} "
            f"{100 * sum(x['tool_ok'] for x in rows) / n:6.0f} {100 * sum(x['args_ok'] for x in rows) / n:6.0f} {sum(x['bad_id'] for x in rows):6d} {statistics.mean(x['cost'] for x in rows):8.5f}"
        )
    print("\n=== Accuracy by language: full-correct % (tool and arguments) ===")
    langs = sorted({c["lang"] for c in cases})
    print(f"{'model':36s} " + " ".join(f"{l:>9s}" for l in langs))
    for r in results:
        cells = []
        for l in langs:
            rows = [x for x in r["rows"] if x["lang"] == l]
            cells.append(f"{100 * sum(x['args_ok'] for x in rows) / len(rows):8.0f}%" if rows else f"{'-':>9s}")
        print(f"{r['model']:36s} " + " ".join(cells))
    print("\n=== Words call (after the tool result): seconds, and the store's guard ===")
    print(f"{'model':36s} {'n':>3s} {'ttft50':>7s} {'ttft95':>7s} {'tot50':>6s} {'guard%':>7s} {'$/call':>8s}")
    for r in results:
        w = [x for x in r["words"] if "error" not in x]
        if not w:
            print(f"{r['model']:36s} {0:3d}")
            continue
        print(f"{r['model']:36s} {len(w):3d} {f(pct([x['ttft'] for x in w], .5)):>7s} {f(pct([x['ttft'] for x in w], .95)):>7s} {f(pct([x['total'] for x in w], .5)):>6s} {100 * sum(x['guard_ok'] for x in w) / len(w):7.0f} {statistics.mean(x['cost'] for x in w):8.5f}")
    print("\n=== Notes ===")
    for r in results:
        notes = []
        if r["dc_allow"]:
            notes.append("no provider that keeps no data: ran with data_collection=allow")
        if r["drop_extra"]:
            notes.append("rejected the thinking switch")
        if r["providers"]:
            notes.append("served by " + ", ".join(f"{k} x{v}" for k, v in sorted(r["providers"].items(), key=lambda kv: -kv[1])[:3]))
        if r["errors"]:
            notes.append(f"{len(r['errors'])} errors, e.g. {r['errors'][0][:110]}")
        print(f"{r['model']:36s} " + "; ".join(notes))
    print(f"\nTotal spent: ${spend.total:.4f} (cap ${spend.cap:.2f})")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", default=",".join(DEFAULT_MODELS))
    ap.add_argument("--runs", type=int, default=2, help="times each sentence is sent to each model")
    ap.add_argument("--limit", type=int, default=0, help="use only the first N sentences")
    ap.add_argument("--phase2", type=int, default=12, help="words calls per model (0 = skip)")
    ap.add_argument("--cap", type=float, default=4.0, help="stop when this many dollars were spent")
    args = ap.parse_args()

    key = load_key()
    if not key:
        sys.exit("OPENROUTER_API_KEY is not set (environment or .env).")
    cases = json.loads((ROOT / "scripts" / "bench_cases.json").read_text(encoding="utf-8"))["cases"]
    if args.limit:
        cases = cases[: args.limit]
    data = json.loads((ROOT / "packs" / "vertical" / "chennai-metro" / "dataset.json").read_text(encoding="utf-8"))
    pack = json.loads((ROOT / "packs" / "vertical" / "chennai-metro" / "pack.json").read_text(encoding="utf-8"))
    metro = M.Metro(data)
    role = R.Role(pack="chennai-metro", name=pack.get("name", ""), kind="guide", place=pack.get("place", ""), prompt=(pack.get("prompt") or "").strip(), tools=list(pack.get("tools", [])))
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    print(f"{len(models)} models x {len(cases)} sentences x {args.runs} runs, cap ${args.cap:.2f}. The system prompt is {len(build(cases[0], role, metro)[0][0]['content'])} characters.")
    spend = Spend(args.cap)
    t0 = time.time()
    with cf.ThreadPoolExecutor(max_workers=len(models)) as pool:
        futs = {pool.submit(run_model, m, cases, args.runs, args.phase2, key, spend, role, metro): m for m in models}
        results = []
        for fu in cf.as_completed(futs):
            r = fu.result()
            results.append(r)
            print(f"  done {r['model']}: {len(r['rows'])} calls, {len(r['errors'])} errors, spent so far ${spend.total:.3f}", flush=True)
    results.sort(key=lambda r: models.index(r["model"]))
    report(results, cases, spend)
    out = ROOT / "data" / "bench"
    out.mkdir(parents=True, exist_ok=True)
    path = out / time.strftime("bench-%Y%m%d-%H%M%S.json")
    path.write_text(json.dumps({"models": models, "runs": args.runs, "seconds": round(time.time() - t0), "results": results}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Saved {path.relative_to(ROOT)} in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
