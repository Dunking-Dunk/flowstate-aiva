"""Plain-Python checks of the sales agent that drives the screen: tool arguments, the guard on its words, and the loop. Run with `python test_shopper.py`."""
import asyncio
import os

import role as role_mod
import sales
import shopper

os.environ["AIVA_REPLY_WORDING"] = "model"  # most checks below are about the model's own words; the default (the store's line at once) has its own test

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
    assert a("compare", {"ids": ["nova55", "kiran55"]}) == {"action": "compare", "ids": ["nova55", "kiran55"]}
    assert a("compare", {"ids": ["nova55", "nova55"]}) is None  # the same TV twice
    assert a("compare", {"ids": ["nova55", "ghost"]}) is None  # an id that is not in stock
    assert a("compare", {"ids": ["nova55"]}) is None  # one TV is not a comparison
    assert a("compare", {"ids": ["nova55", "kiran55", "aura55", "x1", "x2"]}) is None  # a made-up id spoils it, and more than four are cut
    assert a("compare", {"first_id": "nova55", "second_id": "kiran55"}) == {"action": "compare", "ids": ["nova55", "kiran55"]}  # the old two-id form still works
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
    assert ok("The Nova 55 offers a smoother picture than the Kiran 55.")[0]  # "offers" as a verb is ordinary speech
    assert ok("Today's special offer on the Nova 55.")[1] == "added_claim"
    assert ok("It comes with a warranty.")[1] == "added_claim"  # a warranty the tools did not mention
    assert shopper.reply_ok("It comes with a warranty.", facts + " warranty_years 2", NAMES, "en")[0]  # the catalogue lists one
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


def test_a_long_answer_is_cut_at_a_sentence_end_not_thrown_away():
    long = "One. Two. Three. Four. Five."
    assert shopper._trim(long) == "One. Two. Three."
    assert shopper._trim("Short.") == "Short."
    assert shopper._trim(long, shopper.METRO_LIMITS) == "One. Two."  # the metro guide speaks at most two short sentences


def _go_with_screen(model, text, last_result):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    brain = _Brain()
    try:
        led = asyncio.run(shopper.run_tools(model, brain, ROLE, shopper.SalesTools(SHOP, ROLE), text, "en", last_result, "What is your budget?", []))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)
    return led, brain


SCREEN = {"reply": {"text": "Here are 2 TVs that fit.", "lang": "en"}, "view": {"state": "BROWSE", "cards": [{"id": "nova55", "title": "Nova 55", "price": 52990}], "chips": [], "cart": []}, "events": []}


def test_a_question_about_what_is_on_screen_is_answered_in_words_without_changing_it():
    model = _Model([[{"text": "The Nova 55 has 120 Hz, so cricket looks smoother than on the Kiran 55. Shall I show them together?"}]])
    led, brain = _go_with_screen(model, "which one is better for cricket", SCREEN)
    assert brain.sent == [] and led.own_words and "smoother" in led.reply and led.route is None
    # a plain answer that breaks the guard is not used (the usual path answers), and with no screen yet nothing is said at all
    bad = _Model([[{"text": "The Nova 55 is only Rs 30,000 today."}]])
    assert _go_with_screen(bad, "how much is the nova", SCREEN)[0] is None
    assert _go_with_screen(_Model([[{"text": "Hello!"}]]), "hello", None)[0] is None


def test_a_spec_quoted_for_the_tv_it_belongs_to_is_a_fact_but_another_number_is_not():
    model = _Model([[{"functionCall": {"name": "add_to_cart", "args": {"id": "nova55"}}}], [{"text": "Good choice, the Nova 55 has a smooth 120 Hz panel. Want a wall mount with it?"}]])
    led, _ = _go_with_screen(model, "I will take the Nova 55", SCREEN)
    assert led.own_words, led.why
    wrong = _Model([[{"functionCall": {"name": "add_to_cart", "args": {"id": "nova55"}}}], [{"text": "Good choice, the Nova 55 has a smooth 144 Hz panel."}]])
    assert not _go_with_screen(wrong, "I will take the Nova 55", SCREEN)[0].own_words


# --- the metro tools ---------------------------------------------------------------------------------------------------------------------

import json  # noqa: E402

from metro import Metro  # noqa: E402

DATA = json.load(open(os.path.join(os.path.dirname(__file__), "..", "..", "packs", "vertical", "chennai-metro", "dataset.json"), encoding="utf8"))
METRO = Metro(DATA)
METRO_ROLE = role_mod.from_json({"pack": "chennai-metro", "role": "guide", "place": "a Chennai Metro counter", "prompt": "Be a local.", "tools": ["screen", "guide", "nearest"]})


class _MetroBrain:
    def __init__(self):
        self.sent = []

    async def turn(self, **fields):
        self.sent.append(fields)
        return {"reply": {"text": "Where to?", "lang": "en"}, "view": {"state": "DISCOVER", "cards": [], "chips": [], "cart": [], "total": 0}, "events": []}


def _metro_go(model, text="how do I get to Guindy", last_result=None):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    brain = _MetroBrain()
    try:
        led = asyncio.run(shopper.run_tools(model, brain, METRO_ROLE, shopper.MetroTools(METRO, "central", "en"), text, "en", last_result, "Where to?", []))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)
    return led, brain


def test_the_way_is_drawn_from_the_metro_data_and_the_model_may_only_repeat_it():
    model = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy"}}}], [{"text": "Take the Blue Line towards Chennai International Airport for 9 stops to Guindy. The fare is Rs 30."}]])
    led, brain = _metro_go(model)
    assert led.own_words and led.route["to"] == "Guindy" and led.route["fare"] == METRO.fare("central", "guindy")
    assert led.route["steps"][0]["line"] == "blue" and "stops" in led.route["steps"][0]["text"]
    assert [s["action"] for s in [f["ui"] for f in brain.sent]] == ["back"]  # no screen yet: a plain one is put under the route card
    wrong = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy"}}}], [{"text": "It is only 5 stops and the fare is Rs 12."}]])
    led, _ = _metro_go(wrong)
    assert not led.own_words and led.reply == METRO.route_text("central", "guindy", "en")  # the dataset's own sentences are said instead
    assert led.route is not None  # and the card is still shown


def test_a_way_that_starts_at_a_named_station_starts_there_not_at_the_kiosk():
    reply = "From Koyambedu, take the Green Line. The fare is Rs 20."
    model = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy", "from_station": "Koyambedu"}}}], [{"text": reply}]])
    led, brain = _metro_go(model, "I want to go to Koyambedu metro to Guindy")
    assert led.route["from"] == "Koyambedu" and led.route["to"] == "Guindy" and led.route["fare"] == METRO.fare("koyambedu", "guindy")
    assert led.route["steps"][0]["text"].startswith("From Koyambedu,") and "From here" not in led.route["steps"][0]["text"]
    assert "set" not in [f["ui"]["action"] for f in brain.sent]  # no destination was set for a trip that does not begin at this kiosk
    assert METRO.route_text("koyambedu", "guindy", "en", True).startswith("From Koyambedu,")
    assert METRO.route_text("central", "guindy", "en").startswith("From here,")  # without a named start it is still the kiosk
    bad = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy", "from_station": "Atlantis"}}}], [{"text": "Sorry, I could not find that station."}]])
    refused = _metro_go(bad, "Atlantis to Guindy")[0]
    assert refused is None or refused.route is None  # an unknown start shows no route


def test_by_default_the_store_line_is_spoken_after_one_model_call():
    os.environ.pop("AIVA_REPLY_WORDING", None)
    try:
        model = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy"}}}], [{"text": "never asked for"}]])
        led, _ = _metro_go(model)
        assert led.fast and not led.own_words and led.why == "store_line" and led.reply == METRO.route_text("central", "guindy", "en")
        assert len(model.sent) == 1 and led.route["to"] == "Guindy"  # the second call, the model's wording, was not made
        refused = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "x-nowhere"}}}], [{"text": "Sorry, I could not find that station."}]])
        led, _ = _metro_go(refused, "how do I get to Nowhere")
        assert len(refused.sent) == 2  # a tool that failed still lets the model recover
        os.environ["AIVA_REPLY_WORDING"] = "model"
        model = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "guindy"}}}], [{"text": "Take the Blue Line towards Chennai International Airport for 9 stops to Guindy. The fare is Rs 30."}]])
        led, _ = _metro_go(model)
        assert led.own_words and not led.fast and len(model.sent) == 2
    finally:
        os.environ["AIVA_REPLY_WORDING"] = "model"


def test_the_model_is_told_to_count_the_people_a_customer_describes_and_never_to_assume_one():
    decl = next(d for d in shopper.METRO_DECLS if d["name"] == "set_trip")
    said = decl["parameters"]["properties"]["passengers"]["description"]
    assert "me and my wife" in said and "never guess 1" in said and "TOTAL" in said
    assert "do not assume one" in shopper.METRO_SYSTEM and "me and my wife" in shopper.METRO_SYSTEM


def test_a_travel_day_the_customer_says_is_set_and_anything_else_is_ignored():
    tomorrow = _Model([[{"functionCall": {"name": "set_trip", "args": {"destination": "Egmore", "passengers": 2, "when": "tomorrow"}}}], [{"text": "Noted."}]])
    assert _metro_go(tomorrow, "two to egmore tomorrow")[1].sent == [{"source": "typed", "ui": {"action": "set", "slots": {"destination": "egmore", "passengers": 2, "date_time": "tomorrow"}}}]
    odd = _Model([[{"functionCall": {"name": "set_trip", "args": {"destination": "Egmore", "when": "next year"}}}], [{"text": "Noted."}]])
    assert _metro_go(odd, "egmore")[1].sent == [{"source": "typed", "ui": {"action": "set", "slots": {"destination": "egmore"}}}]
    assert "same turn" in shopper.METRO_SYSTEM  # a sentence with destination, count and kind goes straight to the confirmation


def test_a_station_that_is_not_open_yet_is_said_so_and_sent_nowhere():
    model = _Model([[{"functionCall": {"name": "set_trip", "args": {"destination": "Lighthouse"}}}], [{"text": "Lighthouse is not open yet. Where else would you like to go?"}]])
    led, brain = _metro_go(model, "two tickets to Lighthouse")
    assert brain.sent == [] and led is not None and "not open yet" in led.reply
    route = _Model([[{"functionCall": {"name": "route_info", "args": {"station": "x-lighthouse"}}}], [{"text": "Sorry, that station is not open yet."}]])
    assert _metro_go(route, "how to reach Lighthouse")[1].sent == []


def test_a_trip_and_a_ticket_go_through_the_engine_with_only_valid_ids():
    model = _Model([[{"functionCall": {"name": "set_trip", "args": {"destination": "Egmore", "passengers": 2}}}], [{"text": "Two to Egmore, noted."}]])
    led, brain = _metro_go(model, "two to egmore")
    assert brain.sent == [{"source": "typed", "ui": {"action": "set", "slots": {"destination": "egmore", "passengers": 2}}}]
    made_up = _Model([[{"functionCall": {"name": "set_trip", "args": {"destination": "Atlantis"}}}], [{"text": "Sorry."}]])
    assert _metro_go(made_up)[1].sent == []
    bad_kind = _Model([[{"functionCall": {"name": "buy_ticket", "args": {"kind": "vip"}}}], [{"text": "Sorry."}]])
    assert _metro_go(bad_kind)[1].sent == []
    good = _Model([[{"functionCall": {"name": "buy_ticket", "args": {"kind": "return"}}}], [{"text": "Done."}]])
    assert _metro_go(good)[1].sent == [{"source": "typed", "ui": {"action": "add", "id": "return"}}]


def test_the_nearest_station_must_be_one_of_ours_and_is_honest_about_distance():
    ok = _Model([[{"functionCall": {"name": "nearest_station", "args": {"place": "IIT Madras", "station": "guindy", "distance": "far"}}}], [{"text": "Guindy is the nearest, but it is a fair distance, so an auto helps."}]])
    led, _ = _metro_go(ok, "nearest station to IIT Madras")
    assert led.route["to"] == "Guindy" and "fair distance" in METRO.nearest("IIT Madras", "guindy", "far", "central", "en")
    nope = _Model([[{"functionCall": {"name": "nearest_station", "args": {"place": "Phoenix", "station": "velachery", "distance": "near"}}}], [{"text": "Sorry."}]])
    assert _metro_go(nope, "nearest to Phoenix")[0] is None  # an unknown station changes nothing and the usual path answers


def test_the_metro_resolves_names_and_closed_stations():
    assert METRO.resolve("Arignar Anna Alandur") == ("alandur", None) or METRO.resolve("alandur")[0] == "alandur"
    assert METRO.resolve("Lighthouse") == (None, "Lighthouse")
    assert METRO.resolve("Atlantis") == (None, None)
    card = METRO.route_card("central", "airport", "en")
    assert card["fare"] == METRO.fare("central", "airport") and card["steps"] and METRO.route_card("central", "central", "en") is None


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
