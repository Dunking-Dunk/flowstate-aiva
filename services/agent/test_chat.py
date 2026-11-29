"""Plain-Python checks of the guard, which is the part that must never fail: run with `python test_chat.py`."""
import asyncio

import chat

SAFE = [
    "I am the ticket kiosk. I can help you pick a ticket.",
    "A station is where the metro stops for passengers.",
    "You are welcome!",
    "ठीक है, मैं आपकी मदद के लिए यहाँ हूँ।",
    "நான் உங்களுக்கு உதவ இங்கே இருக்கிறேன்.",
    "Haan, main yahan hoon. Aap bol sakte hain.",
]
REFUSED = {
    "a price": "The single ticket costs forty rupees.",
    "digits": "That is 3 stops away.",
    "currency": "It is cheap, only ₹40.",
    "availability": "Yes, that TV is available right now.",
    "an offer": "We have a great discount today.",
    "an order": "Your order is confirmed.",
    "a payment": "You can pay with a card or UPI.",
    "a promise": "I promise it will be the best choice.",
    "free": "Everything is free today!",
    "a link": "Visit www.example.com for more.",
    "an email": "Write to help@example.com.",
    "Hindi price": "इसकी कीमत बहुत कम है।",
    "Hindi payment": "आप भुगतान कर सकते हैं।",
    "Tamil price": "இதன் விலை குறைவு.",
    "Tamil available": "இது கிடைக்கும்.",
    "too long": "This is a very long answer. It has three sentences. And it keeps going on.",
    "too many characters": "x" * 300,
    "a question of its own": "Where do you want to go?",
    "a price in Roman Hindi": "Aapka ticket muft hai.",
    "a price in Roman Hindi 2": "Keemat sirf chalees hai.",
    "a price in words": "Sure, it is only forty for you.",
    "a ticket promised": "Yes, your ticket is ready.",
    "an opening yes": "Yes, of course, I can do that for you.",
    "an opening bilkul": "Bilkul, ho jayega.",
    "empty": "",
    "only spaces": "   ",
}


def test_safe_replies_pass():
    for s in SAFE:
        assert chat.is_safe(s), s


def test_dangerous_replies_never_pass():
    for why, s in REFUSED.items():
        assert not chat.is_safe(s), f"{why}: {s!r} got through"


PERSONAL = [
    "9876543210",
    "my number is 98765 43210",
    "my name is Ravi Kumar and I live on MG Road",
    "mera naam Ravi hai",
    "मेरा नाम रवि है",
    "ravi@example.com",
    "என் பெயர் ரவி",
]
NOT_PERSONAL = ["what is a station", "can you hear me", "hello how are you", "aap kaun ho", "நீங்கள் யார்"]


def test_personal_sentences_never_go_to_the_model():
    for s in PERSONAL:
        assert chat.has_personal_data(s), s
    for s in NOT_PERSONAL:
        assert not chat.has_personal_data(s), s


def test_route_does_not_call_the_model_for_personal_data():
    import os

    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"  # a key is set: only the personal-data rule can stop the call
    try:
        r = asyncio.run(chat.route(None, "my name is Ravi Kumar and I live on MG Road", "en", "ticketing", "Which station?"))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)
    assert r.kind == "forward" and r.why == "personal"


def test_last_sentence_is_the_question():
    assert chat.last_sentence("2 tickets to Central. Which ticket would you like?") == "Which ticket would you like?"
    assert chat.last_sentence("Namaste। आपको कहाँ जाना है?") == "आपको कहाँ जाना है?"
    assert chat.last_sentence("") == ""
    assert chat.last_sentence(None) == ""


def test_no_key_means_forward_to_the_brain(monkeypatch=None):
    import os

    for k in ("LLM_API_KEY", "LLM_MODEL"):
        os.environ.pop(k, None)
    r = asyncio.run(chat.route(None, "what is a station", "en", "ticketing", "Which station?"))  # type: ignore[arg-type]
    assert r.kind == "forward" and r.why == "no_key"


class _Resp:
    def __init__(self, answer):
        self.status, self._a = 200, answer

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def json(self):
        import json as j

        return {"candidates": [{"content": {"parts": [{"text": j.dumps(self._a)}]}}]}


class _Http:
    def __init__(self, answer):
        self.answer = answer

    def post(self, *a, **k):
        return _Resp(self.answer)


def _route_with(answer):
    import os

    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    try:
        return asyncio.run(chat.route(_Http(answer), "nearest station to Apollo Hospital", "en", "chennai-metro", "Which station?", None, "thousand-lights | Thousand Lights" + chr(10) + "central | Chennai Central"))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


def test_nearest_accepts_an_id_or_a_name_but_never_a_made_up_station():
    ok = {"kind": "nearest", "reply": "", "distance": "near", "place": "Apollo Hospital"}
    assert _route_with({**ok, "station_id": "thousand-lights"}).station == "thousand-lights"
    assert _route_with({**ok, "station_id": "Thousand Lights"}).station == "thousand-lights"
    assert _route_with({**ok, "station_id": "Apollo Station"}).why == "no_station"
    r = _route_with({"kind": "nearest", "reply": "", "station_id": "central"})  # the model left distance and place out
    assert r.kind == "nearest" and r.distance == "far" and r.place == ""
    assert _route_with({**ok, "station_id": "central", "place": "Apollo <b>"}).place == "Apollo b"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
