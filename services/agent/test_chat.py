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
    "empty": "",
    "only spaces": "   ",
}


def test_safe_replies_pass():
    for s in SAFE:
        assert chat.is_safe(s), s


def test_dangerous_replies_never_pass():
    for why, s in REFUSED.items():
        assert not chat.is_safe(s), f"{why}: {s!r} got through"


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


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
