"""Which speech models serve which language. The one place to change when a provider is added (for example a Hindi voice)."""
from __future__ import annotations

import os

import aiohttp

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


def sarvam_terms(keyterms: list[str]) -> list[str] | None:
    """The store's own names for Sarvam's recogniser (saaras:v4 takes up to 50): Latin and Devanagari, which it spells in those scripts."""
    terms = fit_keyterms(keyterms, "hi")[:50]
    return terms or None


def _auto_stt(keyterms: list[str] | None = None):
    """Auto language: Sarvam's recogniser hears English, Hindi and Tamil (and more) and says which one it heard."""
    return sarvam.STT(language="unknown", model=SARVAM_STT_MODEL, api_key=sarvam_key(), keyterms=sarvam_terms(keyterms or []))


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


SARVAM_STT_LANGUAGE = {"en": "en-IN", "hi": "hi-IN", "hinglish": "hi-IN", "ta": "ta-IN", "thanglish": "ta-IN"}


def _has(name: str) -> bool:
    return bool(os.environ.get(name, "").strip())


def stt_provider(lang: str, hearing: str = "auto") -> str | None:
    """Who hears this language: the admin's setting, then the keys. Mirrors speechProviders in apps/web/src/core/modes.ts."""
    dg, sv = _has("DEEPGRAM_API_KEY"), bool(sarvam_key())
    if lang == "auto":
        return "sarvam" if sv else None  # only Sarvam's recogniser says which language it heard
    if hearing == "sarvam":
        order = ["sarvam", "deepgram"]
    elif hearing == "deepgram":
        order = ["deepgram", "sarvam"]
    else:  # auto: Deepgram for English (store names boosted, confidence), Sarvam for the Indian languages
        order = ["deepgram", "sarvam"] if lang == "en" else ["sarvam", "deepgram"]
    for p in order:
        if (p == "deepgram" and dg) or (p == "sarvam" and sv):
            return p
    return None


def stt_for(lang: str, keyterms: list[str], hearing: str = "auto"):
    if lang == "auto":
        return _auto_stt(keyterms)
    if stt_provider(lang, hearing) == "sarvam":
        return sarvam.STT(language=SARVAM_STT_LANGUAGE.get(lang, "en-IN"), model=SARVAM_STT_MODEL, api_key=sarvam_key(), keyterms=sarvam_terms(keyterms))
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
SARVAM_LANGUAGE = {"en": "en-IN", "hi": "hi-IN", "hinglish": "hi-IN", "ta": "ta-IN", "thanglish": "ta-IN"}
SARVAM_MODEL = os.environ.get("SARVAM_TTS_MODEL", "bulbul:v3")
SARVAM_SPEAKER = os.environ.get("SARVAM_SPEAKER", "ritu")  # a woman's voice, to match the 3D assistant (v3 speakers work in every language; shubh is a male one)
SAMPLE_RATE = 24000  # the same for every voice, so a fallback does not change the pitch of the stream


def sarvam_key() -> str:
    return (os.environ.get("SARVAM_API_KEY") or os.environ.get("SARVAM_KEY") or "").strip()


def tts_chain(lang: str, mode: str = "brain", voice: str = "auto") -> list[str]:
    """Who speaks this language, first choice first (the rest are the backups). Mirrors speechProviders in apps/web/src/core/modes.ts.
    Deepgram speaks only English; Sarvam speaks English (Indian), Hindi and Tamil; Gemini (open conversation) backs up Hindi and Tamil."""
    dg, sv = _has("DEEPGRAM_API_KEY"), bool(sarvam_key())
    if lang in SPEAKS:  # English
        order = ["sarvam", "deepgram"] if voice == "sarvam" else (["deepgram"] if voice == "deepgram" and dg else ["deepgram", "sarvam"])
    else:
        order = ["sarvam"] if voice != "deepgram" else []
    chain = [p for p in order if (p == "deepgram" and dg) or (p == "sarvam" and sv)]
    if lang not in SPEAKS and mode == "gemini" and lang in GEMINI_VOICE_LANGUAGES:
        chain.append("gemini")
    return chain


def speaks(lang: str, mode: str = "brain", voice: str = "auto") -> bool:
    """Whether the agent has a voice for this language. If not, the kiosk's browser voice reads the reply."""
    return bool(tts_chain(lang, mode, voice))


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


def tts_for(lang: str, mode: str = "brain", voice: str = "auto"):
    voices = []
    for name in tts_chain(lang, mode, voice):
        voices.append(deepgram.TTS(model=TTS_MODEL) if name == "deepgram" else _sarvam(lang) if name == "sarvam" else _gemini(lang))
    if not voices:
        return None
    # One voice that fails (a quota, an outage) hands over to the next, within the same reply.
    return voices[0] if len(voices) == 1 else lk_tts.FallbackAdapter(voices)


# Sarvam says that Indian words written in Latin letters ("Aapka order confirm ho gaya hai") "significantly reduce output quality". Our
# Hinglish and Thanglish replies are written that way, so before they are SPOKEN they are turned into Hindi / Tamil script (the screen keeps
# the Latin text). About 0.8 s per reply; on any failure the original text is spoken.
NATIVE_SCRIPT_TARGET = {"hinglish": "hi-IN", "thanglish": "ta-IN"}


async def to_native_script(http, text: str, lang: str) -> str:
    target = NATIVE_SCRIPT_TARGET.get(lang)
    key = sarvam_key()
    if not target or not key or not text.strip() or len(text) > 1000:
        return text
    try:
        async with http.post(
            "https://api.sarvam.ai/transliterate",
            json={"input": text, "source_language_code": "en-IN", "target_language_code": target, "spoken_form": False},
            headers={"api-subscription-key": key},
            timeout=aiohttp.ClientTimeout(total=4.0),
        ) as r:
            if r.status != 200:
                return text
            out = (await r.json()).get("transliterated_text")
        return out.strip() if isinstance(out, str) and out.strip() else text
    except Exception:  # noqa: BLE001 - never hold up the voice for this
        return text
