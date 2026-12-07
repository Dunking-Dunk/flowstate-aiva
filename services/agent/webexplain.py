"""The sales agent's web tool: product knowledge from trusted websites ("is 120 Hz worth it", "how many watts to chop vegetables").

The model answers from a web search (OpenRouter's, limited to the pack's sites, when the other model calls go through OpenRouter; otherwise Google Search grounding), and the answer is used only when ALL of this holds, otherwise nothing is said from the web:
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

from urllib.parse import urlparse

import aiohttp

import llm
import llm_status

import chat
from sales import clean_topic

log = logging.getLogger("aiva.web")

TIMEOUT_S = 8.0
MAX_CHARS = 420
MAX_SENTENCES = 3

_MONEY = re.compile(
    r"[₹$€£]|\b(?:rs|inr|rupees?|dollars?|prices?|priced|costs?|costing|cheap\w*|expensive|discounts?|offers?|deals?|on sale|buy now|order (?:now|online|today)"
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


_CITATION = re.compile(r"\s*\(?\[[^\]]*\](?:\([^)]*\))?\)?")  # "[site.com]" or "[site](link)" that a search answer carries: not for speaking


def available() -> bool:
    """Is there a key to search with?"""
    if llm.router() == "openrouter":
        return bool(os.environ.get("OPENROUTER_API_KEY", "").strip())
    return bool(os.environ.get("LLM_API_KEY", "").strip() and os.environ.get("LLM_MODEL", "").strip())


async def _openrouter(http: aiohttp.ClientSession, system: str, question: str, sources: list[str]) -> tuple[str, list[str]]:
    """(the answer, the hosts it cited). The search itself is limited to the pack's sites. Raises on any failure."""
    body = {
        "models": llm.models(),
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": question}],
        "plugins": [{"id": "web", "engine": "exa", "max_results": 3, "include_domains": sources}],
        "reasoning": {"effort": "minimal"},
        "temperature": 0.2,
        "max_tokens": 300,
        "provider": {"data_collection": os.environ.get("OPENROUTER_DATA_COLLECTION", "deny").strip() or "deny"},
    }
    async with http.post(llm.OPENROUTER_URL, json=body, headers={"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY'].strip()}", "X-Title": "AIVA"}, timeout=aiohttp.ClientTimeout(total=TIMEOUT_S)) as r:
        if r.status != 200:
            llm_status.note(r.status)
            raise RuntimeError(f"http_{r.status}")
        data = await r.json()
    message = data["choices"][0]["message"]
    hosts = [urlparse((a.get("url_citation") or {}).get("url", "")).hostname or "" for a in message.get("annotations") or []]
    return str(message.get("content") or ""), hosts


async def _google(http: aiohttp.ClientSession, system: str, question: str) -> tuple[str, list[str]]:
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": question}]}],
        "tools": [{"google_search": {}}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 600},
    }
    url = chat.GEMINI_URL.format(model=os.environ["LLM_MODEL"].strip())
    async with http.post(url, json=body, headers={"x-goog-api-key": os.environ["LLM_API_KEY"].strip()}, timeout=aiohttp.ClientTimeout(total=TIMEOUT_S)) as r:
        if r.status != 200:
            llm_status.note(r.status)
            raise RuntimeError(f"http_{r.status}")  # the body is never logged: it may echo the request
        data = await r.json()
    cand = data["candidates"][0]
    chunks = (cand.get("groundingMetadata") or {}).get("groundingChunks") or []
    return "".join(p.get("text", "") for p in cand["content"]["parts"]), [(c.get("web") or {}).get("title", "") for c in chunks]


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
    if not available():
        return None, "no_key"
    topic = clean_topic(topic)
    if len(topic) < 3 or not sources:
        return None, "no_topic"
    base = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
    system = (
        "You explain one thing to a shopper in a shop, using web search. Answer in "
        f"{chat.LANGUAGE_NAME.get(base, 'English')} in at most three short, plain sentences, in your own words. "
        "Say only what the sources say. No lists, no markdown, no links, no prices, no offers, and never name a brand, a model or a shop."
    )
    question = f"Explain for a shopper choosing a product: {topic}"
    try:
        if llm.router() == "openrouter":
            text, cited = await _openrouter(http, system, question, sources)
        else:
            text, cited = await _google(http, system, question)
    except RuntimeError as e:
        return None, str(e)
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        return None, type(e).__name__
    kept: list[str] = []
    for sentence in _SENT.split(_CITATION.sub("", text).strip()):  # a long answer is cut at a sentence end, not thrown away
        if len(kept) == MAX_SENTENCES or len(" ".join([*kept, sentence])) > MAX_CHARS:
            break
        kept.append(sentence)
    text = " ".join(kept) or text.strip()
    site = next((s for s in (domain_ok(host, sources) for host in cited) if s), None)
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
