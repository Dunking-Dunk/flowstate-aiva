"""The one place the agent talks to a language model, so the rest of it does not care who answers.

Three call sites (chat.route, phrasing.rephrase, shopper.run_tools) build Gemini-style requests (`systemInstruction`, `contents`, `tools`,
`generationConfig`) and read Gemini-style answers (`candidates[0].content.parts`). Everything that makes them safe (the guards, the engine
that owns state, the tool loop) works on that shape, so this module keeps it and swaps what is behind it:

  * LLM_ROUTER unset        the model is called directly on Google's API with LLM_API_KEY and LLM_MODEL, exactly as before;
  * LLM_ROUTER=openrouter   the request is translated for OpenRouter, sent with a fallback chain and a short time limit, and the answer is
                            translated back. Settings: OPENROUTER_API_KEY, OPENROUTER_MODEL (default google/gemini-3.5-flash-lite),
                            OPENROUTER_FALLBACKS (default openai/gpt-4.1-mini,deepseek/deepseek-v4-flash), OPENROUTER_DATA_COLLECTION
                            (default deny: only providers that keep no data).

On OpenRouter a **circuit breaker** stops waiting on a model that keeps failing: after three failures in 30 seconds it answers "breaker_open"
at once for 20 seconds, and the callers fall back to the store's own lines without a pause. Model choice came from scripts/bench_models.py.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
from collections import deque

import aiohttp

import llm_status

log = logging.getLogger("aiva.llm")

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "google/gemini-3.5-flash-lite"
DEFAULT_FALLBACKS = "openai/gpt-4.1-mini,deepseek/deepseek-v4-flash"
MAX_MODELS = 3  # the lead and two fallbacks
OPENROUTER_MAX_CALL_S = 3.0  # the lead model answers in about half a second: past this, give up on it
OPENROUTER_BUDGET_S = 6.0  # one customer sentence, all its model calls together


class Unsupported(Exception):
    """The request uses something only Google's API has (web search), so it cannot go through OpenRouter."""


# --- which model, and how long to wait -----------------------------------------------------------------------------------------------------


def router() -> str:
    return "openrouter" if os.environ.get("LLM_ROUTER", "").strip().lower() == "openrouter" else "gemini"


def configured() -> bool:
    if router() == "openrouter":
        return bool(os.environ.get("OPENROUTER_API_KEY", "").strip())
    return bool(os.environ.get("LLM_API_KEY", "").strip() and os.environ.get("LLM_MODEL", "").strip())


def models() -> list[str]:
    lead = os.environ.get("OPENROUTER_MODEL", "").strip() or DEFAULT_MODEL
    fallbacks = os.environ.get("OPENROUTER_FALLBACKS", DEFAULT_FALLBACKS)
    out = [lead]
    for m in fallbacks.split(","):
        m = m.strip()
        if m and m not in out:
            out.append(m)
    return out[:MAX_MODELS]


def cap(timeout: float) -> float:
    """The longest one call may take."""
    return min(timeout, OPENROUTER_MAX_CALL_S) if router() == "openrouter" else timeout


def budget(seconds: float) -> float:
    """The longest all the model calls for one customer sentence may take."""
    return min(seconds, OPENROUTER_BUDGET_S) if router() == "openrouter" else seconds


def describe() -> str:
    if router() == "openrouter":
        return "OpenRouter: " + ", then ".join(models())
    return f"Gemini direct: {os.environ.get('LLM_MODEL', '').strip() or 'no model set'}"


# --- circuit breaker -----------------------------------------------------------------------------------------------------------------------


class Breaker:
    def __init__(self, failures: int = 3, window_s: float = 30.0, cooldown_s: float = 20.0, clock=time.monotonic) -> None:
        self.failures, self.window_s, self.cooldown_s, self.clock = failures, window_s, cooldown_s, clock
        self.recent: deque[float] = deque()
        self.open_until = 0.0

    def allow(self) -> bool:
        return self.clock() >= self.open_until

    def failed(self) -> None:
        now = self.clock()
        self.recent.append(now)
        while self.recent and now - self.recent[0] > self.window_s:
            self.recent.popleft()
        if len(self.recent) >= self.failures:
            self.open_until = now + self.cooldown_s
            self.recent.clear()
            log.warning("model keeps failing: not waiting on it for %.0f s (the store's own lines answer)", self.cooldown_s)

    def ok(self) -> None:
        self.recent.clear()


BREAKER = Breaker()


# --- Gemini-style request -> OpenAI-style request ------------------------------------------------------------------------------------------


def _lower_types(x):
    if isinstance(x, dict):
        return {k: (v.lower() if k == "type" and isinstance(v, str) else _lower_types(v)) for k, v in x.items()}
    if isinstance(x, list):
        return [_lower_types(i) for i in x]
    return x


def to_openrouter(body: dict) -> dict:
    gen = body.get("generationConfig") or {}
    system = "\n".join(p.get("text", "") for p in (body.get("systemInstruction") or {}).get("parts", []))
    json_mode = gen.get("responseMimeType") == "application/json"
    if json_mode and gen.get("responseSchema"):
        # a schema in the prompt works on every model; a schema in the request only on some
        system += "\n\nReply with ONE JSON object and nothing else, matching this schema:\n" + json.dumps(_lower_types(gen["responseSchema"]), ensure_ascii=False)
    messages: list[dict] = [{"role": "system", "content": system}] if system else []
    pending: list[tuple[str, str]] = []  # (call id, tool name) of the tool calls still waiting for their result
    n = 0
    for c in body.get("contents", []):
        parts = c.get("parts", [])
        text = "".join(p["text"] for p in parts if "text" in p)
        calls = [p["functionCall"] for p in parts if "functionCall" in p]
        results = [p["functionResponse"] for p in parts if "functionResponse" in p]
        if calls:
            tool_calls = []
            for fc in calls:
                n += 1
                cid = fc.get("id") or f"call_{n}"
                pending.append((cid, fc["name"]))
                tool_calls.append({"id": cid, "type": "function", "function": {"name": fc["name"], "arguments": json.dumps(fc.get("args") or {}, ensure_ascii=False)}})
            messages.append({"role": "assistant", "content": text or None, "tool_calls": tool_calls})
        elif results:
            for fr in results:
                i = next((k for k, (_, name) in enumerate(pending) if name == fr.get("name")), None)
                cid = pending.pop(i)[0] if i is not None else f"call_{n + 1}"
                messages.append({"role": "tool", "tool_call_id": cid, "content": json.dumps(fr.get("response") or {}, ensure_ascii=False)})
            if text:
                messages.append({"role": "user", "content": text})
        else:
            messages.append({"role": "assistant" if c.get("role") == "model" else "user", "content": text})
    payload: dict = {
        "models": models(),
        "messages": messages,
        "stream": False,
        "temperature": gen.get("temperature", 0.3),
        "provider": {"sort": "latency", "data_collection": os.environ.get("OPENROUTER_DATA_COLLECTION", "deny").strip() or "deny"},
        "reasoning": {"effort": "minimal"},  # thinking costs seconds, and these tasks need none
    }
    if gen.get("maxOutputTokens"):
        payload["max_tokens"] = gen["maxOutputTokens"]
    tools = []
    for t in body.get("tools", []):
        if "functionDeclarations" not in t:
            raise Unsupported("only function tools can go through OpenRouter")
        for d in t["functionDeclarations"]:
            tools.append({"type": "function", "function": {"name": d["name"], "description": d.get("description", ""), "parameters": _lower_types(d.get("parameters") or {"type": "OBJECT", "properties": {}})}})
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "none" if ((body.get("toolConfig") or {}).get("functionCallingConfig") or {}).get("mode") == "NONE" else "auto"
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
    return payload


# --- OpenAI-style answer -> Gemini-style answer --------------------------------------------------------------------------------------------


def _json_text(text: str) -> str:
    """A model told to answer in JSON sometimes wraps it in a code fence or a sentence: keep just the object."""
    x = text.strip()
    x = re.sub(r"^```(?:json)?\s*|\s*```$", "", x).strip()
    if not x.startswith("{") and "{" in x and "}" in x:
        x = x[x.index("{") : x.rindex("}") + 1]
    return x


def from_openrouter(data: dict, json_mode: bool = False) -> dict:
    choice = data["choices"][0]
    msg = choice.get("message") or {}
    parts: list[dict] = []
    if msg.get("content"):
        parts.append({"text": _json_text(msg["content"]) if json_mode else msg["content"]})
    for tc in msg.get("tool_calls") or []:
        fn = tc.get("function") or {}
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except Exception:  # noqa: BLE001 - a half-written argument list
            args = {}
        parts.append({"functionCall": {"name": fn.get("name", ""), "args": args if isinstance(args, dict) else {}, "id": tc.get("id")}})
    return {
        "candidates": [{"content": {"role": "model", "parts": parts}, "finishReason": choice.get("finish_reason")}],
        "_via": {"model": data.get("model"), "provider": data.get("provider")},
    }


async def warm(http: aiohttp.ClientSession) -> None:
    """Open the connection to OpenRouter before the first customer sentence, so that sentence does not pay for the handshake (about a third of a second)."""
    if router() != "openrouter" or not configured():
        return
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    try:
        async with http.get("https://openrouter.ai/api/v1/key", headers={"Authorization": f"Bearer {key}"}, timeout=aiohttp.ClientTimeout(total=3)) as r:
            await r.read()
    except Exception as e:  # noqa: BLE001 - only a head start: the first real call simply opens the connection itself
        log.info("could not warm the model connection: %s", type(e).__name__)


# --- the call ------------------------------------------------------------------------------------------------------------------------------


async def generate(http: aiohttp.ClientSession, body: dict, timeout: float) -> tuple[dict | None, str]:
    """Send a Gemini-style request; return (a Gemini-style answer, "ok") or (None, why). Never raises, never logs what was said or answered."""
    if not configured():
        return None, "no_key"
    if router() == "openrouter":
        return await _via_openrouter(http, body, timeout)
    return await _direct(http, body, timeout)


async def _direct(http: aiohttp.ClientSession, body: dict, timeout: float) -> tuple[dict | None, str]:
    key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "").strip()
    try:
        async with http.post(GEMINI_URL.format(model=model), json=body, headers={"x-goog-api-key": key}, timeout=aiohttp.ClientTimeout(total=timeout)) as r:
            if r.status != 200:
                llm_status.note(r.status)
                return None, f"http_{r.status}"  # the body is never logged: it may echo the request
            return await r.json(), "ok"
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        return None, type(e).__name__


async def _via_openrouter(http: aiohttp.ClientSession, body: dict, timeout: float) -> tuple[dict | None, str]:
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not BREAKER.allow():
        return None, "breaker_open"
    try:
        payload = to_openrouter(body)
    except Unsupported:
        return None, "unsupported"
    json_mode = payload.get("response_format") is not None
    started = time.monotonic()
    try:
        async with http.post(
            OPENROUTER_URL, json=payload, headers={"Authorization": f"Bearer {key}", "X-Title": "AIVA"}, timeout=aiohttp.ClientTimeout(total=cap(timeout))
        ) as r:
            if r.status != 200:
                llm_status.note(r.status)
                if r.status != 400:  # a 400 is a request problem, not a service that is down
                    BREAKER.failed()
                return None, f"http_{r.status}"
            data = await r.json()
        if data.get("error"):
            BREAKER.failed()
            return None, "error"
        out = from_openrouter(data, json_mode)
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        BREAKER.failed()
        return None, type(e).__name__
    BREAKER.ok()
    via = out["_via"]
    log.info("model %s via %s answered in %.2f s", via.get("model"), via.get("provider"), time.monotonic() - started)
    return out, "ok"
