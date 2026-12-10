"""Open conversation under guardrails (the Gemini hybrid).

The brain answers everything it understands. Only for what the rules do NOT understand (small talk beyond hello, a question
about the place or the products) is Gemini asked, and then it may do exactly one of two things:

  forward  -> not for me: the brain handles the sentence as always;
  chat     -> a short, general answer, which is spoken only if it passes `is_safe`, and is always followed by the brain's own
              current question so the conversation carries on.

Whatever Gemini says is checked by code, not trusted to a prompt: no numbers, currency, prices, availability, orders, payments,
promises or links, at most two short sentences. A reply that fails the check is thrown away and the sentence goes to the brain.
Any error or delay (5 s) also goes to the brain. Gemini never sees or states a price and never says yes or no for the customer.
"""
from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass, field

import aiohttp

import llm
import llm_status  # noqa: F401  (kept for callers that read it through chat)

from role import Role, style_block
from sales import FOCUS, Shop, clean_need, clean_topic

log = logging.getLogger("aiva.chat")

GEMINI_URL = llm.GEMINI_URL
ROUTER_TIMEOUT_S = 5.0
MAX_CHARS = 220
MAX_SENTENCES = 2

# Words and symbols that must never come out of the model: the store speaks for money, availability and orders.
_FORBIDDEN = re.compile(
    r"[₹$€£%@]|\d|https?://|www\."
    r"|\b(?:rs|inr|rupees?|rupaye|rupay|paise|dollars?|prices?|priced|pricing|costs?|fares?|fees?|charges?|charged|free|discounts?|offers?|deals?"
    r"|cheap|cheaper|cheapest|expensive|pay|paid|paying|payment|refunds?|confirm\w*|orders?|ordered|book|booked|booking|reserve\w*|total"
    r"|available|availability|in stock|out of stock|sold out|guarantee\w*|promise\w*|warranty|upi|qr|card|cash"
    # numbers said in words, in English and in Roman Hindi ("forty", "chalees"): a price or a count can hide in words as well as digits
    r"|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen"
    r"|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|crore"
    r"|ek|teen|char|chaar|paanch|panch|chhe|chhah|saat|aath|nau|das|gyarah|barah|bees|tees|chalees|chaalis|pachaas|saath|sattar|assi|nabbe|sau|hazaar"
    # prices and tickets in Roman Hindi, and the things only the store may say about a ticket
    r"|muft|mufat|keemat|kimat|daam|paisa|paisay|sasta|mehenga|sirf|keval|only|ready|done|sorted|issued|printed|receipt)\b"
    r"|रुपय|कीमत|दाम|मूल्य|भुगतान|मुफ्त|मुफ़्त|छूट|ऑर्डर|पेमेंट|बुक|टोटल|उपलब्ध|गारंटी|वादा"
    r"|ரூபாய்|ரூபா|விலை|கட்டணம்|இலவசம்|பணம்|ஆர்டர்|கிடைக்கும்|தள்ளுபடி|உத்தரவாதம்",
    re.IGNORECASE,
)

# An opening "yes" or "sure" reads as agreeing to what the customer asked for, and only the store may agree to an order.
_AFFIRMATION_FIRST = re.compile(
    r"^\W*(?:yes|yeah|yep|sure|of course|absolutely|certainly|definitely|ji haan|bilkul|zaroor|बिल्कुल|ज़रूर|जी हाँ)(?:\W|$)",
    re.IGNORECASE,
)

# What a customer may say that must never leave the kiosk for a language model: phone numbers and other digit runs, emails,
# names, addresses, cards and codes. Such sentences go to the store's own brain, which keeps them (masked) on its own side.
_PERSONAL = re.compile(
    r"\d{4,}|\d(?:[\s-]?\d){5,}|@"
    r"|\b(?:my name|name is|i am called|i live|my address|address is|phone|mobile|contact number|aadhaar|aadhar|pan card|otp|password|passcode|pin code|pincode|cvv|account number"
    r"|mera naam|meri naam|mera nam|naam hai|main rehta|main rehti|mera pata|mera number)\b"
    r"|मेरा नाम|मेरी नाम|नाम है|मैं रहता|मैं रहती|मेरा पता|मेरा नंबर|फोन|फ़ोन|मोबाइल|आधार|पासवर्ड"
    r"|என் பெயர்|பெயர்|முகவரி|தொலைபேசி|மொபைல்|ஆதார்",
    re.IGNORECASE,
)


# A round amount of money ("up to 60000", "the 4990 one", "1,00,000") is a budget or a price, not a phone number, a code or a card.
_AMOUNT = re.compile(r"(?<![\d-])(?<!\d )(?:[1-9]\d{2,3}0|[1-9]\d{2}000)(?![\d-])(?! \d)")


def has_personal_data(text: str) -> bool:
    """True when the customer's sentence carries something personal; it is then never sent to the model."""
    return _PERSONAL.search(_AMOUNT.sub(" ", text or "")) is not None


_SENTENCE_END = re.compile(r"(?<=[.!?।])\s+")


def is_safe(reply: str) -> bool:
    """True only for a short, general reply with nothing the store must say itself."""
    text = (reply or "").strip()
    if not text or len(text) > MAX_CHARS:
        return False
    if len([s for s in _SENTENCE_END.split(text) if s.strip()]) > MAX_SENTENCES:
        return False
    if "?" in text or "？" in text or "؟" in text:
        return False  # the store asks the next question; two questions at once confuse the customer
    if _AFFIRMATION_FIRST.search(text):
        return False
    return _FORBIDDEN.search(text) is None


def last_sentence(text: str | None) -> str:
    """The last sentence of what the brain said, which is usually its question."""
    parts = [s for s in _SENTENCE_END.split((text or "").strip()) if s.strip()]
    return parts[-1] if parts else ""


LANGUAGE_NAME = {
    "en": "English",
    "hi": "Hindi in Devanagari script",
    "hinglish": "Hinglish: Hindi written in Latin letters, the way people text it",
    # Everyday speech, not textbook language: the formal written Tamil (நீங்கள், வேண்டும், செல்ல, அல்லது) sounds like a newsreader at a counter.
    "ta": "everyday spoken Tamil of Chennai, in Tamil script: நீங்க, வேணும், போகணும், இல்லன்னா, endings like -ங்க, and common English words (டிக்கெட், ஸ்டேஷன், லைன், ஆட்டோ) written in Tamil script as people say them; never formal or literary written Tamil",
    "thanglish": "Thanglish: everyday spoken Chennai Tamil written in Latin letters, the way young people text it (neenga, venum, ponum, illa na, -nga endings), with words like ticket, station and line left in English",
}
PLACE = {
    "ticketing": "a metro ticket counter (stations, single, return and day-pass tickets)",
    "tv-retail": "a television showroom",
    "chennai-metro": "a Chennai Metro ticket counter (stations, single and return tickets)",
}

SYSTEM = """You are the voice of a self-service kiosk at {place}. A customer is talking to it. Another system (the store) handles every purchase, choice, price, payment and call for staff; you never do.

Decide for the customer's last sentence:
- kind = "forward" when it is about buying, choosing, a detail of their order, a price, paying, a correction, calling a person, or you are not sure. Then reply must be an empty string.
- kind = "chat" ONLY for small talk or a general question that needs no store facts (for example who you are, how the kiosk works, what a metro station or a kind of screen is in general, thanks). Then reply is one or two SHORT sentences in the customer's language ({language}).
- You cannot see or check anything: not the weather, the time, queues, the place, the news, or the customer. If asked about something you cannot know, say briefly that you cannot check that. Never state a fact about the present moment or about this location.

`visit`, when given, is what was said and learnt earlier in this visit: use it to understand the sentence and to fit the answer to them.

Hard rules for a chat reply: no numbers or digits at all, never mention prices, costs, fares, offers, discounts, stock or availability, never say anything about the customer's order, payment, confirmation or tickets or TVs being available, never promise anything, never answer yes or no for the customer, no links. If you would need any of that, use "forward". Never ask a question yourself and do not use a question mark; the store asks the next question."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "kind": {"type": "STRING", "enum": ["chat", "forward", "guide", "nearest", "advise", "explain"]},
        "reply": {"type": "STRING"},
        "place_ids": {"type": "ARRAY", "items": {"type": "STRING"}},
        "station_id": {"type": "STRING"},
        "distance": {"type": "STRING", "enum": ["near", "far", "none"]},
        "place": {"type": "STRING"},
        "item_ids": {"type": "ARRAY", "items": {"type": "STRING"}},
        "focus": {"type": "ARRAY", "items": {"type": "STRING"}},
        "need": {"type": "STRING"},
        "topic": {"type": "STRING"},
    },
    "required": ["kind", "reply"],
}


@dataclass
class Routed:
    kind: str  # "chat", "guide" or "forward"
    reply: str = ""
    place_ids: list = field(default_factory=list)  # guide only: ids from the dataset's list of places, best first
    station: str = ""  # nearest only: a station id from the dataset
    distance: str = ""  # nearest only: near | far | none
    place: str = ""  # nearest only: the place, in the customer's words (cleaned)
    item_ids: list = field(default_factory=list)  # advise only: ids from the in-stock list, best first
    focus: list = field(default_factory=list)  # advise only: which details matter to this customer (a fixed list)
    need: str = ""  # advise only: what the customer needs, in their words (cleaned)
    topic: str = ""  # explain only: what to look up, in their words (cleaned)
    why: str = ""  # for the log: why it was forwarded


GUIDE_RULE = """
- kind = "guide" when the customer asks for a recommendation or how to get to somewhere that is NOT a station: what to visit or see, where to shop or eat, a museum, beach, temple, mall, park, hospital, college, or how to reach a named place by metro. Then reply must be an empty string and place_ids lists one or two ids, best first, taken ONLY from this list (id | name | near station | good for):
{catalog}
Choose by what the customer wants (their interest, with kids, in the evening). If nothing on the list fits, use "forward"."""


NEAREST_RULE = """
- kind = "nearest" when the customer asks which metro station is nearest to, or how to get by metro to, a place, area, hospital, college, mall, temple or address that is NOT itself a metro station and is NOT in the list above. Then reply is empty and you ALWAYS fill all of station_id, distance and place: station_id is the id of the metro station nearest to it, chosen ONLY from this list (id | name), place is the place's name in the customer's own words (a few words), and distance is "near" if the station is a short walk from it, "far" if it is a fair distance (an auto or bus helps), or "none" if there is no metro station reasonably close (still give the nearest). If you do not know where the place is, use "forward".
{stations}"""


ADVISE_RULE = """
- kind = "advise" when the customer asks which TV to get, for a suggestion, or which of our TVs is better for something (a small bedroom, cricket with family, a bright hall), and it is NOT a plain command the store handles. Then reply is empty, item_ids lists one id, or two only when the second is a really different choice (cheaper, bigger, or better in a detail that matters to them), best first, taken ONLY from this list (id | name | size | panel | refresh rate | sound | OS | price), need is what they need in their own words (a few words), and focus lists up to three of: size, panel, hz, sound_w, os, brand, the details that matter most for them. If nothing on the list fits, use "forward".
{shop}"""

EXPLAIN_RULE = """
- kind = "explain" when the customer asks what a TV term or technology means, whether it is worth it, or how two technologies differ (OLED, QLED, 120 Hz, HDR, Dolby, Google TV, panel types) and it is general knowledge, not about one of our TVs. Then reply is empty and topic is their question in a few words, for example "OLED versus QLED"."""


async def route(
    http: aiohttp.ClientSession,
    text: str,
    lang: str,
    pack: str,
    question: str,
    catalog: str | None = None,
    stations: str | None = None,
    role: Role | None = None,
    shop: Shop | None = None,
    visit: dict | None = None,
) -> Routed:
    """Ask Gemini whether this is small talk. Never raises: every failure is 'forward', so the brain answers."""
    if has_personal_data(text):
        return Routed("forward", why="personal")  # checked first: nothing personal is ever sent to the model
    if not llm.configured():
        return Routed("forward", why="no_key")
    place = role.place if role and role.place else PLACE.get(pack, "a kiosk")
    can_explain = bool(role and role.has("explain") and role.web_enabled)
    rules = (
        (GUIDE_RULE.format(catalog=catalog) if catalog else "")
        + (NEAREST_RULE.format(stations=stations) if stations else "")
        + (ADVISE_RULE.format(shop=shop.for_model()) if shop else "")
        + (EXPLAIN_RULE if can_explain else "")
    )
    body = {
        "systemInstruction": {"parts": [{"text": SYSTEM.format(place=place, language=LANGUAGE_NAME.get(lang, "English")) + style_block(role) + rules}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps({"customer_said": text[:300], "kiosk_just_asked": question, **({"visit": visit} if visit else {})}, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 220, "responseMimeType": "application/json", "responseSchema": SCHEMA},
    }
    data, why = await llm.generate(http, body, ROUTER_TIMEOUT_S)
    if data is None:
        return Routed("forward", why=why)
    try:
        parsed = json.loads(data["candidates"][0]["content"]["parts"][0]["text"])
    except Exception as e:  # a reply of the wrong shape
        return Routed("forward", why=type(e).__name__)
    if parsed.get("kind") == "guide" and catalog:
        allowed = {line.split(" | ")[0] for line in catalog.splitlines()}
        ids = [i for i in (parsed.get("place_ids") or []) if isinstance(i, str) and i in allowed][:2]  # an id the model made up is dropped
        return Routed("guide", place_ids=ids) if ids else Routed("forward", why="no_place")
    if parsed.get("kind") == "nearest" and stations:
        # the model may answer with the id or with the station's name: accept both, as long as it is one of OUR stations
        slug = lambda s: re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")  # noqa: E731
        by = {}
        for line in stations.splitlines():
            sid_, _, name_ = line.partition(" | ")
            by[slug(sid_)] = sid_
            by[slug(name_)] = sid_
        sid = by.get(slug(parsed.get("station_id", "")))
        dist = parsed.get("distance")
        place = re.sub(r"[^\w\s.'&-]", "", str(parsed.get("place", ""))).strip()[:40]  # the customer's words, cleaned: letters, digits, spaces, . ' & -
        if dist not in ("near", "far", "none"):
            dist = "far"  # the model left it out: say the cautious thing, "a fair distance", rather than promise a short walk
        if sid:
            return Routed("nearest", station=sid, distance=dist, place=place if len(place) >= 2 else "")  # no place: the answer says "that place"
        return Routed("forward", why="no_station")
    if parsed.get("kind") == "advise" and shop:
        ids = [i for i in (parsed.get("item_ids") or []) if isinstance(i, str) and i in shop.items][:2]  # an id the model made up is dropped
        focus = [f for f in (parsed.get("focus") or []) if f in FOCUS][:3]
        return Routed("advise", item_ids=ids, focus=focus, need=clean_need(parsed.get("need", ""))) if ids else Routed("forward", why="no_item")
    if parsed.get("kind") == "explain" and can_explain:
        topic = clean_topic(parsed.get("topic", ""))
        return Routed("explain", topic=topic) if len(topic) >= 3 else Routed("forward", why="no_topic")
    if parsed.get("kind") != "chat":
        return Routed("forward", why="model_forwarded")
    reply = str(parsed.get("reply", "")).strip()
    if not is_safe(reply):
        log.info("chat reply refused by the guard")  # what was said is not logged
        return Routed("forward", why="guard")
    return Routed("chat", reply)
