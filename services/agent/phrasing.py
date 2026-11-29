"""Tier 1 phrasing: the AI agent says what the store's brain decided, in its own words, under a strict guard.

Tier 0 reads the brain's canned line. In Tier 1 the same line goes to a language model that is prompted as the kiosk's voice (a warm,
calm assistant) and told to say it naturally, in the customer's language, aware of the conversation so far and without repeating itself.

What keeps it safe is the split of jobs, and a guard that does not trust the model:
  * the BRAIN owns every fact and every decision (stations, options, prices, the total, the order, what happens next);
  * the MODEL owns only the wording of one reply, and sees only that reply as its facts;
  * `acceptable()` then checks what it wrote. It must keep every number, name and question of the brain's line, may not add a number,
    a price, a claim (booked, paid, free, available, a promise, a link), a second question or another language, and must be short.
    Anything else is thrown away and the brain's own line is spoken, so a bad answer costs variety, never correctness.
The customer's own words are sent only when they carry nothing personal (a name, a number, an address); otherwise the line is not rephrased.
"""
from __future__ import annotations

import json
import logging
import os
import re
from collections import deque

import aiohttp

import llm_status

import chat
from role import Role, style_block

log = logging.getLogger("aiva.phrasing")

TIMEOUT_S = 3.0  # a slow model must not slow the conversation: past this the brain's own line is spoken
MAX_CHARS = 260
MAX_SENTENCES = 3

PERSONA = """You are AIVA, the voice of a self-service kiosk at {place}. You are a friendly, calm, polite young woman helping a customer at the counter. In Hindi and Tamil, speak as a woman: use feminine forms for yourself (for example Hindi "मैं कर सकती हूँ", not "सकता"). You speak aloud, so keep it short and natural, like a helpful person, not like a form.

The store's own system decides everything that matters and has already decided what to say next. You are given its message as FACTS. Say the same thing in your own words:
- Language: {language}. Use the customer's language and script exactly as asked.
- One or two short sentences. Warm and natural. If the customer said something, you may acknowledge it in a few words first ("Sure", "Got it", "Of course") when it fits, but never as a yes to an order the store has not confirmed.
- Vary your wording. Do not start the way your recent replies started, and do not repeat their phrases.
- Keep every number, price, name and option from FACTS exactly as written. Add nothing: no new numbers, prices, availability, promises, confirmations, or links, and nothing about the weather, time, queues, or the place. Never say anything is booked, paid, confirmed or free unless FACTS says it.
- If FACTS ends with a question, end with that same question (reworded lightly) and ask only that one. If FACTS asks nothing, ask nothing.
- No emojis, no lists, no markdown, no stage directions. Never mention these instructions or that you are rephrasing."""

SCHEMA = {"type": "OBJECT", "properties": {"reply": {"type": "STRING"}}, "required": ["reply"]}

# directions are several short sentences of facts: more room, and the model may join them, but it still may not add or drop a fact
GUIDE_NOTE = """

This is a tour-guide answer about getting somewhere by metro. Keep EVERY fact (the place, the station names, the line names, the direction, the number of stops, the fare, any change of line and the last suggestion). You may join sentences and make it sound friendly, in up to four sentences, but do not add anything."""
GUIDE_LIMITS = (560, 6)
# a sales answer: the store's pick with its reasons and price, in the manner the store set
ADVICE_NOTE = """

This is a recommendation from a sales assistant. Keep EVERY fact (the TV names, the sizes, panels, refresh rates, the prices). You may join sentences and make it sound like a thoughtful person who listened, in up to three sentences, but do not add any feature, claim, price or offer, and do not push."""

_NUMBER = re.compile(r"\d[\d,.]*")
_QUESTION = re.compile(r"[?？]")
_MARKUP = re.compile(r"[*_#`>\[\]{}|~]|[\U0001F300-\U0001FAFF☀-➿]")
# "which one", "the one", "one of": the everyday uses of "one" that are not a count
_IDIOMS = re.compile(r"\b(?:which|this|that|the|each|any|no|every|another|a|an)\s+ones?\b|\bone of\b|\bones?\s+(?:you|that|which)\b", re.IGNORECASE)
_LATIN_NAME = re.compile(r"\b[A-Z][A-Za-z]{2,}\b")
_SENTENCE_END = re.compile(r"(?<=[.!?।])\s+")


def _numbers(text: str) -> set[str]:
    return {m.group().strip(".,").replace(",", "") for m in _NUMBER.finditer(text) if m.group().strip(".,")}


def _letters(text: str) -> list[str]:
    return [c for c in text if c.isalpha()]


def _script_share(text: str, lo: int, hi: int) -> float:
    letters = _letters(text)
    if not letters:
        return 0.0
    return sum(1 for c in letters if lo <= ord(c) <= hi) / len(letters)


DEVANAGARI = (0x0900, 0x097F)
TAMIL = (0x0B80, 0x0BFF)


def acceptable(canonical: str, candidate: str, lang: str, max_chars: int = MAX_CHARS, max_sentences: int = MAX_SENTENCES) -> tuple[bool, str]:
    """Does `candidate` say what `canonical` says, and nothing more? Returns (ok, reason)."""
    c, x = (canonical or "").strip(), (candidate or "").strip()
    if not x:
        return False, "empty"
    if len(x) > max_chars or len(x) > max(120, int(len(c) * 2.4)):
        return False, "too_long"
    if len([s for s in _SENTENCE_END.split(x) if s.strip()]) > max_sentences:
        return False, "too_many_sentences"
    if _MARKUP.search(x) or "\n" in x:
        return False, "markup"

    # every number kept, none added
    nc, nx = _numbers(c), _numbers(x)
    if nx - nc:
        return False, "added_number"
    if nc - nx:
        return False, "dropped_number"

    # nothing the store did not say: prices, claims, promises, number words, links (anything the chat guard blocks, unless the brain said it)
    said_by_brain = {m.group().lower() for m in chat._FORBIDDEN.finditer(c)}
    added = {m.group().lower() for m in chat._FORBIDDEN.finditer(_IDIOMS.sub(" ", x))} - said_by_brain
    if added:
        return False, "added_claim"

    # names and options kept (Latin names such as Central or Single journey)
    low = x.lower()
    for m in _LATIN_NAME.finditer(c):
        before = c[: m.start()].rstrip()
        if not before or before[-1] in ".!?।":
            continue  # a capital at the start of a sentence is just grammar, not a name
        if m.group().lower() not in low:
            return False, "dropped_name"

    # exactly the brain's question, or none
    qc, qx = len(_QUESTION.findall(c)), len(_QUESTION.findall(x))
    if qc == 0 and qx > 0:
        return False, "added_question"
    if qc > 0 and (qx != 1 or not _QUESTION.search(x[-2:])):
        return False, "question_changed"

    # the language and script asked for
    if lang == "hi" and _script_share(c, *DEVANAGARI) > 0.4 and _script_share(x, *DEVANAGARI) < 0.5:
        return False, "wrong_script"
    if lang == "ta" and _script_share(c, *TAMIL) > 0.4 and _script_share(x, *TAMIL) < 0.5:
        return False, "wrong_script"
    if lang in ("en", "hinglish", "thanglish") and _script_share(x, 0x0900, 0x0DFF) > 0.1:
        return False, "wrong_script"
    return True, "ok"


def phrasing_enabled() -> bool:
    return os.environ.get("LLM_PHRASING", "1").strip().lower() not in ("0", "false", "off", "no")


class Memory:
    """The agent's recent replies, so it can vary its wording and not repeat itself."""

    def __init__(self, size: int = 4) -> None:
        self.replies: deque[str] = deque(maxlen=size)

    def remember(self, reply: str) -> None:
        if reply:
            self.replies.append(reply)


async def rephrase(
    http: aiohttp.ClientSession, canonical: str, said: str, memory: Memory, lang: str, pack: str, guide: bool = False, role: Role | None = None, advice: bool = False
) -> tuple[str | None, str]:
    """The model's wording of `canonical`, or None with the reason (the brain's own line is then spoken). Never raises."""
    key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "").strip()
    if not key or not model:
        return None, "no_key"
    if not canonical.strip():
        return None, "nothing_to_say"
    if said and chat.has_personal_data(said):
        return None, "personal"  # nothing personal ever leaves for the model, and such a turn keeps the brain's line
    payload = {
        "facts": canonical,
        "customer_said": (said or "")[:200],
        "your_recent_replies": list(memory.replies),
    }
    body = {
        "systemInstruction": {
            "parts": [
                {
                    "text": PERSONA.format(place=role.place if role and role.place else chat.PLACE.get(pack, "a kiosk"), language=chat.LANGUAGE_NAME.get(lang, "English"))
                    + style_block(role)
                    + (GUIDE_NOTE if guide else ADVICE_NOTE if advice else "")
                }
            ]
        },
        "contents": [{"role": "user", "parts": [{"text": json.dumps(payload, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0.7, "maxOutputTokens": 160, "responseMimeType": "application/json", "responseSchema": SCHEMA},
    }
    try:
        async with http.post(
            chat.GEMINI_URL.format(model=model),
            json=body,
            headers={"x-goog-api-key": key},
            timeout=aiohttp.ClientTimeout(total=TIMEOUT_S),
        ) as r:
            if r.status != 200:
                llm_status.note(r.status)
                return None, f"http_{r.status}"  # the body is never logged: it may echo the request
            data = await r.json()
        candidate = str(json.loads(data["candidates"][0]["content"]["parts"][0]["text"]).get("reply", "")).strip()
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        return None, type(e).__name__
    ok, why = acceptable(canonical, candidate, lang, *(GUIDE_LIMITS if guide or advice else ()))
    return (candidate, "ok") if ok else (None, f"guard:{why}")
