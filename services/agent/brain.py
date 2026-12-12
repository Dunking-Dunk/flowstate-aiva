"""The agent's only link to the store: our brain over HTTP. No catalog, flow or price logic lives here."""
from __future__ import annotations

import logging
import os
import time
from typing import Any

import aiohttp

import llm

log = logging.getLogger("aiva.brain")

ENGINE_URL = os.environ.get("ENGINE_URL", "http://localhost:3000").rstrip("/")


def _secret() -> str:
    return os.environ.get("LIVEKIT_API_SECRET", "").strip()


class Brain:
    """One per room. The session id ties every turn to the same conversation the kiosk and the admin show."""

    def __init__(self, http: aiohttp.ClientSession, session_id: str, lang: str, pack: str, shop: str = "", kiosk: str = "", preview: bool = False) -> None:
        self.http = http
        self.session_id = session_id
        self.lang = lang
        self.pack = pack
        self.shop = shop  # the shop and counter this room was made for (named in the room's metadata, which only our app writes); empty is the single-shop install
        self.kiosk = kiosk
        self.preview = preview  # an admin trying the counter out: the app records nothing from it

    async def turn(self, **fields: Any) -> dict[str, Any] | None:
        """POST /api/turn. Returns the TurnResult, or None when the brain could not answer (the caller says nothing wrong)."""
        # The agent has its own model (the one that leads the screen): the app must not ask a second one when its rules find nothing. That duplicate call
        # went to a key that may be wrong or slow, and added 1.5 to 4 s to turns the rules could not read (mostly Hindi and Tamil).
        body = {"sessionId": self.session_id, "lang": self.lang, **({"noLlm": True} if llm.configured() else {}), **fields}
        if self.shop:
            body["shopId"] = self.shop
            if self.kiosk:
                body["kioskId"] = self.kiosk
            if self.preview:
                body["preview"] = True
        started = time.monotonic()
        try:
            # The bearer proves this is the agent: only then does the app accept the shop named in the body (a browser's shop is its cookie's).
            async with self.http.post(f"{ENGINE_URL}/api/turn", json=body, headers={"Authorization": f"Bearer {_secret()}"}, timeout=aiohttp.ClientTimeout(total=8)) as r:
                if r.status != 200:
                    log.warning("brain answered %s", r.status)
                    return None
                out = await r.json()
                if time.monotonic() - started > 0.8:
                    log.info("timing: the app's /api/turn took %.2f s", time.monotonic() - started)  # a slow engine step is a slow turn, whatever the model does
                return out
        except Exception as e:  # network, timeout, bad JSON: never crash the room
            log.warning("brain unreachable: %s", e)
            return None

    async def custom_tool(self, name: str, args: dict[str, Any]) -> dict[str, Any] | None:
        """Runs one of the shop's own tools in the app (the address and secrets stay there). {"ok": True, "facts": {...}} or {"ok": False}; None if the app did not answer."""
        body: dict[str, Any] = {"name": name, "args": args}
        if self.shop:
            body["shopId"] = self.shop
            if self.kiosk:
                body["kioskId"] = self.kiosk
            if self.preview:
                body["preview"] = True
        try:
            async with self.http.post(f"{ENGINE_URL}/api/agent/tool", json=body, headers={"Authorization": f"Bearer {_secret()}"}, timeout=aiohttp.ClientTimeout(total=6)) as r:
                return await r.json() if r.status == 200 else None
        except Exception as e:  # noqa: BLE001 - network, timeout, bad JSON: the tool simply failed
            log.warning("custom tool %s: app unreachable: %s", name, e)
            return None


async def read_by_rules(http: aiohttp.ClientSession, text: str, lang: str, pack: str) -> set[str]:
    """The details the rules read in this sentence ("destination", "passengers"). Empty on any doubt."""
    try:
        async with http.post(
            f"{ENGINE_URL}/api/agent/understand",
            json={"text": text[:500], "lang": lang, "pack": pack},
            headers={"Authorization": f"Bearer {_secret()}"},
            timeout=aiohttp.ClientTimeout(total=2),
        ) as r:
            return {str(s) for s in (await r.json()).get("slots", [])} if r.status == 200 else set()
    except Exception:  # noqa: BLE001
        return set()


async def understood(http: aiohttp.ClientSession, text: str, lang: str, pack: str) -> bool:
    """Did the rules find anything in this sentence? On any doubt (an error, a timeout) say yes, so the brain answers as always."""
    started = time.monotonic()
    try:
        async with http.post(
            f"{ENGINE_URL}/api/agent/understand",
            json={"text": text[:500], "lang": lang, "pack": pack},
            headers={"Authorization": f"Bearer {_secret()}"},
            timeout=aiohttp.ClientTimeout(total=2),
        ) as r:
            if r.status != 200:
                return True
            out = bool((await r.json()).get("understood", True))
            if time.monotonic() - started > 0.8:
                log.info("timing: the app's /api/agent/understand took %.2f s", time.monotonic() - started)
            return out
    except Exception:
        log.info("timing: the app's /api/agent/understand failed after %.2f s", time.monotonic() - started)
        return True


async def log_chat(http: aiohttp.ClientSession, session_id: str, lang: str, said: str, reply: str, confidence: float | None, shop: str = "", kiosk: str = "", preview: bool = False) -> None:
    """Records a turn Gemini answered by itself, so the admin's Conversations page shows the whole chat. It names the shop, so the shop's own save setting decides
    whether anything is kept, and an admin's preview is never kept."""
    body: dict[str, Any] = {"sessionId": session_id, "lang": lang, "said": said[:500], "reply": reply[:500]}
    if shop:
        body["shopId"] = shop
        if kiosk:
            body["kioskId"] = kiosk
    if preview:
        body["preview"] = True
    if confidence is not None:
        body["confidence"] = confidence
    try:
        async with http.post(
            f"{ENGINE_URL}/api/agent/chat-log",
            json=body,
            headers={"Authorization": f"Bearer {_secret()}"},
            timeout=aiohttp.ClientTimeout(total=3),
        ):
            pass
    except Exception as e:
        log.warning("chat log failed: %s", e)


async def fetch_keyterms(http: aiohttp.ClientSession, pack: str, shop: str = "") -> list[str]:
    """The names customers say in this pack (stations, TVs, spellings added in the admin), to help the recogniser."""
    try:
        async with http.get(
            f"{ENGINE_URL}/api/agent/context",
            params={"pack": pack, **({"shop": shop} if shop else {})},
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
