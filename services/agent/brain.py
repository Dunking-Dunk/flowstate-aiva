"""The agent's only link to the store: our brain over HTTP. No catalog, flow or price logic lives here."""
from __future__ import annotations

import logging
import os
from typing import Any

import aiohttp

log = logging.getLogger("aiva.brain")

ENGINE_URL = os.environ.get("ENGINE_URL", "http://localhost:3000").rstrip("/")


def _secret() -> str:
    return os.environ.get("LIVEKIT_API_SECRET", "").strip()


class Brain:
    """One per room. The session id ties every turn to the same conversation the kiosk and the admin show."""

    def __init__(self, http: aiohttp.ClientSession, session_id: str, lang: str, pack: str) -> None:
        self.http = http
        self.session_id = session_id
        self.lang = lang
        self.pack = pack

    async def turn(self, **fields: Any) -> dict[str, Any] | None:
        """POST /api/turn. Returns the TurnResult, or None when the brain could not answer (the caller says nothing wrong)."""
        body = {"sessionId": self.session_id, "lang": self.lang, **fields}
        try:
            async with self.http.post(f"{ENGINE_URL}/api/turn", json=body, timeout=aiohttp.ClientTimeout(total=8)) as r:
                if r.status != 200:
                    log.warning("brain answered %s", r.status)
                    return None
                return await r.json()
        except Exception as e:  # network, timeout, bad JSON: never crash the room
            log.warning("brain unreachable: %s", e)
            return None


async def fetch_keyterms(http: aiohttp.ClientSession, pack: str) -> list[str]:
    """The names customers say in this pack (stations, TVs, spellings added in the admin), to help the recogniser."""
    try:
        async with http.get(
            f"{ENGINE_URL}/api/agent/context",
            params={"pack": pack},
            headers={"Authorization": f"Bearer {_secret()}"},
            timeout=aiohttp.ClientTimeout(total=4),
        ) as r:
            if r.status != 200:
                log.warning("context answered %s", r.status)
                return []
            return list((await r.json()).get("keyterms", []))
    except Exception as e:
        log.warning("context unreachable: %s", e)
        return []


async def heartbeat_loop(http: aiohttp.ClientSession, version: str, every: float = 15.0) -> None:
    """Tells the app the worker is registered with LiveKit, so the kiosk knows a room is worth trying."""
    import asyncio

    while True:
        try:
            async with http.post(
                f"{ENGINE_URL}/api/agent/heartbeat",
                json={"version": version, "rooms": 0},
                headers={"Authorization": f"Bearer {_secret()}"},
                timeout=aiohttp.ClientTimeout(total=4),
            ) as r:
                if r.status != 200:
                    log.warning("heartbeat answered %s", r.status)
        except Exception as e:
            log.warning("heartbeat failed: %s", e)
        await asyncio.sleep(every)
