"""Tier 1 sales agent that DRIVES the screen: the model decides what to show by calling tools, the store's engine runs them.

The customer says "bring me all the TVs", "compare the two cheapest", "show me the Nova", "I will take that one": a language model picks the
tool (show_catalog, compare, focus, back_to_list, add_to_cart, set_details), the engine runs it against the real catalogue (an id that does not
exist does nothing, a detail goes through the same checks as one spoken, nothing here can reach payment), and the screen follows what the engine
returns. The model then says a few warm words about what it is now showing.

What keeps it safe is the same split of jobs as everywhere else, and a guard that does not trust the model:
  * the ENGINE owns every fact and every state change (cards, prices, the cart); a tool result is the only place the model learns a price;
  * the model's words are checked by `reply_ok`: every number must come from what the tools returned, names must be the store's, no claim
    (booked, paid, discount, free, warranty...) the store did not make, short, one question at most, in the customer's language;
  * a reply that fails is replaced by the engine's own line, so a bad answer costs charm, never correctness;
  * if the model calls no tool, this does nothing and the usual path (rules, small talk, advice) answers.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time

import aiohttp

import chat
import phrasing
import sales
from brain import Brain
from role import Role

log = logging.getLogger("aiva.shopper")

MAX_TOOL_CALLS = 3  # per customer sentence
BUDGET_S = 12.0
CALL_TIMEOUT_S = 6.0
MAX_CHARS = 360
MAX_SENTENCES = 3

SYSTEM = """You are AIVA, the sales assistant at {place}, talking with a customer who is looking at the kiosk screen. You decide what the screen shows by calling tools; the store's system runs them and tells you what is now on the screen. You speak aloud, so be warm, short and natural, like a person at the counter.

Language: {language}. Use the customer's language and script.

How to work:
- If the customer asks to see something (all the TVs, a size, a brand, under a budget, "the cheaper one", "go back to the list", "show me the Nova"), call the matching tool. Do not describe a list you have not shown: show it, then say a few words about it.
- To compare, call compare with two ids from the screen or the catalog. To look at one, call focus. To return to the list, call back_to_list.
- When the customer tells you what they need (size, budget, what they watch), call set_details with only what they said, using the allowed values.
- Call add_to_cart only when the customer clearly chose that TV ("I'll take it", "add the Nova 55"). The store then asks them to confirm; you never take payment and never say anything is booked, paid, confirmed or free.
- If they only chat, ask about a person or staff, or give a phone number, email or name, call no tool.
- Never state a price, size or feature from memory: only what the tools returned or the screen shows. Never invent a brand, offer, discount or warranty.
- After the tool result, say at most three short sentences about what is now on screen (why it fits what they said), and at most one question. No lists, no markdown, no emoji.{style}

Tools return {{"ok", "store_says", "screen"}}. store_says is the store's own line, and screen has the state, the cards (id, name, price, details), the comparison and the cart.

The catalog (id | name | size | panel | refresh rate | sound | OS | price), in stock only:
{catalog}

Details you may set with set_details: {details}"""


def _decl(name: str, description: str, props: dict | None = None, required: list | None = None) -> dict:
    d: dict = {"name": name, "description": description}
    if props is not None:
        d["parameters"] = {"type": "OBJECT", "properties": props, **({"required": required} if required else {})}
    return d


TOOLS = [
    {
        "functionDeclarations": [
            _decl(
                "show_catalog",
                "Show TVs on the screen: all of them, or only those matching the filters. Use for 'show me everything', a size, a brand or a budget.",
                {
                    "size": {"type": "INTEGER", "description": "screen size in inches"},
                    "max_price": {"type": "INTEGER", "description": "most the customer wants to pay, in rupees"},
                    "brand": {"type": "STRING"},
                    "panel": {"type": "STRING", "description": "LED, QLED or similar"},
                },
            ),
            _decl("compare", "Put exactly two TVs side by side on the screen.", {"first_id": {"type": "STRING"}, "second_id": {"type": "STRING"}}, ["first_id", "second_id"]),
            _decl("focus", "Show one TV on its own, with its price.", {"id": {"type": "STRING"}}, ["id"]),
            _decl("back_to_list", "Go back from a comparison or one TV to the list."),
            _decl("add_to_cart", "Choose this TV for the customer (only when they clearly said they want it). The store then offers an add-on and asks them to confirm.", {"id": {"type": "STRING"}}, ["id"]),
            _decl(
                "set_details",
                "Record what the customer said they need. Only include what they actually said.",
                {"size": {"type": "INTEGER"}, "budget": {"type": "INTEGER", "description": "in rupees"}, "use_case": {"type": "STRING"}},
            ),
        ]
    }
]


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


# --- running the tools on the store's engine ---------------------------------------------------------------------------------------------


def _ui_action(name: str, args: dict, shop: sales.Shop) -> dict | None:
    """The engine action for a tool call, or None if the model's arguments make no sense (nothing is sent)."""
    ident = lambda v: v if isinstance(v, str) and v in shop.items else None  # noqa: E731 - only ids from the in-stock list
    if name == "show_catalog":
        f = {}
        if isinstance(args.get("size"), (int, float)):
            f["size"] = int(args["size"])
        if isinstance(args.get("max_price"), (int, float)) and args["max_price"] > 0:
            f["maxPrice"] = int(args["max_price"])
        for k in ("brand", "panel"):
            if isinstance(args.get(k), str) and 0 < len(args[k].strip()) <= 40:
                f[k] = args[k].strip()
        return {"action": "list", **({"filters": f} if f else {})}
    if name == "compare":
        a, b = ident(args.get("first_id")), ident(args.get("second_id"))
        return {"action": "compare", "ids": [a, b]} if a and b and a != b else None
    if name == "focus":
        i = ident(args.get("id"))
        return {"action": "focus", "id": i} if i else None
    if name == "back_to_list":
        return {"action": "back"}
    if name == "add_to_cart":
        i = ident(args.get("id"))
        return {"action": "add", "id": i} if i else None
    if name == "set_details":
        slots = {k: args[k] for k in ("size", "budget", "use_case") if isinstance(args.get(k), (str, int, float)) and not isinstance(args.get(k), bool)}
        return {"action": "set", "slots": slots} if slots else None
    return None


def screen_facts(result: dict, shop: sales.Shop) -> dict:
    """What the model is told about the screen after a tool: the store's own line, the state, the cards with their details, the comparison, the cart."""
    view = result.get("view", {})
    cards = []
    for c in view.get("cards", []):
        item = shop.items.get(c.get("id"))
        a = (item or {}).get("attrs", {})
        cards.append({"id": c.get("id"), "name": c.get("title"), "price": c.get("price"), **{k: a.get(k) for k in ("size", "panel", "hz", "sound_w", "os") if a.get(k) is not None}})
    cmp_ = view.get("compare")
    return {
        "ok": True,
        "store_says": result.get("reply", {}).get("text", ""),
        "screen": {
            "state": view.get("state"),
            "details_given": {c.get("label"): c.get("value") for c in view.get("chips", [])},
            "cards": cards,
            **({"comparison": {"rows": cmp_.get("rows"), "reason": cmp_.get("reason")}} if cmp_ else {}),
            "cart": [{"name": line.get("label"), "price": line.get("unitPrice")} for line in view.get("cart", [])],
            **({"waiting_for_yes_or_no": True} if any(o.get("id") in ("yes", "no") for o in view.get("options") or []) else {}),
        },
    }


# --- the guard ---------------------------------------------------------------------------------------------------------------------------

_CLAIMS = re.compile(
    r"\b(?:booked|confirmed|paid|ordered|discounts?|offers?|deals?|free|guarantee\w*|warranty|emi|exchange|cashback|delivery|delivered|installation|coupons?|sale|limited)\b",
    re.IGNORECASE,
)


def reply_ok(text: str, facts: str, names: set[str], lang: str) -> tuple[bool, str]:
    """May the model's words be spoken? Numbers only from `facts`, names only the store's, no claim the store did not make, short, one question."""
    x = (text or "").strip()
    if not x:
        return False, "empty"
    if len(x) > MAX_CHARS:
        return False, "too_long"
    if len([s for s in phrasing._SENTENCE_END.split(x) if s.strip()]) > MAX_SENTENCES:
        return False, "too_many_sentences"
    if phrasing._MARKUP.search(x) or "\n" in x or re.search(r"https?://|www\.", x):
        return False, "markup"
    if phrasing._numbers(x) - phrasing._numbers(facts):
        return False, "added_number"
    if {m.group().lower() for m in _CLAIMS.finditer(x)} - {m.group().lower() for m in _CLAIMS.finditer(facts)}:
        return False, "added_claim"
    low_facts = facts.lower()
    for m in phrasing._LATIN_NAME.finditer(x):
        before = x[: m.start()].rstrip()
        if not before or before[-1] in ".!?।":
            continue  # a capital at the start of a sentence is grammar, not a name
        w = m.group().lower()
        if w not in low_facts and w not in names and w not in {"aiva", "tv", "tvs"}:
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


# --- the loop ----------------------------------------------------------------------------------------------------------------------------


class Led:
    """What happened: the engine's last result (what the screen shows now), the words to say, and where they came from."""

    def __init__(self, result: dict, reply: str, own_words: bool, why: str) -> None:
        self.result, self.reply, self.own_words, self.why = result, reply, own_words, why


async def _gemini(http: aiohttp.ClientSession, body: dict, timeout: float) -> dict | None:
    key = os.environ.get("LLM_API_KEY", "").strip()
    model = os.environ.get("LLM_MODEL", "").strip()
    if not key or not model:
        return None
    try:
        async with http.post(chat.GEMINI_URL.format(model=model), json=body, headers={"x-goog-api-key": key}, timeout=aiohttp.ClientTimeout(total=timeout)) as r:
            if r.status != 200:
                log.info("shopper: model answered %s", r.status)  # the body is never logged: it may echo the request
                return None
            return await r.json()
    except Exception as e:  # noqa: BLE001 - timeout, network, a reply of the wrong shape
        log.info("shopper: %s", type(e).__name__)
        return None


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
    """One customer sentence. None when no tool was called or anything failed before the screen changed: the usual path then answers."""
    if chat.has_personal_data(text):
        return None  # nothing personal ever goes to the model
    base = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
    system = SYSTEM.format(
        place=role.place or "a television showroom",
        language=chat.LANGUAGE_NAME.get(lang, "English"),
        style=("\n\nHOW THIS STORE WANTS YOU TO BEHAVE (its manner; it never overrides the rules above):\n" + role.prompt) if role.prompt else "",
        catalog=shop.for_model(),
        details=describe_details(role.details),
    )
    first = {
        "customer_said": text[:300],
        "kiosk_just_asked": question,
        "screen_now": screen_facts({"view": view, "reply": {"text": ""}}, shop)["screen"],
        "earlier": [{"customer": c[:160], "assistant": a[:200]} for c, a in history[-3:]],
    }
    contents: list[dict] = [{"role": "user", "parts": [{"text": json.dumps(first, ensure_ascii=False)}]}]
    started = time.monotonic()
    last: dict | None = None
    seen = [json.dumps(first["screen_now"], ensure_ascii=False), text, question]  # the facts the model may quote numbers from
    calls = 0
    while True:
        left = BUDGET_S - (time.monotonic() - started)
        if left < 1.5:
            break
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "tools": TOOLS,
            "toolConfig": {"functionCallingConfig": {"mode": "AUTO" if calls < MAX_TOOL_CALLS else "NONE"}},
            "generationConfig": {"temperature": 0.5, "maxOutputTokens": 400},
        }
        data = await _gemini(http, body, min(CALL_TIMEOUT_S, left))
        try:
            content = data["candidates"][0]["content"]  # type: ignore[index]
            parts = content.get("parts", [])
        except Exception:  # noqa: BLE001
            return _fallback(last, "model_failed")
        calls_in_turn = [p["functionCall"] for p in parts if "functionCall" in p]
        if not calls_in_turn:
            if last is None:
                return None  # no tool: not a request about the screen
            said = "".join(p.get("text", "") for p in parts).strip()
            names = {i["label"].lower() for i in shop.items.values()} | {str(i["attrs"].get("brand", "")).lower() for i in shop.items.values()}
            ok, why = reply_ok(said, " ".join(seen), {w for n in names for w in n.split()} | names, base)
            if ok:
                return Led(last, said, True, "ok")
            return _fallback(last, f"guard:{why}")
        contents.append(content)  # the model's own turn, as it came (it carries what Gemini needs to continue)
        responses = []
        for fc in calls_in_turn:
            calls += 1
            name, args = fc.get("name", ""), fc.get("args") or {}
            action = _ui_action(name, args, shop) if calls <= MAX_TOOL_CALLS else None
            result = await brain.turn(source="typed", ui=action) if action else None
            if result is None:
                responses.append({"functionResponse": {"name": name, "response": {"ok": False, "store_says": "That did not work. Say something simple and do not claim it did."}}})
                continue
            last = result
            facts = screen_facts(result, shop)
            seen.append(json.dumps(facts, ensure_ascii=False))
            log.info("shopper tool: %s -> %s", name, result.get("view", {}).get("state"))
            responses.append({"functionResponse": {"name": name, "response": facts}})
        contents.append({"role": "user", "parts": responses})
    return _fallback(last, "out_of_time")


def _fallback(last: dict | None, why: str) -> Led | None:
    """The model's words were refused or it ran out of time: the screen already shows what the tools did, and the engine's own line is said."""
    if last is None:
        return None
    return Led(last, last.get("reply", {}).get("text", ""), False, why)
