"""Which speech models serve which language. The one place to change when a provider is added (for example a Hindi voice)."""
from __future__ import annotations

import os

from livekit.agents import tts as lk_tts
from livekit.plugins import deepgram, google, sarvam

# Deepgram nova-3 streaming languages, taken from the models list for our key:
# en-IN, hi and ta are all there. Hinglish is heard as Hindi (the brain reads both scripts).
STT_LANGUAGE = {"en": "en-IN", "hi": "hi", "hinglish": "hi", "ta": "ta", "thanglish": "ta"}

# The brain's language pack for what the recogniser returns: Thanglish is heard as Tamil script, so the Tamil pack reads it.
BRAIN_LANGUAGE = {"en": "en", "hi": "hi", "hinglish": "hinglish", "ta": "ta", "thanglish": "ta"}

# Deepgram speaks English only among our languages (its voices: en, es, fr, de, it, ja, nl). For the others the kiosk's
# browser voice reads the reply, so the agent stays silent and sends the text.
SPEAKS = {"en"}
# A woman's voice, to match the 3D assistant on the screen (a girl). Other Aura 2 English voices: luna, andromeda (female); orion, apollo, arcas (male).
TTS_MODEL = os.environ.get("DEEPGRAM_VOICE", "aura-2-thalia-en")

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


SARVAM_STT_MODEL = os.environ.get("SARVAM_STT_MODEL", "saaras:v4")


def _auto_stt():
    """Auto language: Sarvam's recogniser hears English, Hindi and Tamil (and more) and says which one it heard."""
    return sarvam.STT(language="unknown", model=SARVAM_STT_MODEL, api_key=sarvam_key())


def detect_language(code: object, transcript: str, current: str) -> str | None:
    """Our language for what the recogniser heard: its own language code first, then the script of the words.
    None when it is another language or there are no words (keep what we have). Hindi mixed with English comes back as Hindi."""
    c = str(code or "").split("-")[0].split("_")[0].lower()
    if c in ("en", "hi", "ta"):
        return c
    letters = [ch for ch in transcript if ch.isalpha()]
    if not letters:
        return None
    share = lambda lo, hi: sum(1 for ch in letters if lo <= ord(ch) <= hi) / len(letters)  # noqa: E731
    if share(0x0900, 0x097F) > 0.5:
        return "hi"
    if share(0x0B80, 0x0BFF) > 0.5:
        return "ta"
    if share(0x41, 0x7A) > 0.8:
        return "en"
    return None


def stt_for(lang: str, keyterms: list[str]):
    if lang == "auto":
        return _auto_stt()
    code = STT_LANGUAGE.get(lang, "en-IN")
    kwargs: dict = {"model": "nova-3", "language": code, "interim_results": True, "punctuate": True, "smart_format": True}
    fitted = fit_keyterms(keyterms, code) if code in KEYTERM_LANGUAGES else []
    if fitted:
        kwargs["keyterm"] = fitted
    return deepgram.STT(**kwargs)


# With the Gemini hybrid on, Gemini's voice covers the languages Deepgram cannot speak (checked with our key: English, Hindi and Tamil
# all work, about 3 s to make a sentence). English stays on Deepgram, which is much quicker.
GEMINI_VOICE_LANGUAGES = {"hi", "hinglish", "ta", "thanglish"}
# google-genai 3.x defaults to an API version whose speech requests the service rejects (400 "Unknown name speechConfig"); v1beta accepts them.
os.environ.setdefault("GOOGLE_GENAI_API_VERSION", "v1beta")
GEMINI_TTS_MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts")
GEMINI_VOICE = os.environ.get("GEMINI_VOICE", "Kore")  # a woman's voice (Kore, Aoede, Leda are female; Charon, Puck, Orus, Fenrir male)
_STYLE = {
    "hi": "Speak in clear, natural Hindi, at a calm, friendly pace, like a helpful counter assistant.",
    "hinglish": "Read this Hindi, written in Latin letters, in clear, natural spoken Hindi at a calm, friendly pace.",
    "ta": "Speak in clear, natural Tamil, at a calm, friendly pace, like a helpful counter assistant.",
    "thanglish": "Read this Tamil, written in Latin letters, in clear, natural spoken Tamil at a calm, friendly pace.",
}


# Sarvam (built for Indian languages) is the first-choice voice for Hindi, Hinglish, Tamil and Thanglish when its key is set: about
# 1.1-1.5 s to the first audio (Gemini takes about 3 s), and it really speaks Tamil. Gemini stays as the backup (and as the only voice when
# there is no Sarvam key). The key is read from SARVAM_API_KEY, or SARVAM_KEY.
SARVAM_LANGUAGE = {"hi": "hi-IN", "hinglish": "hi-IN", "ta": "ta-IN", "thanglish": "ta-IN"}
SARVAM_MODEL = os.environ.get("SARVAM_TTS_MODEL", "bulbul:v3")
SARVAM_SPEAKER = os.environ.get("SARVAM_SPEAKER", "ritu")  # a woman's voice, to match the 3D assistant (v3 speakers work in every language; shubh is a male one)
SAMPLE_RATE = 24000  # the same for every voice, so a fallback does not change the pitch of the stream


def sarvam_key() -> str:
    return (os.environ.get("SARVAM_API_KEY") or os.environ.get("SARVAM_KEY") or "").strip()


def speaks(lang: str, mode: str = "brain") -> bool:
    """Whether the agent has a voice for this language. If not, the kiosk's browser voice reads the reply."""
    if lang in SPEAKS:
        return True
    if sarvam_key() and lang in SARVAM_LANGUAGE:
        return True
    return mode == "gemini" and lang in GEMINI_VOICE_LANGUAGES


def _gemini(lang: str):
    return google.beta.GeminiTTS(
        model=GEMINI_TTS_MODEL,
        voice_name=GEMINI_VOICE,
        api_key=os.environ.get("LLM_API_KEY", "").strip(),
        instructions=_STYLE[lang],
    )


def _sarvam(lang: str):
    return sarvam.TTS(
        target_language_code=SARVAM_LANGUAGE[lang],
        model=SARVAM_MODEL,
        speaker=SARVAM_SPEAKER,
        speech_sample_rate=SAMPLE_RATE,
        api_key=sarvam_key(),
    )


def tts_for(lang: str, mode: str = "brain"):
    if lang in SPEAKS:
        return deepgram.TTS(model=TTS_MODEL)
    voices = []
    if sarvam_key() and lang in SARVAM_LANGUAGE:
        voices.append(_sarvam(lang))
    if mode == "gemini" and lang in GEMINI_VOICE_LANGUAGES:
        voices.append(_gemini(lang))
    if not voices:
        return None
    # One voice that fails (a quota, an outage) hands over to the next, within the same reply.
    return voices[0] if len(voices) == 1 else lk_tts.FallbackAdapter(voices)
