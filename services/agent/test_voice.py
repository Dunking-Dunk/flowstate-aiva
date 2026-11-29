"""Plain-Python checks for the parts of the agent that do not need LiveKit: run with `python test_voice.py`."""
from voice import BRAIN_LANGUAGE, KEYTERM_TOKEN_BUDGET, STT_LANGUAGE, SPEAKS, _cost, fit_keyterms, speaks

# the list that made Deepgram answer HTTP 400: Devanagari and Tamil names mixed in with Latin ones
MIXED = ["Central", "Airport", "सेंट्रल", "சென்ட்ரல்", "central station", "sentral", "विमान", "பழைய கோட்டை"] * 8


def test_only_the_languages_own_script():
    assert all(t.isascii() for t in fit_keyterms(MIXED, "en-IN"))
    hi = fit_keyterms(MIXED, "hi")
    assert "सेंट्रल" in hi and "சென்ட்ரல்" not in hi
    ta = fit_keyterms(MIXED, "ta")
    assert "சென்ட்ரல்" in ta and "सेंट्रल" not in ta


def test_stays_inside_the_budget_and_keeps_the_most_useful_first():
    for code in ("en-IN", "hi", "ta"):
        out = fit_keyterms(MIXED * 3, code)
        assert sum(_cost(t) for t in out) <= KEYTERM_TOKEN_BUDGET
    assert fit_keyterms(["Central", "Airport", "Old Fort"], "en-IN") == ["Central", "Airport", "Old Fort"]  # order kept


def test_languages():
    assert STT_LANGUAGE["en"] == "en-IN" and STT_LANGUAGE["hi"] == "hi" and STT_LANGUAGE["ta"] == "ta"
    assert BRAIN_LANGUAGE["thanglish"] == "ta"  # Tamil script comes back, so the Tamil pack reads it
    assert SPEAKS == {"en"}  # Deepgram has no Hindi or Tamil voice


def test_who_has_a_voice():
    assert speaks("en") and speaks("en", "gemini")
    assert not speaks("hi") and not speaks("ta") and not speaks("hinglish")  # brain alone: the browser voice reads them
    assert speaks("hi", "gemini") and speaks("hinglish", "gemini") and speaks("ta", "gemini")  # Gemini's voice covers them


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
