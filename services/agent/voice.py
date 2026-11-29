"""Which speech models serve which language. The one place to change when a provider is added (for example a Hindi voice)."""
from __future__ import annotations

from livekit.plugins import deepgram

# Deepgram nova-3 streaming languages, taken from the models list for our key:
# en-IN, hi and ta are all there. Hinglish is heard as Hindi (the brain reads both scripts).
STT_LANGUAGE = {"en": "en-IN", "hi": "hi", "hinglish": "hi", "ta": "ta", "thanglish": "ta"}

# The brain's language pack for what the recogniser returns: Thanglish is heard as Tamil script, so the Tamil pack reads it.
BRAIN_LANGUAGE = {"en": "en", "hi": "hi", "hinglish": "hinglish", "ta": "ta", "thanglish": "ta"}

# Deepgram speaks English only among our languages (its voices: en, es, fr, de, it, ja, nl). For the others the kiosk's
# browser voice reads the reply, so the agent stays silent and sends the text.
SPEAKS = {"en"}
TTS_MODEL = "aura-2-thalia-en"

# Keyterm prompting (store names) is documented for the major languages; it is tried and dropped if Deepgram refuses.
KEYTERM_LANGUAGES = {"en-IN", "hi"}


# Deepgram refuses a keyterm list over about 500 tokens (it answered HTTP 400 for 40 terms that included Devanagari and
# Tamil). Latin text costs about a token per three letters; other scripts cost far more, so they are counted heavier.
KEYTERM_TOKEN_BUDGET = 250


def _in_script(term: str, code: str) -> bool:
    """Keep what the recogniser will actually hear: Latin always, plus the language's own script."""
    for ch in term:
        o = ord(ch)
        if ch.isascii():
            continue
        if code == "hi" and 0x0900 <= o <= 0x097F:
            continue
        if code == "ta" and 0x0B80 <= o <= 0x0BFF:
            continue
        return False
    return True


def _cost(term: str) -> int:
    return (len(term) // 3 + 1) if term.isascii() else len(term) * 2 + 1


def fit_keyterms(terms: list[str], code: str) -> list[str]:
    """The store's names, in the order given (most useful first), that suit this language and fit the budget."""
    out: list[str] = []
    used = 0
    for t in terms:
        if not _in_script(t, code) or used + _cost(t) > KEYTERM_TOKEN_BUDGET:
            continue
        out.append(t)
        used += _cost(t)
    return out


def stt_for(lang: str, keyterms: list[str]) -> deepgram.STT:
    code = STT_LANGUAGE.get(lang, "en-IN")
    kwargs: dict = {"model": "nova-3", "language": code, "interim_results": True, "punctuate": True, "smart_format": True}
    fitted = fit_keyterms(keyterms, code) if code in KEYTERM_LANGUAGES else []
    if fitted:
        kwargs["keyterm"] = fitted
    return deepgram.STT(**kwargs)


def tts_for(lang: str) -> deepgram.TTS | None:
    return deepgram.TTS(model=TTS_MODEL) if lang in SPEAKS else None
