"""Tells the app when the language model refuses for lack of quota, so the admin can say why the assistant has gone back to its rules.

Without this a Gemini key that has run out of requests (the free tier allows a few hundred a day) is invisible: every model call fails with 429, each
feature quietly falls back to the store's rules, and the assistant just seems "not smart". One post a minute at most; the body of the model's answer is never sent.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time

import aiohttp

log = logging.getLogger("aiva.llmstatus")
_last = {"at": 0.0}
EVERY_S = 60.0


def note(status: int) -> None:
    """Call with the HTTP status of a model call that did not succeed. Only 429 (out of quota or too fast) is reported."""
    if status != 429 or time.time() - _last["at"] < EVERY_S:
        return
    _last["at"] = time.time()
    try:
        asyncio.get_running_loop().create_task(_post(status))
    except RuntimeError:
        pass  # no running loop (a test): nothing to tell


async def _post(status: int) -> None:
    engine = os.environ.get("ENGINE_URL", "http://localhost:3000").rstrip("/")
    secret = os.environ.get("LIVEKIT_API_SECRET", "").strip()
    try:
        async with aiohttp.ClientSession() as http:
            await http.post(f"{engine}/api/agent/llm-status", json={"status": status}, headers={"Authorization": f"Bearer {secret}"}, timeout=aiohttp.ClientTimeout(total=3))
    except Exception as e:  # noqa: BLE001
        log.info("could not report the model status: %s", type(e).__name__)
