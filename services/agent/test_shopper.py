"""Plain-Python checks of the sales agent that drives the screen: tool arguments, the guard on its words, and the loop. Run with `python test_shopper.py`."""
import asyncio
import os

import role as role_mod
import sales
import shopper

ITEMS = [
    {"id": "nova55", "label": "Nova 55", "price": 52990, "attrs": {"kind": "tv", "brand": "Nova", "size": 55, "panel": "QLED", "hz": 120, "sound_w": 40, "os": "Google TV", "stock": True}},
    {"id": "kiran55", "label": "Kiran 55", "price": 41990, "attrs": {"kind": "tv", "brand": "Kiran", "size": 55, "panel": "LED", "hz": 60, "sound_w": 20, "os": "Google TV", "stock": True}},
]
ROLE = role_mod.from_json(
    {
        "pack": "tv-retail",
        "role": "sales",
        "place": "a television showroom",
        "prompt": "Be warm.",
        "tools": ["screen", "advise"],
        "items": ITEMS,
        "details": {"size": {"type": "number", "allowed": [55]}, "budget": {"type": "money", "min": 1000}, "use_case": {"type": "choice", "values": ["cricket", "movies"]}},
    }
)
SHOP = sales.Shop(ROLE)
NAMES = {"nova 55", "kiran 55", "nova", "kiran", "55"}


def test_tool_arguments_become_engine_actions_only_when_they_make_sense():
    a = lambda n, args: shopper._ui_action(n, args, SHOP)  # noqa: E731
    assert a("show_catalog", {}) == {"action": "list"}
    assert a("show_catalog", {"size": 55.0, "max_price": 60000, "brand": " Nova ", "evil": "x"}) == {"action": "list", "filters": {"size": 55, "maxPrice": 60000, "brand": "Nova"}}
    assert a("compare", {"first_id": "nova55", "second_id": "kiran55"}) == {"action": "compare", "ids": ["nova55", "kiran55"]}
    assert a("compare", {"first_id": "nova55", "second_id": "nova55"}) is None  # the same TV twice
    assert a("compare", {"first_id": "nova55", "second_id": "ghost"}) is None  # an id that is not in stock
    assert a("add_to_cart", {"id": "ghost"}) is None and a("add_to_cart", {"id": "nova55"}) == {"action": "add", "id": "nova55"}
    assert a("set_details", {"size": 55, "budget": 60000, "use_case": "cricket", "colour": "red"}) == {"action": "set", "slots": {"size": 55, "budget": 60000, "use_case": "cricket"}}
    assert a("set_details", {"colour": "red"}) is None and a("pay", {}) is None  # nothing but the six tools


def test_the_models_words_may_only_use_what_the_tools_returned():
    facts = "The Nova 55 is Rs 52990 and the Kiran 55 is Rs 41990. Nova 55 has 120 Hz."
    ok = lambda t: shopper.reply_ok(t, facts, NAMES, "en")  # noqa: E731
    assert ok("The Nova 55 has a smoother 120 Hz picture, but the Kiran 55 costs Rs 41,990. Which suits you?") == (True, "ok")
    assert ok("The Nova 55 is only Rs 45,000 today.")[1] == "added_number"
    assert ok("The Samsung Frame is better for you.")[1] == "unknown_name"
    assert ok("I can give you a discount on the Nova 55.")[1] == "added_claim"
    assert ok("The Nova 55 is booked for you.")[1] == "added_claim"
    assert ok("Nice one. Good choice. Great screen. Fine.")[1] == "too_many_sentences"
    assert ok("Which size? Which budget?")[1] == "too_many_questions"
    assert ok("**Nova 55** is good")[1] == "markup" and ok("See www.nova.com")[1] == "markup" and ok("")[1] == "empty"
    assert shopper.reply_ok("this is plain english for a customer", facts, NAMES, "hi")[1] == "wrong_script"


# --- the loop, with a scripted model and a fake engine -------------------------------------------------------------------------------------


class _Resp:
    def __init__(self, data):
        self.status, self._d = 200, data

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def json(self):
        return self._d


class _Model:
    """Answers with the scripted turns, one per call; records what it was sent."""

    def __init__(self, turns):
        self.turns, self.sent = list(turns), []

    def post(self, url, json=None, **k):  # noqa: A002
        self.sent.append(json)
        return _Resp({"candidates": [{"content": {"role": "model", "parts": self.turns.pop(0)}}]})


class _Brain:
    def __init__(self):
        self.sent = []

    async def turn(self, **fields):
        self.sent.append(fields)
        ui = fields["ui"]
        cards = [{"id": i["id"], "title": i["label"], "price": i["price"]} for i in ITEMS]
        return {
            "reply": {"text": "Here are 2 TVs that fit.", "lang": "en"},
            "view": {"state": "BROWSE", "cards": cards if ui["action"] == "list" else cards[:1], "chips": [], "cart": []},
            "events": [],
        }


def _go(model, text="show me all the TVs"):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    brain = _Brain()
    try:
        led = asyncio.run(shopper.run(model, brain, ROLE, SHOP, text, "en", {}, "What is your budget?", []))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)
    return led, brain


def test_the_model_lists_the_catalogue_and_speaks_about_it():
    model = _Model(
        [
            [{"functionCall": {"name": "show_catalog", "args": {}}}],
            [{"text": "Here is everything we have, from the Kiran 55 at Rs 41,990 to the Nova 55. Anything you like?"}],
        ]
    )
    led, brain = _go(model)
    assert brain.sent == [{"source": "typed", "ui": {"action": "list"}}]  # the engine was asked to show the list
    assert led.own_words and led.why == "ok" and "Kiran 55" in led.reply
    assert led.result["view"]["state"] == "BROWSE"
    # the tool's answer went back to the model, with the cards and their prices from the engine
    answer = model.sent[1]["contents"][-1]["parts"][0]["functionResponse"]["response"]
    assert answer["screen"]["cards"][0]["price"] == 52990 and answer["store_says"] == "Here are 2 TVs that fit."


def test_words_that_break_the_guard_are_replaced_by_the_stores_line_but_the_screen_stays():
    model = _Model([[{"functionCall": {"name": "show_catalog", "args": {}}}], [{"text": "Both are on a huge discount, Rs 9,999 only!"}]])
    led, _ = _go(model)
    assert not led.own_words and led.why.startswith("guard:") and led.reply == "Here are 2 TVs that fit."
    assert led.result["view"]["cards"]  # what the tool put on screen stays


def test_no_tool_means_the_usual_path_answers():
    led, brain = _go(_Model([[{"text": "Hello there! How can I help?"}]]), "hello")
    assert led is None and brain.sent == []


def test_a_tool_with_nonsense_arguments_is_not_sent_to_the_engine():
    model = _Model([[{"functionCall": {"name": "add_to_cart", "args": {"id": "ghost"}}}], [{"text": "Sorry."}]])
    led, brain = _go(model, "add the ghost one")
    assert brain.sent == [] and led is None  # nothing was shown, so nothing is said by this path


def test_personal_details_never_go_to_the_model():
    model = _Model([])
    led, brain = _go(model, "my number is 98765 43210 show me the TVs")
    assert led is None and model.sent == []


def test_at_most_three_tool_calls_per_sentence():
    calls = [[{"functionCall": {"name": "show_catalog", "args": {}}}] for _ in range(5)]
    model = _Model(calls + [[{"text": "Here you are."}]])
    led, brain = _go(model)
    assert len(brain.sent) == 3 and led is not None


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
