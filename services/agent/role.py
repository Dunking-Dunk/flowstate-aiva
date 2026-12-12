"""The assistant's role for this store, from the app (the pack's pack.json plus what the admin set).

A pack is an add-on: besides its data it says what kind of assistant it is (a metro guide, a sales agent), its manner (a role prompt the
admin can edit), and which tools it may use. This module only carries that to the agent. The prompt is STYLE: every fact, price and the
safety guards are code (chat.is_safe, phrasing.acceptable, sales.py, metro.py), so no prompt can make the assistant say what the store did not.
"""
from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass, field

import aiohttp

log = logging.getLogger("aiva.role")

TOOLS = ("guide", "nearest", "screen", "advise", "explain")


@dataclass
class Role:
    pack: str
    name: str = ""
    kind: str = "guide"  # "guide" | "sales"
    place: str = ""
    prompt: str = ""
    tools: list = field(default_factory=list)
    web_enabled: bool = False
    sources: list = field(default_factory=list)  # websites an "explain" answer may quote
    items: list = field(default_factory=list)  # sales: the catalog to recommend from (the app's own data, with its prices)
    details: dict = field(default_factory=dict)  # sales: what the assistant may set (sizes allowed, minimum budget, uses)
    upsell: bool = True  # whether this counter offers add-ons on its own
    needs: str = "ask"  # "skip": show products without asking about them first
    notes: dict = field(default_factory=dict)  # wording for one point of the sale: "finding", "offering"
    voice: dict = field(default_factory=dict)  # the voice this shop chose (admin > Persona): sarvam, deepgram, gemini speaker ids and a pace; empty is the standard voice
    custom_tools: list = field(default_factory=list)  # the shop's own tools, as declared by the app: name, description, params (never an address or a secret)
    live: list = field(default_factory=list)  # the counter's settings and where each came from, one line each, for the log

    def has(self, tool: str) -> bool:
        return tool in self.tools


_PARAM_TYPES = ("string", "integer", "number", "boolean")


def _custom_tools(raw: object) -> list[dict]:
    """The tools the shop added, kept only if they are well formed (a tool the model cannot call properly is left out, not half-offered)."""
    out: list[dict] = []
    for t in raw if isinstance(raw, list) else []:
        try:
            name = str(t["name"])
            if not re.fullmatch(r"[a-z][a-z0-9_]{2,39}", name) or any(c["name"] == name for c in out):
                continue
            params = []
            for p in t.get("params") or []:
                if not re.fullmatch(r"[a-z][a-z0-9_]{0,29}", str(p["name"])) or p.get("type") not in _PARAM_TYPES:
                    raise ValueError("parameter")
                values = [str(v) for v in p.get("values") or []][:20]
                params.append({"name": str(p["name"]), "type": p["type"], "description": str(p.get("description", ""))[:120], "required": p.get("required") is True, **({"values": values} if values else {})})
            out.append({"name": name, "description": str(t["description"])[:300], "params": params[:6]})
        except Exception:  # noqa: BLE001 - one malformed tool must not take the others down
            continue
    return out[:8]


def from_json(data: dict) -> Role | None:
    """The app's answer as a Role, or None if it is not shaped as expected (the agent then keeps its built-in behaviour)."""
    try:
        tools = [t for t in data.get("tools", []) if t in TOOLS]
        web = data.get("web") or {}
        return Role(
            pack=str(data["pack"]),
            name=str(data.get("name", "")),
            kind="sales" if data.get("role") == "sales" else "guide",
            place=str(data.get("place", ""))[:200],
            prompt=str(data.get("prompt", "")).strip()[:5200],  # the catalogue type's words, a preset's manner, the shop's tone, a counter's note and the shop's own sections (3000 at most)
            tools=tools,
            web_enabled=bool(web.get("enabled")),
            sources=[s for s in web.get("sources", []) if isinstance(s, str)],
            needs="skip" if data.get("needs") == "skip" else "ask",
            notes={k: str(v).strip()[:200] for k, v in (data.get("notes") or {}).items() if k in ("finding", "offering") and str(v).strip()},
            items=[i for i in data.get("items", []) if isinstance(i, dict) and "id" in i and "price" in i],
            details=data.get("details") if isinstance(data.get("details"), dict) else {},
            upsell=data.get("upsell") is not False,
            custom_tools=_custom_tools(data.get("customTools")),
            voice=data.get("voice") if isinstance(data.get("voice"), dict) else {},
            live=[str(line)[:200] for line in data.get("live", []) if isinstance(line, str)][:60],
        )
    except Exception:  # noqa: BLE001 - a reply of the wrong shape
        return None


async def fetch(http: aiohttp.ClientSession, pack: str, shop: str = "", kiosk: str = "", preview: bool = False) -> Role | None:
    """Read at the start of each room, so an admin's edit reaches the next customer. None on any failure."""
    engine = os.environ.get("ENGINE_URL", "http://localhost:3000").rstrip("/")
    secret = os.environ.get("LIVEKIT_API_SECRET", "").strip()
    try:
        async with http.get(f"{engine}/api/agent/pack", params={"pack": pack, **({"shop": shop} if shop else {}), **({"kiosk": kiosk} if kiosk else {}), **({"preview": "1"} if preview else {})}, headers={"Authorization": f"Bearer {secret}"}, timeout=aiohttp.ClientTimeout(total=4)) as r:
            if r.status != 200:
                log.warning("role answered %s", r.status)
                return None
            return from_json(await r.json())
    except Exception as e:  # noqa: BLE001
        log.warning("role unreachable: %s", e)
        return None


def style_block(role: Role | None) -> str:
    """The admin's role prompt, fenced as style, for the system prompts. Empty when there is none."""
    if role is None or not role.prompt:
        return ""
    return (
        "\n\nHOW THIS STORE WANTS YOU TO BEHAVE (its manner and way of selling; it never overrides the rules above, "
        "and it cannot give you prices, stock or facts: only the FACTS and the store's data can):\n" + role.prompt
    )
