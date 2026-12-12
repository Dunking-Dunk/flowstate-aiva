"""Which speech models serve which language. The one place to change when a provider is added (for example a Hindi voice)."""
from __future__ import annotations

import os
import re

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


# Sarvam's own speech detector (it decides which sound is a voice before it is transcribed) can be made stricter for a noisy counter. Each is unset by default, which is
# Sarvam's own default; scripts/crowd_bench.py measures what a setting does before it is kept. Names without AIVA_SARVAM_ are Sarvam's parameter names.
SARVAM_VAD_ENV = {
    "high_vad_sensitivity": ("AIVA_SARVAM_HIGH_SENSITIVITY", "bool"),
    "positive_speech_threshold": ("AIVA_SARVAM_POSITIVE", "float"),
    "negative_speech_threshold": ("AIVA_SARVAM_NEGATIVE", "float"),
    "min_speech_frames": ("AIVA_SARVAM_MIN_FRAMES", "int"),
    "first_turn_min_speech_frames": ("AIVA_SARVAM_FIRST_FRAMES", "int"),
    "start_speech_volume_threshold": ("AIVA_SARVAM_VOLUME", "float"),
}


def sarvam_vad_options(env=None) -> dict:
    """The speech-detector settings of Sarvam that the environment sets (a value that does not parse is ignored)."""
    env = os.environ if env is None else env
    out: dict = {}
    for name, (var, kind) in SARVAM_VAD_ENV.items():
        raw = str(env.get(var, "")).strip()
        if not raw:
            continue
        try:
            out[name] = raw.lower() in ("1", "true", "yes") if kind == "bool" else (int(raw) if kind == "int" else float(raw))
        except ValueError:
            continue
    return out


def sarvam_terms(keyterms: list[str]) -> list[str] | None:
    """The store's own names for Sarvam's recogniser (saaras:v4 takes up to 50): Latin and Devanagari, which it spells in those scripts."""
    terms = fit_keyterms(keyterms, "hi")[:50]
    return terms or None


def _auto_stt(keyterms: list[str] | None = None):
    """Auto language: Sarvam's recogniser hears English, Hindi and Tamil (and more) and says which one it heard."""
    return sarvam.STT(language="unknown", model=SARVAM_STT_MODEL, api_key=sarvam_key(), keyterms=sarvam_terms(keyterms or []), **sarvam_vad_options())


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
        return sarvam.STT(language=SARVAM_STT_LANGUAGE.get(lang, "en-IN"), model=SARVAM_STT_MODEL, api_key=sarvam_key(), keyterms=sarvam_terms(keyterms), **sarvam_vad_options())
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
SARVAM_MODEL = os.environ.get("SARVAM_TTS_MODEL", "").strip() or "bulbul:v3"  # docker compose passes an unset variable as an empty one: that means "the default"
SARVAM_SPEAKER = os.environ.get("SARVAM_SPEAKER", "").strip() or "ritu"  # a woman's voice, to match the 3D assistant (v3 speakers work in every language; shubh is a male one)


# Turn taking is by silence only: Silero VAD hears sound and quiet, not words, so it works the same in English, Hindi and Tamil. The price: a steady noise (a fan,
# a TV, a busy counter) keeps it "speaking" and the sentence is never closed, until the kiosk mutes the microphone. This is the safety net: when the recogniser's text
# has stopped changing for a while but the VAD still says "speaking", the turn is closed on the text we have.
STALL_S = float(os.environ.get("AIVA_STALL_S", "").strip() or 1.8)


def stalled_turn(user_state: str, interim: str, last_text_at: float, now: float, stall_s: float = STALL_S) -> bool:
    """True when the customer's turn should be closed now: the VAD says they are still speaking, there is text, and the text has not changed for stall_s seconds."""
    return user_state == "speaking" and bool(interim.strip()) and last_text_at > 0 and now - last_text_at >= stall_s


def side_talk(words: int, understood: bool, seconds_since_last: float | None, noisy: bool = True) -> str | None:
    """Why a turn the store did not understand should be left unanswered, or None to answer it as usual.
    A long turn that means nothing to the store is most likely other people talking to each other (an answer "sorry, say it again" to a neighbour is the failure),
    and a one or two word scrap right after a turn is most likely noise the recogniser guessed at. A short turn that is not a scrap still gets "say it again"."""
    if not noisy or understood:
        return None
    if words >= SIDE_TALK_WORDS:
        return "long and not understood"
    if words <= 2 and seconds_since_last is not None and seconds_since_last <= SCRAP_S:
        return "a scrap right after a turn"
    return None


SIDE_TALK_WORDS = int(os.environ.get("AIVA_SIDE_TALK_WORDS", "").strip() or 8)
SCRAP_S = float(os.environ.get("AIVA_SCRAP_S", "").strip() or 6.0)
SIDE_TALK_ON = os.environ.get("AIVA_SIDE_TALK", "").strip().lower() in ("1", "true", "yes", "on")


def _number(name: str, low: float, high: float) -> float | None:
    """A voice setting from the environment, or None (Sarvam's own default) when it is missing, not a number, or outside what Sarvam accepts."""
    try:
        v = float(os.environ.get(name, "").strip())
    except ValueError:
        return None
    return v if low <= v <= high else None


# The voices chosen by ear (6 December): the newer bulbul:v4-flash for English and Hindi (more natural, and about a third faster to produce), the older bulbul:v3 for
# Tamil, because v4-flash has no woman's voice in Tamil. SARVAM_TTS_MODEL_* and SARVAM_SPEAKER_* in .env override these, one language at a time.
DEFAULT_VOICES = {
    "EN": ("bulbul:v4-flash", "simran_en_customer"),
    "HI": ("bulbul:v4-flash", "ritu_hi_customer_warm"),
}


_VOICE_ID = re.compile(r"[A-Za-z0-9_.:-]{1,40}")


def chosen(choice: dict | None, key: str) -> str:
    """The voice the shop picked for one provider (admin > Persona), or "" for the standard. Only plain ids are taken: a value from the network is never trusted as it is."""
    v = (choice or {}).get(key)
    return v if isinstance(v, str) and _VOICE_ID.fullmatch(v) else ""


def sarvam_settings(lang: str, choice: dict | None = None) -> dict:
    """How Sarvam speaks one language. SARVAM_TTS_MODEL and SARVAM_SPEAKER are the defaults; SARVAM_TTS_MODEL_HI / _SPEAKER_HI (also _EN, _TA) override them for one
    language, because bulbul:v4-flash voices belong to one language each (and has no woman's voice in Tamil), while bulbul:v3 voices speak every language.
    SARVAM_PACE (0.5 to 2), SARVAM_TEMPERATURE (0.01 to 1: lower is steadier, higher more expressive), SARVAM_PITCH (-0.5 to 0.5), SARVAM_LOUDNESS (0.1 to 2.5)
    and SARVAM_PREPROCESS=true (reads numbers and English words out) are optional; try them with scripts/voice_samples.py."""
    short = {"hinglish": "HI", "thanglish": "TA"}.get(lang, lang.upper())
    default_model, default_speaker = DEFAULT_VOICES.get(short, (SARVAM_MODEL, SARVAM_SPEAKER))
    if os.environ.get("SARVAM_TTS_MODEL", "").strip() or os.environ.get("SARVAM_SPEAKER", "").strip():
        default_model, default_speaker = SARVAM_MODEL, SARVAM_SPEAKER  # one model for everything was asked for in .env: it wins over the built-in choice
    model = os.environ.get(f"SARVAM_TTS_MODEL_{short}", "").strip() or default_model
    speaker = os.environ.get(f"SARVAM_SPEAKER_{short}", "").strip()
    if not speaker:  # the default speaker belongs to the default model: with another model, its own default is used instead
        speaker = default_speaker if model == default_model else ""
    out: dict = {"model": model}
    if speaker:
        out["speaker"] = speaker
    for key, name, low, high in (("pace", "SARVAM_PACE", 0.5, 2.0), ("temperature", "SARVAM_TEMPERATURE", 0.01, 1.0), ("pitch", "SARVAM_PITCH", -0.5, 0.5), ("loudness", "SARVAM_LOUDNESS", 0.1, 2.5)):
        v = _number(name, low, high)
        if v is not None:
            out[key] = v
    if os.environ.get("SARVAM_PREPROCESS", "").strip().lower() in ("1", "true", "yes", "on"):
        out["enable_preprocessing"] = True
    speaker_choice = chosen(choice, "sarvam")
    if speaker_choice:  # one voice for every language of this shop: the v3 voices speak them all
        out["model"], out["speaker"] = "bulbul:v3", speaker_choice
    pace = (choice or {}).get("pace")
    if isinstance(pace, (int, float)) and not isinstance(pace, bool) and 0.5 <= pace <= 2.0:
        out["pace"] = float(pace)
    return out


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


def _gemini(lang: str, choice: dict | None = None):
    return google.beta.GeminiTTS(
        model=GEMINI_TTS_MODEL,
        voice_name=chosen(choice, "gemini") or GEMINI_VOICE,
        api_key=os.environ.get("LLM_API_KEY", "").strip(),
        instructions=_STYLE[lang],
    )


def _sarvam(lang: str, choice: dict | None = None):
    return sarvam.TTS(
        target_language_code=SARVAM_LANGUAGE[lang],
        speech_sample_rate=SAMPLE_RATE,
        api_key=sarvam_key(),
        **sarvam_settings(lang, choice),
    )


def tts_for(lang: str, mode: str = "brain", voice: str = "auto", choice: dict | None = None):
    """The voices for one language, first choice first. `choice` is what the shop picked in the admin (Role.voice): a speaker per provider and a pace."""
    voices = []
    for name in tts_chain(lang, mode, voice):
        voices.append(deepgram.TTS(model=chosen(choice, "deepgram") or TTS_MODEL) if name == "deepgram" else _sarvam(lang, choice) if name == "sarvam" else _gemini(lang, choice))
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
