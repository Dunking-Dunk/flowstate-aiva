"""The sales agent's web tool: explain a term from trusted websites ("is 120 Hz worth it", "OLED or QLED").

Gemini answers with Google Search grounding, and the answer is used only when ALL of this holds, otherwise nothing is said from the web:
  * at least one source it used is on the admin's allowlist (the pack's sources), and the answer names that site out loud;
  * it is one or two short plain sentences: no links, no markup, no prices, no offers, no "buy", no stock or warranty claims;
  * it is in the language asked for.
Prices and offers never come from here: the store's catalog is their only source. The web only explains.
"""
from __future__ import annotations

import json
import logging
import os
import re

import aiohttp

import llm
import llm_status

import chat
from sales import clean_topic

log = logging.getLogger("aiva.web")

TIMEOUT_S = 8.0
MAX_CHARS = 280
MAX_SENTENCES = 2

_MONEY = re.compile(
    r"[₹$€£]|\b(?:rs|inr|rupees?|dollars?|prices?|priced|costs?|costing|cheap\w*|expensive|discounts?|offers?|deals?|sale|buy\w*|purchas\w*|order\w*"
    r"|stock|warranty|guarantee\w*|emi|free|coupon)\b|रुपय|कीमत|दाम|छूट|खरीद|விலை|ரூபாய்|தள்ளுபடி|வாங்க",
    re.IGNORECASE,
)
_MARKUP = re.compile(r"[*_#`>\[\]{}|~]|https?://|www\.|\.(?:com|in|org|net)\b|[\U0001F300-\U0001FAFF☀-➿]")
_SENT = re.compile(r"(?<=[.!?।])\s+")
SAY = {  # how the source is named out loud, so the customer knows it is not the store speaking
    "en": "According to {site}, {text}",
    "hi": "{site} के अनुसार, {text}",
    "ta": "{site} கூறுவது: {text}",
}


def domain_ok(title: str, sources: list[str]) -> str | None:
    """The allowlisted site this grounding source is, or None. Matches the site or one of its sub-domains, never a look-alike."""
    t = (title or "").strip().lower().removeprefix("www.")
    for s in sources:
        s = s.lower().removeprefix("www.")
        if t == s or t.endswith("." + s):
            return s
    return None


def web_safe(text: str) -> tuple[bool, str]:
    x = (text or "").strip()
    if not x:
        return False, "empty"
    if len(x) > MAX_CHARS:
        return False, "too_long"
    if len([s for s in _SENT.split(x) if s.strip()]) > MAX_SENTENCES:
        return False, "too_many_sentences"
    if _MARKUP.search(x) or "\n" in x:
        return False, "markup"
    if _MONEY.search(x):
        return False, "money_words"
    return True, "ok"


async def explain(http: aiohttp.ClientSession, topic: str, lang: str, sources: list[str]) -> tuple[str | None, str]:
    """A short, sourced explanation of `topic`, or (None, reason). Never raises."""
    if llm.router() != "gemini":
        return None, "needs_google_api"  # web search grounding is a Google feature that OpenRouter does not carry
    key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "").strip()
    if not key or not model:
        return None, "no_key"
    topic = clean_topic(topic)
    if len(topic) < 3 or not sources:
        return None, "no_topic"
    base = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
    body = {
        "systemInstruction": {
            "parts": [
                {
                    "text": "You explain one thing to a shopper in a shop, using web search. Answer in "
                    f"{chat.LANGUAGE_NAME.get(base, 'English')} in at most two short, plain sentences, in your own words. "
                    "Say only what the sources say. No lists, no markdown, no links, no prices, no offers, no advice to buy anything, no brand recommendations."
                }
            ]
        },
        "contents": [{"role": "user", "parts": [{"text": f"Explain for a TV shopper: {topic}"}]}],
        "tools": [{"google_search": {}}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 600},
    }
    try:
        async with http.post(
            chat.GEMINI_URL.format(model=model), json=body, headers={"x-goog-api-key": key}, timeout=aiohttp.ClientTimeout(total=TIMEOUT_S)
        ) as r:
            if r.status != 200:
                llm_status.note(r.status)
                return None, f"http_{r.status}"  # the body is never logged: it may echo the request
            data = await r.json()
        cand = data["candidates"][0]
        text = "".join(p.get("text", "") for p in cand["content"]["parts"]).strip()
        chunks = (cand.get("groundingMetadata") or {}).get("groundingChunks") or []
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        return None, type(e).__name__
    site = next((s for s in (domain_ok((c.get("web") or {}).get("title", ""), sources) for c in chunks) if s), None)
    if site is None:
        return None, "no_trusted_source"
    ok, why = web_safe(text)
    if not ok:
        return None, f"guard:{why}"
    if base in ("hi", "ta") and not _in_script(text, base):
        return None, "guard:wrong_script"
    if base == "en" and (_in_script(text, "hi") or _in_script(text, "ta")):
        return None, "guard:wrong_script"
    if chat.has_personal_data(text):
        return None, "guard:personal"
    return SAY.get(base, SAY["en"]).format(site=site, text=text), "ok"


def _in_script(text: str, lang: str) -> bool:
    lo, hi = (0x0900, 0x097F) if lang == "hi" else (0x0B80, 0x0BFF)
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and sum(1 for c in letters if lo <= ord(c) <= hi) / len(letters) > 0.5
