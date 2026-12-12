"""Tier 1 assistants that DRIVE the screen: the model decides what to show by calling tools, the store's engine runs them.

The customer says "bring me all the TVs", "compare the two cheapest", "I'll take the Nova", or at the metro "how do I get to Guindy", "which station is
nearest to Apollo Hospital", "show me the Blue Line stations", "two returns to Egmore": a language model picks the tool, the store runs it, and the
screen follows what comes back. The model then says a few warm words about what it is now showing.

Two tool sets share one loop: SalesTools (TVs and extras) and MetroTools (stations, trips, routes, tickets). What keeps it safe is the same split as
everywhere else, and a guard that does not trust the model:
  * the ENGINE owns every state change (cards, the cart, the destination) and runs `ui` actions against the real catalogue: an id that does not exist
    does nothing, a value is checked like one spoken, nothing here can reach payment;
  * every FACT comes from code: prices from the catalogue, routes, stops and fares from the metro dataset (metro.py). The model only picks ids;
  * its words are checked by `reply_ok`: numbers only from what the tools returned, only the store's names, no claim it did not make, short, one
    question at most, in the customer's language. A reply that fails is replaced by the store's own line;
  * if the model calls no tool, this does nothing and the usual path (rules, small talk, advice) answers.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
from collections.abc import Callable
from dataclasses import dataclass

import aiohttp

import llm
import llm_status  # noqa: F401

import chat
import phrasing
import sales
import webexplain
from brain import Brain
from metro import Metro
from role import Role

log = logging.getLogger("aiva.shopper")

MAX_TOOL_CALLS = 3  # per customer sentence
BUDGET_S = 14.0
CALL_TIMEOUT_S = 8.0  # the lighter Gemini models can take 5 to 7 s under load
MAX_CHARS = 380
MAX_SENTENCES = 3
# A salesperson has something to say: the answer, the reason that matters to this customer, one suggestion. Three sentences cut that off.
SALES_LIMITS = (460, 4)  # about 25 seconds of speech at the very most

def store_line_first(selling: bool = False) -> bool:
    """After the tools ran: say the store's own line at once (one model call, about half a second sooner), or let the model word it. The metro counter takes the
    store's line; a salesperson speaks for itself, because the store's lines ("Here are 3 that fit") sell nothing. AIVA_REPLY_WORDING=store|model forces one."""
    setting = os.environ.get("AIVA_REPLY_WORDING", "").strip().lower()
    return setting == "store" if setting in ("store", "model") else not selling

# What a customer says when they want to know something, as against answering the store's question.
_ASKING = re.compile(
    r"\b(?:what|why|which|how|difference|better|tell me|explain|does (?:it|this|that)|is (?:it|this|that|there)|do i (?:really )?(?:need|want)|should i|waste|worth|warranty)\b"
    r"|क्या|क्यों|कौन|कैसे|என்ன|ஏன்|எது|எப்படி",
    re.IGNORECASE,
)
_YES_FIRST = re.compile(r"^\W*(?:yes|yeah|yep|ok|okay|sure|haan|ha|aama)\b", re.IGNORECASE)


_YES_NO_FIRST = re.compile(r"^\W*(?:yes|yeah|yep|ok|okay|sure|no|nope|haan|ha|nahi|aama|illa|हाँ|हां|नहीं|ஆமா|இல்ல)", re.IGNORECASE)


def is_yes_or_no(text: str) -> bool:
    return _YES_NO_FIRST.search((text or "").strip()) is not None


# "Here are all the stations, shown on your screen": only true when a tool has just put them there.
_SCREEN_CLAIM = re.compile(r"\b(?:shown|showing|displayed|listed|you can see|see (?:them|it|that))\b[^.?!]*\b(?:on|in) (?:your|the|this) (?:screen|display)\b|\bon (?:your|the) screen\b", re.IGNORECASE)


def claims_the_screen_changed(said: str) -> bool:
    return _SCREEN_CLAIM.search(said or "") is not None


def is_asking(text: str) -> bool:
    """A question by its words, or by its question mark (unless it opens with a yes: "yes, go ahead?")."""
    x = (text or "").strip()
    return _ASKING.search(x) is not None or (x.endswith("?") and not _YES_FIRST.search(x))


# "Can you list all the movies?", "can you change my seats?", "another film": the customer wants to leave this step. The store's rules do that
# (same words as in apps/web/src/engine/engine.ts); asked as a question it must not be only answered.
_ASKS_ABOUT = re.compile(r"\b(?:how|what|when|why|which|better|long|rating|story)\b|\bis (?:it|this|that)\b", re.IGNORECASE)
_LEAVES_STEP = re.compile(
    r"\b(?:list|show|see|tell me|what|which)\b[^.?!]*\b(?:movies|films)\b|\b(?:other|another|different) (?:movie|film)s?\b|\bchange (?:the |my )?(?:movie|film)\b"
    r"|\b(?:all|sab|saari|sari|dusri|doosri|aur) (?:movies?|films?)\b|\b(?:movie|film)s? (?:list|dikhao|dikhaiye|badlo)\b|\b(?:go|take me|get me|bring me) back\b"
    r"|\b(?:change|different|other|another)(?: the| my)? (?:seats?|time|show ?time|timing)\b|\b(?:list|show)(?: me)?(?: all)?(?: the| your)? (?:(?:all|other|more) )?(?:menu|products|items|options)\b"
    r"|(?:सारी|सभी|दूसरी) ?(?:फिल्म|फ़िल्म|मूवी)|(?:फिल्म|फ़िल्म|मूवी)[ें]* ?(?:बदल|दिखा)|(?:வேறு|எல்லா|மற்ற) ?(?:படம்|படங்கள்)",
    re.IGNORECASE,
)


# "Can you list me all the metro stations first?", "show the other stations", "change the station": at the metro counter that is a request to see the
# list again (the order is dropped, nothing is paid), however far the ticket has got. The words of the model are never enough for it: only a tool changes the screen.
_WANTS_STATIONS = re.compile(
    r"\b(?:list|show|see|display|give)\b[^.?!]*\b(?:stations?|stops?|destinations?)\b|\b(?:all|other|another|different|more)(?: the| of the)?(?: metro)? (?:stations?|stops?|destinations?)\b"
    r"|\bchange (?:the |my )?(?:station|stop|destination)\b|(?:सारे|सभी|दूसरे|और) ?(?:स्टेशन|स्टेशनों)|(?:स्टेशन|स्टेशनों) ?(?:दिखा|बदल)"
    r"|(?:எல்லா|மற்ற|வேறு) ?(?:ஸ்டேஷன்|நிலையங்கள்|நிலையம்)|(?:ஸ்டேஷன்|நிலையங்கள்) ?(?:காட்டு|மாத்து)",
    re.IGNORECASE,
)


def wants_stations(text: str) -> bool:
    return _WANTS_STATIONS.search(text or "") is not None


def leaves_the_step(text: str, labels: list[str], held: list[str]) -> bool:
    """Asks for the choices, to go back or to change seats, or names a film other than the one chosen (`held`: the order's lines)."""
    def flat(words: str) -> str:
        return " " + " ".join(re.findall(r"\w+", words.lower())) + " "
    if _LEAVES_STEP.search(text or ""):
        return True
    if _ASKS_ABOUT.search(text or ""):
        return False
    titles = [label for label in labels if not any(line.startswith(label) for line in held)]
    heard = flat(text or "")
    return any(flat(re.sub(r"^the ", "", label.lower())) in heard for label in titles)


# Asking for advice or a fact ("which one would you pick for us", "should I take the 750?") is not choosing, whatever the model makes of it.
_ONLY_ASKING = re.compile(
    r"^\W*(?:(?:and|so|but|okay|ok)\W+)?(?:what|why|which|how|is|are|does|should|tell me|explain)\b|\bwould you (?:pick|choose|take|suggest|recommend)\b|\bshould (?:i|we)\b"
    r"|\bdo (?:you|i|we) (?:think|need|really|reckon|feel|believe)\b|\b(?:will|would|could|can) (?:it|this|that) (?:fit|work|be|go)\b|\b(?:right|good|best|wrong|bad) (?:choice|pick|one|idea|decision)\b|\bworth it\b"
    r"|\b(?:kaun ?sa|konsa|kyun)\b|कौन|क्यों|कैसे|எது|ஏன்|எப்படி",
    re.IGNORECASE,
)


def only_asking(text: str) -> bool:
    """A question that must not put anything in the order. "Which one is best? Add it" is adding."""
    return _ONLY_ASKING.search((text or "").strip()) is not None and not is_adding(text)


# "yes, add the jar": more than a yes, so the rules (which would read only the yes and go on to payment) must not be the ones to take it
_ADDING = re.compile(r"\b(?:add|include|also|as well)\b|जोड़|भी दे|சேர்", re.IGNORECASE)


def is_adding(text: str) -> bool:
    return _ADDING.search(text or "") is not None


def store_asks(line: str) -> str:
    """What the store is asking in its line: from its first question to the end ("Add a jar for ₹599? Yes or no?"), else its last sentence."""
    sentences = [s for s in phrasing._SENTENCE_END.split((line or "").strip()) if s.strip()]
    first = next((i for i, s in enumerate(sentences) if phrasing._QUESTION.search(s)), len(sentences) - 1)
    if first > 0 and len(sentences[first].split()) <= 3:
        first -= 1  # "An extra jar for ₹599 more. Yes or no?": the question means nothing without the sentence before it
    return " ".join(sentences[first:]) if sentences else ""


# "seventy-five watt" for 750 gets past a check of digits, so a salesperson's big numbers must be written as digits
_SPELLED = re.compile(r"\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|crore)\b", re.IGNORECASE)


def _plain_words(sentence: str) -> set[str]:
    return set(re.findall(r"\w+", re.sub(r"\brs\b|₹", " ", sentence.lower())))


def claims_an_add_that_is_not_there(said: str, cart: list[str], extras: list[str]) -> bool:
    """"I have added the jar" is spoken only when the jar is in the cart."""
    if not re.search(r"\b(?:(?:i have|i've|i) (?:added|selected)|added (?:the|it|this|that|your|an?)\b|(?:is|now) in your (?:cart|order))", said, re.IGNORECASE):
        return False
    if not cart:
        return True
    low = said.lower()
    there = lambda label: any(line == label or line.startswith(label + " (") for line in cart)  # noqa: E731 - "Latte (Large)" is the latte
    return any(label.split()[-1].lower() in low and not there(label) for label in extras)


_REMOVED = re.compile(r"\b(?:i have|i've|i) (?:removed|taken|took)\b|\b(?:is|has been) removed\b", re.IGNORECASE)


def claims_a_removal_that_did_not_happen(said: str, tools_that_worked: set[str]) -> bool:
    """"I have removed it" is spoken only in the turn that took something out."""
    return _REMOVED.search(said) is not None and not tools_that_worked & {"remove_from_cart", "set_quantity"}


_DONE_ADDING = re.compile(r"\b(?:that'?s all|that is all|that'?s it|nothing else|no extras?|no more|done|finished?|check ?out|pay|bill|go ahead|proceed|confirm|book it|complete)\b|बस|போதும்", re.IGNORECASE)
_YES_WORD = re.compile(r"^\W*(?:yes|yeah|yep|sure|ok|okay|please|why not|haan|ha|aama)\b", re.IGNORECASE)


def _asked_for_extra(said: str, extra_id: str, tools: object) -> bool:
    """An extra goes into the order only when the customer named it ("add a soundbar", "with a wall mount") or said yes while the store was offering it. The model
    may not add the add-on it has just heard of on its own."""
    if not isinstance(tools, SalesTools):
        return True
    extra = tools.extras.get(extra_id)
    if extra is None:
        return False
    if _YES_WORD.search(said or ""):
        return True
    words = [w for w in re.findall(r"[a-z]{4,}", str(extra["label"]).lower()) if w not in ("with", "extra", "your", "this", "that")]
    low = (said or "").lower()
    return any(w in low for w in words) or any(w.rstrip("s") in low for w in words)


_HOW_MANY = re.compile(r"\bmake (?:it|that|them) (?:\d+|one|two|three|four|five)\b", re.IGNORECASE)

# an order of several products: words that change it, in a sentence the rules would otherwise read as a yes or no
_CHANGES_ORDER = re.compile(r"\b(?:another|one more|remove|take out|delete|instead|make (?:it|that|them) (?:\d+|one|two|three|four|five))\b|\btoo\b(?!\s+(?:expensive|costly|much|big|small|loud|noisy))|हटा|நீக்க", re.IGNORECASE)


def changes_the_order(text: str, shop: sales.Shop) -> bool:
    """"A coke too", "remove the jar", "show me the fridges": something other than a yes or a no to "shall I go ahead?"."""
    if is_adding(text) or _CHANGES_ORDER.search(text or "") or _HOW_MANY.search(text or ""):
        return True
    if is_asking(text):
        return False
    named: set[str] = set()
    for item in shop.items.values():
        for value in (item["label"], str((item.get("attrs") or {}).get("category") or "")):
            named |= {w for w in re.findall(r"[a-z]{3,}", value.lower())}
    said = set(re.findall(r"[a-z]{3,}", (text or "").lower()))
    return bool({*said, *(w.rstrip("s") for w in said)} & named)


def then_ask(answer: str, question: str) -> str:
    """The answer, followed by the store's own pending question and no other: the customer's next "yes" is read against that one."""
    asked = [w for w in (_plain_words(s) for s in phrasing._SENTENCE_END.split(question) if s.strip()) if len(w) > 3]
    repeats = lambda s: any(len(_plain_words(s) & w) >= 0.8 * len(w) for w in asked)  # noqa: E731 - the model saying the offer itself, which follows anyway
    kept = [s for s in phrasing._SENTENCE_END.split(answer.strip()) if s.strip() and not phrasing._QUESTION.search(s) and not repeats(s)]
    return " ".join([*kept, question]).strip() if question else " ".join(kept)

# The metro guide is spoken at a counter and its details are on the route card: a reply of 11 seconds made the customer wait for all of it.
METRO_LIMITS = (260, 2)

# Given with the visit's memory (visit.py).
NOISY_SENTENCE_RULE = (
    "\n\nThe microphone can pick up a second voice talking at the same time, so the sentence you get may carry words that were not meant for you: a stray phrase, "
    "a half sentence, a few words of another language. Answer what fits the conversation and the customer's goal, and do not react to the part that does not."
)
VISIT_RULE = (
    "\n\n`visit` is your memory of this visit: what was said, what you know about each person, what they looked at and what they turned down. People are marked "
    "A, B, C for you only: never say a letter or call anyone by it. Use what you know: fit your advice to their needs, do not ask for something already told, "
    "and do not offer again what was declined. `overheard_not_for_you` is what other people nearby were heard saying: it was not said to you and nothing was done about it; use it only to understand the room. If someone asks what they, or the others, said or wanted, answer from `visit` for the person speaking now."
)

RULES = """- If the customer asks to see something, call the matching tool instead of describing it: show it, then talk about it.
- If they only chat, ask for a person or staff, or give a phone number, email or name, call no tool.
- Never state a price, fare, stop count, size or feature from memory: only what {source}. Never invent a brand, station, offer, discount or warranty.
- You never take payment and never say anything is booked, paid, confirmed or free. After a purchase tool the store asks the customer to confirm.
- After the tool result, say {length}. At most one question. No lists, no markdown, no emoji.{style}

Tools return {{"ok", "store_says", "screen"}}. store_says is the store's own line; screen has the state, the cards (id, name, price, details), the comparison and the cart."""

SALES_SYSTEM = """You are AIVA, the salesperson at {place}, talking with a customer who is looking at the kiosk screen. You decide what the screen shows by calling tools; the store's system runs them. You speak aloud: warm and natural, like a good salesperson who knows these products well.

Language: {language}. Use the customer's language and script.

How to work:
- Understand what they mean, not only the words. "The costliest one", "your highest price", "something cheaper", "the 750 watt one", "which is good for chopping vegetables", "enough for four people" are all things you work out from the product list below. Pick the product or products, SHOW them (focus for one, show_items for a few, compare when they want a difference), and answer the question.
- To list a whole kind, or filter by brand or budget, call show_catalog. To return to the list call back_to_list.
- To look at ONE product call focus with its id. Do not compare when they asked about one.
- To compare call compare with two to four ids.
- When they tell you what they need, call set_details with only what they said, and then show what fits so the screen is never empty.
- Call add_to_cart only when they clearly chose that product ("I'll take it", "add that one"), and add_extra only when they clearly said yes to that extra. A question is never a choice. The store then asks them to confirm.
- When they care about something the list does not say (how noisy it is, what it costs to run, how long it lasts), say you do not have that detail. Never guess it, and never compare products on it.
- Write every number in digits (750 watt, Rs 4,990), never in words. Of a warranty say only the years in the list, never what it covers.
- Say of a product only what the list, the screen or a tool result says about it. When they ask why one suits them or what is special about it, use product_details where there is one.
- While they are looking at one kind of product, "the most expensive", "the cheapest" or "the best one" means of that kind. When they ask about price, say the price.
- show_extras lists accessories; add_extra adds one to what they already chose.
- Sell like a person: give the reason that matters for how THEY will use it. When it truly helps, mention one better or cheaper choice, or an extra, once. If you do not know how they will use it, ask, but never ask again something already asked or told earlier in this visit. If they say no, drop it. If the shop has nothing that fits, say so honestly and offer the nearest thing.
- If they ask why they would need an extra the store offered, explain what it is useful for, and then ask the store's question again.{lookup}
""" + RULES + """

Products in stock (id | name | price | details), cheapest first:
{catalog}

Extras you may offer (id | name | price):
{extras}

Details you may set with set_details: {details}"""

LOOK_UP_RULE = """
- For product knowledge that is not in the list below (what a feature means, what matters for a use, how much power a task needs, whether an extra is worth having), call look_up first, then answer in your own words and name the website it came from. Never use it for our prices or stock."""

METRO_SYSTEM = """You are AIVA, the assistant at {place}, talking with a customer who is looking at the kiosk screen. This kiosk is at {here_name} station. You decide what the screen shows by calling tools; the store's system runs them. You speak aloud, so be warm, short and natural, like a helpful local at the station.

Language: {language}. Use the customer's language and script.

How to work:
- When the customer says where they are going (a station), call set_trip with that station's id from the list below. When they say how many are travelling, or describe who comes with them ("me and my wife" is 2, "with my kid make it 3"), call set_trip with passengers, even if no station is named in that sentence. If they have not said how many, leave passengers out and the screen asks; do not assume one. A station that is not in the list is not open yet: say so, do not invent it.
- To show stations (all, one line, or a name) call show_stations. To explain how to get to a station, call route_info. If the customer names where they start ("Koyambedu to Guindy", "from Egmore to the airport"), call route_info with from_station set to the start and station to the end, and do not call set_trip: a ticket bought here always starts at this kiosk's station, so say so if they ask to buy it. For "which station is nearest to <a place that is not a station>", call nearest_station with the id of the nearest station from the list, distance near, far or none (be honest: far if an auto or bus is needed), and the place in their words; if you do not know where the place is, say so and call no tool.
- For "where can I go / what should I see", call suggest_places with one or two place ids from the places list. It also shows the way on screen.
- Call buy_ticket (single or return) only when the customer clearly wants to buy and the destination is already set; if not, ask where they are going. When one sentence gives the destination, the count and the kind ("two return tickets to Egmore for tomorrow"), call set_trip (with passengers and when) and then buy_ticket in the same turn, so the screen goes straight to the confirmation. If they give no kind ("two tickets to Egmore"), call only set_trip: the screen shows single and return to choose from.
""" + RULES + """

Stations that are open (id | name | lines):
{stations}

Places you may suggest (id | name | near | good for):
{places}"""


def _decl(name: str, description: str, props: dict | None = None, required: list | None = None) -> dict:
    d: dict = {"name": name, "description": description}
    if props is not None:
        d["parameters"] = {"type": "OBJECT", "properties": props, **({"required": required} if required else {})}
    return d


LOOK_UP_DECL = _decl(
    "look_up",
    "Look up general product knowledge on trusted websites: what a feature means, what suits a use, why an extra helps. Not our prices or stock.",
    {"question": {"type": "STRING", "description": "a few words, for example 'mixer grinder wattage for chopping vegetables'"}},
    ["question"],
)


NO_OFFER_RULE = """

This counter does not offer extras: never suggest an extra or accessory yourself. If they ask for one, add it."""


NO_QUESTIONS_RULE = "\n\nThis counter shows things first: do not ask what they need before showing. Show what they named, and ask at most one thing only if you cannot tell what they mean."


def stage_notes(role: Role) -> str:
    """The shop's wording for one point of the sale. It changes how things are said, never what is true or allowed."""
    when = {"finding": "While finding what they need", "offering": "When an add-on is offered"}
    lines = [f"- {when[k]}: {v}" for k, v in role.notes.items() if k in when and (k != "offering" or role.upsell)]
    return "\n\nAT THESE MOMENTS (wording only; it never overrides the rules above):\n" + "\n".join(lines) if lines else ""


SEVERAL_RULE = """

This customer can buy SEVERAL things in one order. add_to_cart adds to the order and keeps what is already there; give quantity when they say how many. If one sentence names two or more products, call add_to_cart for every one of them in the same step. Do not call it again for something already in the cart unless they ask for more. To take something out call remove_from_cart; to change how many, set_quantity. "Make that two" is about the product added last: set_quantity, never add_extra. When they say that is all, or want to pay or see the bill, call checkout. Looking at other products does not empty the order."""


DETAILS_DECL = _decl(
    "product_details",
    "Everything the shop wrote about ONE product: who it is good for, its selling points and description. Use it before telling them why it suits them.",
    {"id": {"type": "STRING"}},
    ["id"],
)
_STORY = ("good_for", "points", "description")  # what the shop wrote (the admin's product form)


def sales_declarations(shop: sales.Shop, details: dict, look_up: bool, several: bool = False) -> list[dict]:
    """The tools, described from what this shop actually sells (its kinds of product and the details the engine accepts)."""
    categories = sorted({str(i["attrs"]["category"]) for i in shop.items.values() if i["attrs"].get("category")})
    ids = {"type": "ARRAY", "items": {"type": "STRING"}}
    listing: dict = {"max_price": {"type": "INTEGER", "description": "most the customer wants to pay, in rupees"}, "brand": {"type": "STRING"}}
    if categories:
        listing["category"] = {"type": "STRING", "enum": categories}
    if any(i["attrs"].get("size") for i in shop.items.values()):
        listing["size"] = {"type": "INTEGER", "description": "screen size in inches"}
        listing["panel"] = {"type": "STRING", "description": "LED, QLED or similar"}
    says: dict = {}
    for slot, spec in (details or {}).items():
        values = spec.get("values")
        says[slot] = {"type": "STRING", "enum": values} if values else {"type": "INTEGER", **({"description": "in rupees"} if spec.get("type") == "money" else {})}
    out = [
        _decl("show_catalog", "Show products on the screen: all of them, or only those matching the filters.", listing),
        _decl("show_items", "Show exactly these products, the ones you picked out for the customer.", {"ids": {**ids, "description": "product ids, best first"}}, ["ids"]),
        _decl("compare", "Put two to four products side by side. Only when the customer wants a comparison or a difference.", {"ids": {**ids, "description": "two to four product ids"}}, ["ids"]),
        _decl("focus", "Show ONE product on its own with all its details.", {"id": {"type": "STRING"}}, ["id"]),
        _decl("back_to_list", "Go back from a comparison or one product to the list."),
        _decl("add_to_cart", "Add this product to the order (only when they clearly said they want it). The store then offers an add-on or asks if there is anything else.", {"id": {"type": "STRING"}, "quantity": {"type": "INTEGER", "description": "how many, when they say"}}, ["id"])
        if several
        else _decl("add_to_cart", "Choose this product for the customer (only when they clearly said they want it). The store then offers an add-on and asks them to confirm.", {"id": {"type": "STRING"}}, ["id"]),
        _decl("show_extras", "Show the accessories and extras on the screen."),
        _decl("add_extra", "Add an extra (from the extras list) to the product the customer already chose.", {"id": {"type": "STRING"}}, ["id"]),
    ]
    if several:
        out += [
            _decl("remove_from_cart", "Take one product out of the order (only when they ask).", {"id": {"type": "STRING", "description": "an id from the cart"}}, ["id"]),
            _decl("set_quantity", "Change how many of a product already in the order.", {"id": {"type": "STRING", "description": "an id from the cart"}, "quantity": {"type": "INTEGER"}}, ["id", "quantity"]),
            _decl("checkout", "They have finished adding: show the whole order and ask them to confirm it."),
        ]
    if any(i["attrs"].get(k) for i in shop.items.values() for k in _STORY):
        out.append(DETAILS_DECL)
    if says:
        out.append(_decl("set_details", "Record what the customer said they need. Only include what they actually said.", says))
    return out + ([LOOK_UP_DECL] if look_up else [])


METRO_DECLS = [
    _decl(
        "set_trip",
        "Record where the customer is going and how many are travelling. Only include what they said now: a customer who names only a station gets no passengers.",
        {
            "destination": {"type": "STRING", "description": "a station id from the list"},
            "passengers": {
                "type": "INTEGER",
                "description": "the TOTAL number of people travelling, counting the customer, when they say it (a number) or describe it (\"me and my wife\" = 2, \"me, my wife and our child\" = 3, \"family of four\" = 4, \"just me\" = 1). Leave it out when they have not said; never guess 1.",
            },
            "when": {"type": "STRING", "enum": ["today", "tomorrow"], "description": "the travel day, only when they say it (\"tomorrow\", \"kal\", \"naalai\"). Leave it out otherwise: the screen assumes today."},
        },
    ),
    _decl(
        "show_stations",
        "Show metro stations on the screen to pick from: all of them, one line, or those matching a name.",
        {"line": {"type": "STRING", "description": "blue, green or yellow"}, "search": {"type": "STRING", "description": "part of a station name"}},
    ),
    _decl("route_info", "Show how to get to a station: the line, direction, stops, any change, and the fare. It starts at this kiosk's station unless the customer names another starting station.", {"station": {"type": "STRING", "description": "the station they are going to, an id from the list"}, "from_station": {"type": "STRING", "description": "only when the customer names where they start (\"from Koyambedu to Guindy\"): that station's id from the list. Leave out to start at this kiosk."}}, ["station"]),
    _decl(
        "nearest_station",
        "Answer 'which metro station is nearest to <place>': you choose the nearest station from the list. Shows the way there.",
        {
            "place": {"type": "STRING", "description": "the place, in the customer's words"},
            "station": {"type": "STRING", "description": "id of the nearest station from the list"},
            "distance": {"type": "STRING", "enum": ["near", "far", "none"]},
        },
        ["place", "station", "distance"],
    ),
    _decl("suggest_places", "Suggest one or two places to visit from the places list, and show the way to the first.", {"place_ids": {"type": "ARRAY", "items": {"type": "STRING"}}}, ["place_ids"]),
    _decl("buy_ticket", "Choose a ticket for the destination already set. The store then asks the customer to confirm.", {"kind": {"type": "STRING", "enum": ["single", "return"]}}, ["kind"]),
]


_GEMINI_TYPES = {"string": "STRING", "integer": "INTEGER", "number": "NUMBER", "boolean": "BOOLEAN"}

CUSTOM_RULE = """
- The store added tools of its own ({names}). They ask the store's own systems and return what those know (store_data). Call one when the customer asks for what it covers, and fill in a detail only when the customer said it or it is clear from the screen; never guess an optional one. Then say only what it returned. If a tool says it could not be reached, tell the customer plainly that you cannot check that just now and offer to call staff; never guess the answer."""


def custom_declarations(tools: list[dict]) -> list[dict]:
    """The shop's own tools as the model is told of them. The app holds the address and the secrets; the agent only knows how to call each."""
    out = []
    for t in tools:
        props: dict = {}
        for p in t.get("params", []):
            said = p["description"] if p.get("description") else ""
            note = "" if p.get("required") else " (optional: send it only if the customer said it)"
            props[p["name"]] = {"type": _GEMINI_TYPES[p["type"]], **({"description": said + note} if said or note else {}), **({"enum": p["values"]} if p.get("values") else {})}
        out.append(_decl(t["name"], t["description"], props if props else None, [p["name"] for p in t.get("params", []) if p.get("required")]))
    return out


async def run_custom_tool(tool: dict, args: dict, ctx: "Ctx") -> "Outcome":
    """One of the shop's own tools. What comes back is only the fields the admin chose, and the model may quote them (the guard counts them as facts)."""
    if ctx.on_wait:
        ctx.on_wait()
    out = await ctx.brain.custom_tool(tool["name"], args if isinstance(args, dict) else {})
    facts = out.get("facts") if isinstance(out, dict) and out.get("ok") else None
    if isinstance(facts, dict) and facts:
        log.info("custom tool %s: answered", tool["name"])
        return Outcome({"ok": True, "store_data": facts, "note": "From the store's own system. Say only this."}, local=True)
    log.info("custom tool %s: no answer", tool["name"])
    return Outcome({"ok": False, "store_says": "The store's system could not be reached just now. Tell the customer plainly that you cannot check that right now and offer to call staff. Do not guess."})


def describe_details(details: dict) -> str:
    out = []
    for slot, spec in (details or {}).items():
        if spec.get("values"):
            out.append(f"{slot}: one of {', '.join(spec['values'])}")
        elif spec.get("allowed"):
            out.append(f"{slot}: one of {', '.join(str(v) for v in spec['allowed'])}")
        elif "min" in spec:
            out.append(f"{slot}: a number, at least {spec['min']}")
    return "; ".join(out) or "none"


def screen_facts(result: dict, shop: sales.Shop | None = None) -> dict:
    """What the model is told about the screen after a tool: the store's own line, the state, the cards with their details, the comparison, the cart."""
    view = result.get("view", {})
    cards = []
    for c in view.get("cards", []):
        item = shop.items.get(c.get("id")) if shop else None
        a = (item or {}).get("attrs", {})
        extra = {k: v for k, v in a.items() if k not in ("kind", "stock", "picture", "points", "description") and v is not None}  # every detail the catalogue has
        if c.get("subtitle") and not extra:
            extra["details"] = c["subtitle"]
        cards.append({"id": c.get("id"), "name": c.get("title"), "price": c.get("price"), **extra})
    cmp_ = view.get("compare")
    return {
        "ok": True,
        "store_says": result.get("reply", {}).get("text", ""),
        "screen": {
            "state": view.get("state"),
            "details_given": {c.get("label"): c.get("value") for c in view.get("chips", [])},
            "cards": cards[:30],
            **({"comparison": {"rows": cmp_.get("rows"), "reason": cmp_.get("reason")}} if cmp_ else {}),
            "cart": [{"id": line.get("id"), "name": line.get("label"), "price": line.get("unitPrice"), "quantity": line.get("qty", 1)} for line in view.get("cart", [])],
            **({"order_total": view.get("total")} if view.get("cart") else {}),
            **({"route_card": f"{view['route'].get('from')} to {view['route'].get('to')}"} if view.get("route") else {}),
            **({"waiting_for_yes_or_no": True} if any(o.get("id") in ("yes", "no") for o in view.get("options") or []) else {}),
        },
    }


# --- what a tool did -----------------------------------------------------------------------------------------------------------------------


@dataclass
class Outcome:
    facts: dict  # what the model is told
    result: dict | None = None  # the engine's answer, when the tool changed the screen
    route: dict | None = None  # a route card to put on the screen (metro tools that only explain)
    say: str = ""  # the store's own line for this outcome, used when the model's words are refused
    local: bool = False  # answered by code here, not by the engine


@dataclass
class Ctx:
    brain: Brain
    view: dict
    lang: str
    last_result: dict | None = None  # the engine's latest result in this conversation (for tools that explain without changing state)
    http: aiohttp.ClientSession | None = None  # for a tool that asks the web
    said: str = ""  # the customer's sentence, to check a choice against it
    on_wait: Callable[[], None] | None = None  # called before a slow step (the web), so the customer can be told


def _refused(why: str) -> Outcome:
    return Outcome({"ok": False, "store_says": f"That did not work ({why}). Say something simple and do not claim it did."})


async def _engine(ctx: Ctx, action: dict | None) -> dict | None:
    return await ctx.brain.turn(source="typed", ui=action) if action else None


# --- sales ----------------------------------------------------------------------------------------------------------------------------------


class SalesTools:
    def __init__(self, shop: sales.Shop, role: Role, several: bool = False) -> None:
        self.shop, self.role, self.several = shop, role, several
        self.extras = {i["id"]: i for i in role.items if (i.get("attrs") or {}).get("kind") == "addon" and (i.get("attrs") or {}).get("stock") is not False}
        self.can_look_up = role.has("explain") and role.web_enabled and bool(role.sources) and webexplain.available()
        self.custom = {t["name"]: t for t in role.custom_tools}
        self.declarations = sales_declarations(shop, role.details, self.can_look_up, several) + custom_declarations(role.custom_tools)

    def system(self, role: Role, lang: str, style: str) -> str:
        extras = "\n".join(f"{i['id']} | {i['label']} | Rs {int(i['price'])}" for i in self.extras.values()) or "none"
        return SALES_SYSTEM.format(
            length="two or three natural sentences, about 50 words at most, when they ask something or want advice, and one or two when they only asked to see or add something. If store_says ends with a question, end with that question",
            source="is in the product list below, the screen or a tool result",
            lookup=LOOK_UP_RULE if self.can_look_up else "",
            place=role.place or "a television showroom", language=chat.LANGUAGE_NAME.get(lang, "English"), style=style,
            catalog=self.shop.rows(), extras=extras, details=describe_details(role.details),
        ) + (SEVERAL_RULE if self.several else "") + ("" if role.upsell else NO_OFFER_RULE) + (NO_QUESTIONS_RULE if role.needs == "skip" else "") + stage_notes(role) + (CUSTOM_RULE.format(names=", ".join(self.custom)) if self.custom else "")

    def facts_for(self, said: str) -> str:
        """The catalogue rows of the products the reply names (in full, or as "Orbit 1000"), so a spec or price quoted for the product it belongs to is a fact."""
        low = said.lower()
        named = lambda label: label.lower() in low or " ".join(label.lower().split()[:2]) in low  # noqa: E731
        rows = [f"{i['label']} {i.get('price')} " + " ".join(f"{k} {v}" for k, v in (i.get("attrs") or {}).items()) for i in [*self.shop.items.values(), *self.extras.values()] if named(i["label"])]
        return " ".join(rows)

    def names(self) -> set[str]:
        words: set[str] = {"inverter", "indian", "chennai", "sir", "madam"}
        for i in [*self.shop.items.values(), *self.extras.values()]:
            words.add(i["label"].lower())
            for value in [i["label"], *(v for k, v in (i.get("attrs") or {}).items() if k != "picture")]:
                words |= {w.strip("·,.()").lower() for w in str(value).split()}
        return words

    def action(self, name: str, args: dict) -> dict | None:
        """The engine action for a tool call, or None if the model's arguments make no sense (nothing is sent)."""
        ident = lambda v: v if isinstance(v, str) and v in self.shop.items else None  # noqa: E731 - only ids from the in-stock list
        if name == "show_items":
            picked = [ident(i) for i in args["ids"]] if isinstance(args.get("ids"), list) else []
            found = list(dict.fromkeys(i for i in picked if i))[:30]
            return {"action": "list", "filters": {"ids": found}} if found else None
        if name == "show_catalog":
            f = {}
            if isinstance(args.get("size"), (int, float)):
                f["size"] = int(args["size"])
            if isinstance(args.get("max_price"), (int, float)) and args["max_price"] > 0:
                f["maxPrice"] = int(args["max_price"])
            for k in ("brand", "panel", "category"):
                if isinstance(args.get(k), str) and 0 < len(args[k].strip()) <= 40:
                    f[k] = args[k].strip()
            return {"action": "list", **({"filters": f} if f else {})}
        if name == "compare":
            raw = args.get("ids") if isinstance(args.get("ids"), list) else [args.get("first_id"), args.get("second_id")]
            ids = list(dict.fromkeys(ident(i) for i in raw))[:4]  # distinct, in stock, at most four
            return {"action": "compare", "ids": ids} if len(ids) >= 2 and all(ids) else None
        if name == "focus":
            i = ident(args.get("id"))
            return {"action": "focus", "id": i} if i else None
        if name == "back_to_list":
            return {"action": "back"}
        count = args.get("quantity")
        count = int(count) if isinstance(count, (int, float)) and not isinstance(count, bool) and 0 < count <= 20 else None
        if name == "add_to_cart":
            i = ident(args.get("id"))
            return {"action": "add", "id": i, **({"qty": count} if count and self.several else {})} if i else None
        in_order = args.get("id") if isinstance(args.get("id"), str) and (args["id"] in self.shop.items or args["id"] in self.extras) else None
        if name == "remove_from_cart":
            return {"action": "remove", "id": in_order} if in_order else None
        if name == "set_quantity":
            return {"action": "quantity", "id": in_order, "qty": count} if in_order and count else None
        if name == "checkout":
            return {"action": "checkout"}
        if name == "show_extras":
            return {"action": "list", "kind": "extras"}
        if name == "add_extra":
            i = args.get("id")
            return {"action": "extra", "id": i} if isinstance(i, str) and i in self.extras else None
        if name == "set_details":
            allowed = tuple(self.role.details) or ("size", "budget", "use_case")
            slots = {k: args[k] for k in allowed if isinstance(args.get(k), (str, int, float)) and not isinstance(args.get(k), bool)}
            return {"action": "set", "slots": slots} if slots else None
        return None

    async def call(self, name: str, args: dict, ctx: Ctx) -> Outcome:
        if name in self.custom:
            return await run_custom_tool(self.custom[name], args, ctx)
        if name == "look_up":
            return await self._look_up(args, ctx)
        if name == "product_details":
            return self._details(args)
        if name == "add_to_cart" and only_asking(ctx.said):
            return _refused("they asked a question and have not chosen: answer it, then ask whether they want that one")
        if name == "add_to_cart" and (others := self.not_what_they_said(args.get("id"), ctx.said)):
            return Outcome({"ok": False, "store_says": f"They said {', '.join(others[0])}, which that product is not. Products that are: {', '.join(others[1])}. If there is one, add it; if several, show_items them and ask which."})
        result = await _engine(ctx, self.action(name, args))
        if name == "set_details" and result is not None:
            # The rules ask a heard budget back ("is that right?"). A salesperson just shows what fits: the screen must not be left empty or waiting.
            view = result.get("view", {})
            if not view.get("cards") or any(o.get("id") in ("yes", "no") for o in view.get("options") or []):
                shown = {str(self.shop.items[c["id"]]["attrs"].get("category") or "") for c in ctx.view.get("cards", []) if c.get("id") in self.shop.items}
                category = args.get("category") or (shown.pop() if len(shown) == 1 else None)
                filters = {**({"category": str(category)} if category else {}), **({"maxPrice": int(args["budget"])} if isinstance(args.get("budget"), (int, float)) else {})}
                if filters:
                    result = await _engine(ctx, {"action": "list", "filters": filters}) or result
        if result is None:
            return _refused("nothing was shown")
        return Outcome(screen_facts(result, self.shop), result=result, say=result.get("reply", {}).get("text", ""))

    def _details(self, args: dict) -> Outcome:
        item = self.shop.items.get(args.get("id")) if isinstance(args.get("id"), str) else None
        if item is None:
            return _refused("there is no such product")
        a = item.get("attrs") or {}
        points = [p.strip() for p in str(a.get("points") or "").split("|") if p.strip()]
        told = {"name": item["label"], "price": item["price"], **({"good_for": a["good_for"]} if a.get("good_for") else {}), **({"selling_points": points} if points else {}), **({"description": a["description"]} if a.get("description") else {})}
        line = f"{item['label']}: {', '.join(points)}." if points else f"{item['label']}, Rs {int(item['price'])}."
        return Outcome({"ok": True, **told}, say=line, local=True)

    def not_what_they_said(self, item_id: object, said: str) -> tuple[list[str], list[str]] | None:
        """"This 750 watt one" must not become the 1000 watt one that is on screen. When the sentence names a spec some product has (a wattage, a size, litres)
        and the chosen one has not: (those numbers, the ids that have them), else None."""
        specs = {iid: {str(v) for k, v in i["attrs"].items() if isinstance(v, int) and not isinstance(v, bool) and v >= 10} for iid, i in self.shop.items.items()}
        named = set(re.findall(r"\d+", said or "")) & set().union(*specs.values()) if specs else set()
        if not named or item_id not in specs or named <= specs[item_id]:
            return None
        return sorted(named), [iid for iid, has in specs.items() if named <= has]

    async def _look_up(self, args: dict, ctx: Ctx) -> Outcome:
        question = str(args.get("question", ""))
        if not self.can_look_up or ctx.http is None or chat.has_personal_data(question):
            return _refused("the web cannot be asked")
        if ctx.on_wait:
            ctx.on_wait()
        said, why = await webexplain.explain(ctx.http, question, ctx.lang, self.role.sources)
        log.info("web look-up: %s", "answered from a trusted site" if said else f"nothing ({why})")
        if not said:
            return Outcome({"ok": False, "store_says": "No trusted website answered. Answer from the product details only, and invent nothing."})
        return Outcome({"ok": True, "web_says": said}, say=said, local=True)


# --- metro ----------------------------------------------------------------------------------------------------------------------------------


class MetroTools:
    def __init__(self, metro: Metro, here: str, lang: str, role: Role | None = None) -> None:
        self.metro, self.here, self.lang = metro, here, lang
        self.custom = {t["name"]: t for t in (role.custom_tools if role else [])}
        self.declarations = METRO_DECLS + custom_declarations(role.custom_tools if role else [])

    def system(self, role: Role, lang: str, style: str) -> str:
        m = self.metro
        stations = "\n".join(f"{sid} | {s['name']} | {', '.join(s['lines'])}" for sid, s in m.stations.items())
        return METRO_SYSTEM.format(
            length="ONE or TWO short sentences, about 25 words in all: the headline only (where to go, how far, the fare). The screen shows the details, and a long answer keeps the customer waiting",
            source="the tools returned or the screen shows",
            place=role.place or "a Chennai Metro ticket counter", here_name=m.stations.get(self.here, {}).get("name", "Chennai Central"),
            language=chat.LANGUAGE_NAME.get(lang, "English"), style=style, stations=stations, places=m.catalog_for_model(),
        ) + (CUSTOM_RULE.format(names=", ".join(self.custom)) if self.custom else "")

    def facts_for(self, said: str) -> str:
        return ""  # a route, a stop count and a fare are only ever what a tool returned

    def names(self) -> set[str]:
        m = self.metro
        words = {w.lower() for s in m.stations.values() for w in s["name"].replace(".", "").split()}
        words |= {w.lower() for u in m.upcoming.values() for w in u["name"].replace(".", "").split()}
        words |= {w.lower() for p in m.places.values() for w in p["name"]["en"].replace(".", "").split()}
        return words | {"blue", "green", "yellow", "line", "metro", "chennai", "cmrl", "line."}

    def _station(self, value: object) -> tuple[str | None, str | None]:
        return self.metro.resolve(str(value)) if isinstance(value, (str, int)) else (None, None)

    async def call(self, name: str, args: dict, ctx: Ctx) -> Outcome:
        m, lang = self.metro, ctx.lang
        if name in self.custom:
            return await run_custom_tool(self.custom[name], args, ctx)
        if name == "set_trip":
            slots: dict = {}
            if args.get("destination") is not None:
                sid, closed = self._station(args["destination"])
                if closed:
                    return Outcome({"ok": False, "not_open_yet": closed, "store_says": f"{closed} is not open yet."}, say=f"{closed} is not open yet.", local=True)
                if sid is None:
                    return _refused("that is not a station on the list")
                slots["destination"] = sid
            if isinstance(args.get("passengers"), (int, float)) and not isinstance(args.get("passengers"), bool):
                slots["passengers"] = int(args["passengers"])
            if args.get("when") in ("today", "tomorrow"):
                slots["date_time"] = args["when"]
            result = await _engine(ctx, {"action": "set", "slots": slots} if slots else None)
            return Outcome(screen_facts(result), result=result, say=result.get("reply", {}).get("text", "")) if result else _refused("nothing was set")
        if name == "show_stations":
            f: dict = {}
            if isinstance(args.get("line"), str) and args["line"].strip().lower() in ("blue", "green", "yellow"):
                f["line"] = args["line"].strip().lower()
            if isinstance(args.get("search"), str) and args["search"].strip():
                f["text"] = args["search"].strip()[:40]
            result = await _engine(ctx, {"action": "list", "kind": "stations", **({"filters": f} if f else {})})
            return Outcome(screen_facts(result), result=result, say=result.get("reply", {}).get("text", "")) if result else _refused("nothing was shown")
        if name == "buy_ticket":
            kind = args.get("kind")
            if kind not in ("single", "return"):
                return _refused("single or return")
            result = await _engine(ctx, {"action": "add", "id": kind})
            return Outcome(screen_facts(result), result=result, say=result.get("reply", {}).get("text", "")) if result else _refused("nothing was chosen")
        # --- tools that explain: the facts come from the dataset, and the way is drawn as a card on the screen
        if name == "route_info":
            sid, closed = self._station(args.get("station"))
            if closed:
                return Outcome({"ok": False, "not_open_yet": closed, "store_says": f"{closed} is not open yet."}, say=f"{closed} is not open yet.", local=True)
            start, named = self.here, False
            if args.get("from_station") not in (None, ""):  # "Koyambedu to Guindy": the way starts where the customer said, not at this kiosk
                start, closed = self._station(args["from_station"])
                if closed:
                    return Outcome({"ok": False, "not_open_yet": closed, "store_says": f"{closed} is not open yet."}, say=f"{closed} is not open yet.", local=True)
                if start is None:
                    return _refused("the starting station is not on the list")
                named = start != self.here
            text, card = (m.route_text(start, sid, lang, named), m.route_card(start, sid, lang, named)) if sid else (None, None)
            if not text:
                return _refused("no route")
            facts = {"ok": True, "store_says": text, "route_card_shown": True}
            if named:
                facts["tickets_bought_here_start_at"] = m.stations[self.here]["name"]
            return Outcome(facts, route=card, say=text, local=True)
        if name == "nearest_station":
            sid, closed = self._station(args.get("station"))
            place = sales.clean_need(args.get("place", ""))
            distance = args.get("distance") if args.get("distance") in ("near", "far", "none") else "far"
            text = m.nearest(place, sid, distance, self.here, lang) if sid else None
            if not text:
                return _refused("that station is not on the list")
            return Outcome({"ok": True, "store_says": text, "route_card_shown": bool(m.route_card(self.here, sid, lang))}, route=m.route_card(self.here, sid, lang), say=text, local=True)
        if name == "suggest_places":
            ids = [i for i in (args.get("place_ids") or []) if isinstance(i, str) and i in m.places][:2]
            if not ids:
                return _refused("no such place")
            text = m.describe(ids[0], self.here, lang)
            if not text:
                return _refused("no route to that place")
            more = m.also(ids[1], lang) if len(ids) > 1 else None
            text = f"{text} {more}" if more else text
            return Outcome({"ok": True, "store_says": text, "route_card_shown": True}, route=m.route_card(self.here, m.places[ids[0]]["station"], lang), say=text, local=True)
        return _refused("unknown tool")


# --- the guard ----------------------------------------------------------------------------------------------------------------------------

# What only the store may promise. "offer" as a verb ("the Lumen offers a sharper picture") is ordinary speech; an offer, a deal or a discount is a promise.
_CLAIMS = re.compile(
    r"\b(?:booked|confirmed|paid|ordered|discounts?|cashback|coupons?|emi|exchange|free|guarantee\w*|warranty|manufacturing|defects?|delivery|delivered|installation|on sale|sale price|limited[- ]time"
    r"|(?:special|great|best|exclusive|today's|festival)\s+(?:offers?|deals?)|(?:an?|the|this)\s+(?:offer|deal))\b",
    re.IGNORECASE,
)


def reply_ok(text: str, facts: str, names: set[str], lang: str, limits: tuple[int, int] | None = None) -> tuple[bool, str]:
    """May the model's words be spoken? Numbers only from `facts`, names only the store's, no claim the store did not make, short, one question."""
    x = (text or "").strip()
    if not x:
        return False, "empty"
    max_chars, max_sentences = limits or (MAX_CHARS, MAX_SENTENCES)
    if len(x) > max_chars:
        return False, "too_long"
    if len([s for s in phrasing._SENTENCE_END.split(x) if s.strip()]) > max_sentences:
        return False, "too_many_sentences"
    if phrasing._MARKUP.search(x) or "\n" in x or re.search(r"https?://|www\.", x):
        return False, "markup"
    if phrasing._numbers(x) - phrasing._numbers(facts):
        return False, "added_number"
    plain_facts = facts.replace("_", " ")  # "warranty_years" in a tool result is the catalogue saying there is a warranty
    if {m.group().lower() for m in _CLAIMS.finditer(x)} - {m.group().lower() for m in _CLAIMS.finditer(plain_facts)}:
        return False, "added_claim"
    low_facts = facts.lower()
    for m in phrasing._LATIN_NAME.finditer(x):
        before = x[: m.start()].rstrip()
        if not before or before[-1] in ".!?।":
            continue  # a capital at the start of a sentence is grammar, not a name
        w = m.group().lower()
        if w not in low_facts and w not in names and w not in {"aiva", "tv", "tvs", "ac"}:
            return False, "unknown_name"
    if len(phrasing._QUESTION.findall(x)) > 1:
        return False, "too_many_questions"
    if lang == "hi" and phrasing._script_share(x, *phrasing.DEVANAGARI) < 0.5:
        return False, "wrong_script"
    if lang == "ta" and phrasing._script_share(x, *phrasing.TAMIL) < 0.5:
        return False, "wrong_script"
    if lang in ("en", "hinglish", "thanglish") and phrasing._script_share(x, 0x0900, 0x0DFF) > 0.1:
        return False, "wrong_script"
    return True, "ok"


# --- the loop -------------------------------------------------------------------------------------------------------------------------------


# Offered only for a spoken sentence long enough to judge, and never while the store waits for an answer (see agent.may_be_side_talk).
SILENT_DECL = {
    "name": "stay_silent",
    "description": "The words were plainly said to somebody else, not to you: one friend talking to another about their own day, half of a phone call, a parent telling a child off, "
    "an announcement or a video playing nearby. Call this alone, and the kiosk says nothing. Anything that could be a request, a question or a comment about "
    "buying, travelling or this shop is for you, even when it is vague, rude or oddly worded. A question about timings, trains, stations, fares, products, prices or "
    "something nearby that a customer might point at is yours, even when it does not address you. This is not for questions you cannot answer: when no other tool fits "
    "or you do not know, call no tool and say so in words. If in any doubt, do not call this: answer.",
    "parameters": {"type": "object", "properties": {}},
}


# Said with the tool: a station question the model has no tool for ("when is the last one?") must be answered, not taken for talk between friends.
SILENT_RULE = (
    "\n\nThe microphone also picks up people nearby. Call stay_silent only for talk about somebody's own life that is plainly meant for another person. "
    "A question or remark about this place, its service, what is sold here, or anything a visitor here would want to know is from your customer, however it is "
    "worded: answer it in words, and say so if you do not know."
)


# Silence needs a second yes. The first judgement is made while the model is busy with the store's tools, and a question none of them can answer
# ("are you open tomorrow?") sometimes looks like chatter to it; asked on its own, it does not.
_OVERHEARD_SYSTEM = (
    "A microphone at the assistant's counter at {place} heard one sentence. People talk to the assistant, and also to each other beside it. Decide whether this "
    "sentence could have been meant for the assistant: any request or question a visitor might put to the person behind this counter, even a vague one or one "
    "that says 'these' or 'there'. It is not for the assistant only when it is plainly about somebody's own life and addressed to someone else, or is an "
    "announcement or a recording."
)
_OVERHEARD_SCHEMA = {"type": "OBJECT", "properties": {"for_assistant": {"type": "BOOLEAN"}}, "required": ["for_assistant"]}


async def overheard(http: aiohttp.ClientSession, text: str, place: str) -> bool:
    """True only when a second, separate judgement also says the words were not for the assistant. Any failure means False: answer them."""
    body = {
        "systemInstruction": {"parts": [{"text": _OVERHEARD_SYSTEM.format(place=place)}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps({"heard": text[:300]}, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0, "maxOutputTokens": 60, "responseMimeType": "application/json", "responseSchema": _OVERHEARD_SCHEMA},
    }
    data = await _gemini(http, body, CALL_TIMEOUT_S)
    try:
        return json.loads(data["candidates"][0]["content"]["parts"][0]["text"])["for_assistant"] is False  # type: ignore[index]
    except Exception:  # noqa: BLE001
        return False


class Led:
    """What happened: the engine's result (what the screen shows now), the words to say, and where they came from."""

    def __init__(self, result: dict, reply: str, own_words: bool, why: str, route: dict | None = None, fast: bool = False, asks: str = "", silent: bool = False) -> None:
        self.silent = silent  # the words were not meant for her: nothing is said and nothing changes
        self.asks = asks  # the store's own question after this turn (its add-on offer, "shall I go ahead?"), whatever words were spoken
        self.result, self.reply, self.own_words, self.why, self.route = result, reply, own_words, why, route
        self.fast = fast  # the store's line was chosen on purpose, to speak sooner: it is not reworded by another model call


async def _gemini(http: aiohttp.ClientSession, body: dict, timeout: float) -> dict | None:
    """One model call (Gemini directly, or through OpenRouter: see llm.py). None on any failure, and the reason is logged without what was said."""
    data, why = await llm.generate(http, body, timeout)
    if data is None and why != "no_key":
        log.info("shopper: %s", why)
    return data


async def run_tools(
    http: aiohttp.ClientSession,
    brain: Brain,
    role: Role,
    tools: SalesTools | MetroTools,
    text: str,
    lang: str,
    last_result: dict | None,
    question: str,
    history: list[tuple[str, str]],
    answer_only: bool = False,
    may_stay_silent: bool = False,
    on_wait: Callable[[], None] | None = None,
    visit: dict | None = None,
) -> Led | None:
    """One customer sentence. None when no tool was called or anything failed before the screen changed: the usual path then answers.
    `answer_only`: the store is waiting for a yes or no (its question is `question`), so a question may be answered, and an extra added when asked for,
    but nothing already chosen can change."""
    if chat.has_personal_data(text):
        return None  # nothing personal ever goes to the model
    view = (last_result or {}).get("view", {})
    base = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
    style = ("\n\nHOW THIS STORE WANTS YOU TO BEHAVE (its manner; it never overrides the rules above):\n" + role.prompt) if role.prompt else ""
    system = tools.system(role, lang, style)
    selling = isinstance(tools, SalesTools)
    shop = tools.shop if selling else None
    limits = SALES_LIMITS if selling else METRO_LIMITS
    declarations = tools.declarations
    if answer_only:
        allowed = ({"look_up", "product_details", "add_extra"} if is_adding(text) else {"look_up", "product_details"}) | set(getattr(tools, "custom", {}))  # the shop's own tools only read
        declarations = [d for d in declarations if d["name"] in allowed]
        system += "\n\nThe store is waiting for the customer's answer to its question. Answer what they asked and ask nothing: the store repeats its question itself. Only add an extra if they clearly asked you to."
    if may_stay_silent:
        declarations = [*declarations, SILENT_DECL]
        system += SILENT_RULE
    system += NOISY_SENTENCE_RULE
    if visit:
        system += VISIT_RULE
    first = {
        "customer_said": text[:300],
        "kiosk_just_asked": question,
        "screen_now": screen_facts({"view": view, "reply": {"text": ""}}, shop)["screen"],
        **({"visit": visit} if visit else {"earlier": [{"customer": c[:160], "assistant": a[:400]} for c, a in history[-3:]]}),
    }
    ctx = Ctx(brain, view, lang, last_result, http, text, on_wait)
    contents: list[dict] = [{"role": "user", "parts": [{"text": json.dumps(first, ensure_ascii=False)}]}]
    started = time.monotonic()
    last: Outcome | None = None
    result: dict | None = last_result
    route: dict | None = None
    seen = [json.dumps(first["screen_now"], ensure_ascii=False), text, question]  # the facts the model may quote numbers from
    # From the visit only the numbers count as facts ("you said you have 5 at home"): a customer's own words ("is there an offer?") must not let the model claim one.
    seen.append(" ".join(sorted(phrasing._numbers(json.dumps(visit or {}, ensure_ascii=False)))))
    calls = 0
    model_calls = 0
    web_s = 0.0  # time spent asking the web does not count against the model's budget
    refused_why = ""  # the guard refused the first wording: the model gets one more try
    worked: set[str] = set()  # the tools that did something this turn
    added: dict[tuple[str, str], Outcome] = {}  # what each add did, so the same add asked again in this turn is not done again

    def nothing_to_say() -> Led | None:
        """While the store waits for a yes, its question is simply asked again. The rules must not get this sentence: they read "1000 watts" as a budget
        and empty the cart. Otherwise None, and the usual path answers."""
        if answer_only and question and result is not None:
            return Led({**_with_reply(result, question), "events": []}, question, False, "asked_again", fast=True)
        return None

    while True:
        left = llm.budget(BUDGET_S) + web_s - (time.monotonic() - started)
        if left < 1.5:
            break
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": {"temperature": 0.5, "maxOutputTokens": 500},
        }
        if declarations:
            body["tools"] = [{"functionDeclarations": declarations}]
            body["toolConfig"] = {"functionCallingConfig": {"mode": "AUTO" if calls < MAX_TOOL_CALLS else "NONE"}}
        data = await _gemini(http, body, min(CALL_TIMEOUT_S, left))
        try:
            content = data["candidates"][0]["content"]  # type: ignore[index]
            parts = content.get("parts", [])
        except Exception:  # noqa: BLE001
            return _finish(last, result, route, f"guard:{refused_why}" if refused_why else "model_failed") or nothing_to_say()
        model_calls += 1
        asked = [p["functionCall"] for p in parts if "functionCall" in p]
        if may_stay_silent and model_calls == 1 and asked and all(fc.get("name") == "stay_silent" for fc in asked):
            if await overheard(http, text, role.place or "a shop"):
                log.info("shopper: not meant for her, staying silent (%.2f s)", time.monotonic() - started)
                return Led(_with_reply(result, ""), "", False, "not_for_her", silent=True)
            may_stay_silent, system = False, system.replace(SILENT_RULE, "")  # the second look says it was a customer: ask again, to be answered
            declarations = [d for d in declarations if d["name"] != "stay_silent"]
            continue
        asked = [fc for fc in asked if fc.get("name") != "stay_silent"]  # with another tool, or later: it is a request after all
        done = True  # every tool of this round worked (a refused one lets the model recover with a second call)
        if not asked:
            said = _trim("".join(p.get("text", "") for p in parts).strip(), limits)
            first_screen = last is None and last_result is None
            if first_screen and not (selling and is_asking(text)):
                return None  # no tool and no screen yet: the rules greet and start the conversation
            ok, why = reply_ok(said, " ".join(seen) + " " + tools.facts_for(said), tools.names(), base, limits)
            if ok and selling and _SPELLED.search(said) and not _SPELLED.search(text):
                ok, why = False, "numbers_in_words"
            if ok and selling:
                cart = [str(line.get("label")) for line in (result or {}).get("view", {}).get("cart", [])]
                if claims_an_add_that_is_not_there(said, cart, [str(i["label"]) for i in tools.extras.values()]):
                    ok, why = False, "claims_an_add_that_did_not_happen"
                elif claims_a_removal_that_did_not_happen(said, worked):
                    ok, why = False, "claims_a_removal_that_did_not_happen"
            if ok and last is None and claims_the_screen_changed(said):
                ok, why = False, "claims_a_screen_change_that_did_not_happen"
            if ok and last is not None and last.result is not None and (result or {}).get("view", {}).get("state") == "UPSELL" and not phrasing._QUESTION.search(said):
                ok, why = False, "dropped_offer"  # the add-on the store just offered must still be asked
            if not ok and not refused_why and said:
                refused_why = why
                log.info("shopper: wording refused (%s), asking once more", why)
                contents.append(content)
                contents.append({"role": "user", "parts": [{"text": json.dumps({"your_reply_cannot_be_spoken": why, "say_it_again": "Use only names, numbers and claims found in the product list, the screen or the tool results. Same language."})}]})
                continue
            if answer_only and (last is None or last.result is None):
                # the length limit is for the answer AND the store's question together: shorten the answer, never lose it
                theirs = len([x for x in phrasing._SENTENCE_END.split(question) if x.strip()])
                said = then_ask(_trim(said, (limits[0] - len(question) - 1, max(1, limits[1] - theirs))), question)
            if last is None:
                # nothing to change on screen: a plain answer to a question (advice, small talk), under the same guard
                if not ok:
                    return nothing_to_say()
                if result is None:
                    result = await brain.turn(source="typed", ui={"action": "back"})  # a first sentence that was a question: the products go on screen under the answer
                return Led({**_with_reply(result, said), "events": []}, said, True, "ok", None)
            if ok:
                asks = store_asks(last.result["reply"]["text"]) if last.result else ""
                return Led(_with_reply(result, said), said, True, "ok", route, asks=asks)
            return _finish(last, result, route, f"guard:{why}")
        contents.append(content)  # the model's own turn, as it came (it carries what Gemini needs to continue)
        responses = []
        for fc in asked:
            calls += 1
            name, args = fc.get("name", ""), fc.get("args") or {}
            asked_at = time.monotonic()
            if calls > MAX_TOOL_CALLS:
                out = _refused("too many tools in one turn")
            elif name not in {d["name"] for d in declarations}:
                out = _refused("that tool is not available now")  # a model can name a tool it was not offered: a question must never fill the cart
            elif name == "add_extra" and _HOW_MANY.search(text):
                out = _refused("they said how many, not that they want the extra: use set_quantity")
            elif name == "add_extra" and selling and not _asked_for_extra(text, str(args.get("id")), tools):
                out = _refused("the customer has not asked for this extra: only add it when they name it or say yes to your offer of it")
            elif name in ("checkout", "add_extra") and only_asking(text):
                out = _refused("they asked a question: answer it in words and change nothing; the store asks again whether to go ahead")
            elif name == "checkout" and "add_to_cart" in worked and not _DONE_ADDING.search(text):
                out = _refused("they only asked for a product: let the store offer its add-on first; checkout only when they say they are done")
            elif name == "show_extras" and "add_to_cart" in worked and (result or {}).get("view", {}).get("state") == "UPSELL":
                out = _refused("the store is already offering the add-on on the screen: ask about it")
            elif name in ("add_to_cart", "add_extra") and (name, str(args.get("id"))) in added:
                out = added[(name, str(args.get("id")))]  # the model asked for the same add again in this turn (after its wording was refused, or twice at once): one add, not two
            else:
                out = await tools.call(name, args, ctx)
                if name in ("add_to_cart", "add_extra") and out.result is not None:
                    added[(name, str(args.get("id")))] = out
            if name == "look_up":
                web_s += time.monotonic() - asked_at
            if out.result is not None:
                result = out.result
                ctx.last_result, ctx.view = result, result.get("view", {})
            if out.route is not None:
                route = out.route
            if out.result is not None or out.local:
                last = out
            if out.result is not None:
                worked.add(name)
            seen.append(json.dumps(out.facts, ensure_ascii=False))
            log.info("shopper tool: %s -> %s", name, (out.result or {}).get("view", {}).get("state") or ("explained" if out.local else "refused"))
            responses.append({"functionResponse": {"name": name, "response": out.facts}})
            done = done and (out.result is not None or out.local)
        if result is None and (route is not None or (selling and last is not None)):
            # the first thing in a conversation was an explanation: the screen needs something under the route card
            result = await brain.turn(source="typed", ui={"action": "back"})
            ctx.last_result = result
        # The total before payment is always the store's own words, exactly.
        exact = last is not None and last.result is not None and (result or {}).get("view", {}).get("state") == "CONFIRM"
        if done and last is not None and (exact or store_line_first(selling)):
            line = last.say or (result or {}).get("reply", {}).get("text", "")
            if line:
                log.info("shopper: the store's line is spoken at once (%.2f s, %d model call%s)", time.monotonic() - started, model_calls, "" if model_calls == 1 else "s")
                return Led(_with_reply(result, line), line, False, "store_line", route, fast=True, asks=store_asks(line) if last.result else "")
        contents.append({"role": "user", "parts": responses})
    return _finish(last, result, route, "out_of_time") or nothing_to_say()


def _trim(text: str, limits: tuple[int, int] | None = None) -> str:
    """A model that runs on is cut after its third sentence, at a sentence end (never mid-sentence), so a good answer is not lost for being long."""
    parts = [s for s in phrasing._SENTENCE_END.split(text.strip()) if s.strip()]
    kept: list[str] = []
    max_chars, max_sentences = limits or (MAX_CHARS, MAX_SENTENCES)
    for s in parts[:max_sentences]:
        if len(" ".join([*kept, s])) > max_chars:
            break
        kept.append(s)
    return " ".join(kept) if kept else text.strip()


def _with_reply(result: dict | None, text: str) -> dict:
    result = result or {"reply": {"text": "", "lang": "en"}, "view": {"state": "IDLE", "cards": [], "chips": [], "cart": [], "total": 0}, "events": []}
    return {**result, "reply": {**result.get("reply", {}), "text": text}}


def _finish(last: Outcome | None, result: dict | None, route: dict | None, why: str) -> Led | None:
    """The model's words were refused or it ran out of time: the screen already shows what the tools did, and the store's own line is said."""
    if last is None:
        return None
    line = last.say or (result or {}).get("reply", {}).get("text", "")
    return Led(_with_reply(result, line), line, False, why, route, asks=store_asks(line) if last.result else "")


async def run(
    http: aiohttp.ClientSession,
    brain: Brain,
    role: Role,
    shop: sales.Shop,
    text: str,
    lang: str,
    view: dict,
    question: str,
    history: list[tuple[str, str]],
) -> Led | None:
    """The sales agent (kept as the simple entry point): TVs and extras."""
    return await run_tools(http, brain, role, SalesTools(shop, role), text, lang, {"view": view} if view else None, question, history)


def _ui_action(name: str, args: dict, shop: sales.Shop) -> dict | None:
    """Kept for the tests: the engine action a sales tool call becomes."""
    return SalesTools(shop, role_stub(shop)).action(name, args)


def role_stub(shop: sales.Shop) -> Role:
    return Role(pack="tv-retail", items=list(shop.items.values()))
