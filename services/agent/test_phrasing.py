"""Checks of the Tier 1 phrasing guard, the part that must never let a wrong fact through: run with `python test_phrasing.py`."""
import asyncio
import os

import phrasing
from phrasing import acceptable

BRAIN_EN = "2 tickets to Central. Which ticket would you like?"
BRAIN_CONFIRM = "2 tickets, Single journey, total Rs 80. Shall we continue?"
BRAIN_HI = "सेंट्रल के लिए 2 टिकट। कौन सा टिकट चाहिए?"
BRAIN_PLAIN = "Done! Say or type your phone number, and I will send the receipt and your ticket details."


def ok(canonical, candidate, lang="en"):
    good, why = acceptable(canonical, candidate, lang)
    assert good, f"should pass but was refused ({why}): {candidate!r}"


def refused(canonical, candidate, reason, lang="en"):
    good, why = acceptable(canonical, candidate, lang)
    assert not good, f"got through: {candidate!r}"
    assert why == reason, f"refused for {why}, expected {reason}: {candidate!r}"


def test_good_rewordings_pass():
    ok(BRAIN_EN, "Sure, 2 tickets to Central. Which ticket would you like?")
    ok(BRAIN_EN, "Got it, Central it is, and 2 tickets. Which one would you like?")  # "which one" is not a count
    ok(BRAIN_CONFIRM, "That is 2 tickets, Single journey, total Rs 80. Shall we go ahead?")
    ok(BRAIN_PLAIN, "All done! Tell me or type your phone number and I will send you the receipt and ticket details.")
    ok(BRAIN_HI, "ज़रूर, सेंट्रल के लिए 2 टिकट। आपको कौन सा टिकट चाहिए?", "hi")


def test_a_changed_or_added_number_never_passes():
    refused(BRAIN_EN, "3 tickets to Central. Which ticket would you like?", "added_number")
    refused(BRAIN_CONFIRM, "2 tickets, Single journey, total Rs 60. Shall we continue?", "added_number")
    refused(BRAIN_EN, "Two tickets to Central. Which ticket would you like?", "dropped_number")  # the count written in words instead
    refused(BRAIN_EN, "2 tickets to Central, that is two stops away. Which ticket would you like?", "added_claim")  # a number word added
    refused(BRAIN_EN, "Sure. Which ticket would you like?", "dropped_number")
    refused(BRAIN_CONFIRM, "Single journey for 2 passengers. Shall we continue?", "dropped_number")


def test_nothing_the_store_did_not_say_is_added():
    refused(BRAIN_EN, "2 tickets to Central, and it is free today. Which ticket would you like?", "added_claim")
    refused(BRAIN_EN, "Your order is confirmed. 2 tickets to Central. Which ticket would you like?", "added_claim")
    refused(BRAIN_EN, "2 tickets to Central, only a few left. Which ticket would you like?", "added_claim")
    refused(BRAIN_EN, "2 tickets to Central. Which ticket would you like? Visit www.example.com", "added_claim")
    refused(BRAIN_PLAIN, "Done! Your ticket is ready. Say or type your phone number for the receipt and ticket details.", "added_claim")
    # a claim the brain itself made may stay
    ok("Your order is confirmed. Total Rs 80. Pay now?", "Your order is confirmed, total Rs 80. Shall I take the payment? Pay now?".replace(" Shall I take the payment?", ""))


def test_names_and_the_question_are_kept():
    refused(BRAIN_EN, "2 tickets for you. Which ticket would you like?", "dropped_name")
    refused(BRAIN_EN, "2 tickets to Central.", "question_changed")
    refused(BRAIN_EN, "2 tickets to Central. Which ticket? Single or return?", "question_changed")
    refused(BRAIN_PLAIN, "Done! What is your phone number? I will send the receipt and your ticket details.", "added_question")


def test_language_and_shape():
    refused(BRAIN_HI, "2 tickets to Central. Which ticket would you like?", "wrong_script", "hi")
    refused("Done! Say your phone number.", "हो गया! अपना फ़ोन नंबर बताइए।", "wrong_script", "en")
    refused(BRAIN_EN, "**2 tickets** to Central. Which ticket would you like?", "markup")
    refused(BRAIN_EN, "2 tickets to Central 🙂. Which ticket would you like?", "markup")
    refused(BRAIN_EN, "", "empty")
    refused(BRAIN_EN, "2 tickets to Central. " + "That is a lot of words for one line. " * 10 + "Which ticket would you like?", "too_long")


def test_no_key_and_personal_turns_never_reach_the_model():
    for k in ("LLM_API_KEY", "LLM_MODEL"):
        os.environ.pop(k, None)
    mem = phrasing.Memory()
    r = asyncio.run(phrasing.rephrase(None, BRAIN_EN, "two tickets", mem, "en", "ticketing"))  # type: ignore[arg-type]
    assert r == (None, "no_key")
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"  # a key is set: only the personal-data rule can stop the call
    try:
        r = asyncio.run(phrasing.rephrase(None, BRAIN_PLAIN, "9876543210", mem, "en", "ticketing"))  # type: ignore[arg-type]
        assert r == (None, "personal")
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


def test_memory_keeps_only_the_last_few_replies():
    m = phrasing.Memory(size=3)
    for i in range(6):
        m.remember(f"reply {i}")
    assert list(m.replies) == ["reply 3", "reply 4", "reply 5"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
