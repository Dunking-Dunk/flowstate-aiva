"""Plain-Python checks for the parts of the agent that do not need LiveKit: run with `python test_voice.py`."""
import os

os.environ.setdefault("DEEPGRAM_API_KEY", "test-deepgram")  # the agent always runs with it; tests assume English is spoken

from voice import BRAIN_LANGUAGE, KEYTERM_TOKEN_BUDGET, STT_LANGUAGE, SPEAKS, _cost, chosen, fit_keyterms, sarvam_settings, sarvam_vad_options, side_talk, speaks, stalled_turn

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


def test_sarvam_voice_settings_default_per_language_override_and_ignore_nonsense():
    import importlib
    import voice
    names = [k for k in os.environ if k.startswith("SARVAM_") and k not in ("SARVAM_KEY", "SARVAM_API_KEY")]
    saved = {k: os.environ.pop(k) for k in names}
    try:
        importlib.reload(voice)
        # nothing set in .env: the voices chosen by ear. English and Hindi on bulbul:v4-flash, Tamil (no woman's v4 voice) on v3
        assert voice.sarvam_settings("en") == {"model": "bulbul:v4-flash", "speaker": "simran_en_customer"}
        assert voice.sarvam_settings("hi") == voice.sarvam_settings("hinglish") == {"model": "bulbul:v4-flash", "speaker": "ritu_hi_customer_warm"}
        assert voice.sarvam_settings("ta") == voice.sarvam_settings("thanglish") == {"model": "bulbul:v3", "speaker": "ritu"}
        # what docker compose passes for variables left empty means "not set"
        os.environ.update({"SARVAM_TTS_MODEL": "", "SARVAM_SPEAKER": "", "SARVAM_PACE": "", "SARVAM_TTS_MODEL_HI": ""})
        importlib.reload(voice)
        assert voice.sarvam_settings("hi") == {"model": "bulbul:v4-flash", "speaker": "ritu_hi_customer_warm"}
        for k in ("SARVAM_TTS_MODEL", "SARVAM_SPEAKER", "SARVAM_PACE", "SARVAM_TTS_MODEL_HI"):
            del os.environ[k]
        # delivery settings: used when valid, ignored when out of range or not a number
        os.environ.update({"SARVAM_PACE": "1.1", "SARVAM_TEMPERATURE": "0.45", "SARVAM_PITCH": "9", "SARVAM_LOUDNESS": "abc", "SARVAM_PREPROCESS": "true"})
        s = voice.sarvam_settings("hi")
        assert s["pace"] == 1.1 and s["temperature"] == 0.45 and s["enable_preprocessing"] is True
        assert "pitch" not in s and "loudness" not in s
        # one language can be overridden; another model without a named speaker uses that model's own default, never a speaker of another model
        os.environ.update({"SARVAM_TTS_MODEL_HI": "bulbul:v3", "SARVAM_SPEAKER_HI": "priya"})
        assert voice.sarvam_settings("hinglish")["model"] == "bulbul:v3" and voice.sarvam_settings("hinglish")["speaker"] == "priya"
        del os.environ["SARVAM_SPEAKER_HI"]
        assert "speaker" not in voice.sarvam_settings("hi")
        # asking for one model for everything in .env wins over the built-in choice
        for k in ("SARVAM_TTS_MODEL_HI", "SARVAM_SPEAKER_HI"):
            os.environ.pop(k, None)
        os.environ.update({"SARVAM_TTS_MODEL": "bulbul:v3", "SARVAM_SPEAKER": "kavya"})
        importlib.reload(voice)
        assert voice.sarvam_settings("en")["model"] == "bulbul:v3" and voice.sarvam_settings("en")["speaker"] == "kavya"
    finally:
        for k in [k for k in os.environ if k.startswith("SARVAM_") and k not in ("SARVAM_KEY", "SARVAM_API_KEY")]:
            del os.environ[k]
        os.environ.update(saved)
        importlib.reload(voice)


def test_a_turn_is_closed_on_the_text_only_when_the_vad_stays_on_and_the_words_stopped():
    assert stalled_turn("speaking", "ஏர்போர்ட் போக ரெண்டு டிக்கெட்", last_text_at=10.0, now=12.0, stall_s=1.8)
    assert not stalled_turn("speaking", "ஏர்போர்ட்", last_text_at=10.0, now=11.0, stall_s=1.8)  # words were still arriving a moment ago
    assert not stalled_turn("listening", "two tickets", last_text_at=10.0, now=20.0, stall_s=1.8)  # the VAD already closed it: nothing to do
    assert not stalled_turn("speaking", "  ", last_text_at=10.0, now=20.0, stall_s=1.8)  # noise only: no words to answer
    assert not stalled_turn("speaking", "two tickets", last_text_at=0.0, now=20.0, stall_s=1.8)  # no text yet


def test_side_talk_is_only_left_unanswered_when_it_was_not_understood_and_looks_like_other_people():
    long_text, scrap = 12, 1
    assert side_talk(long_text, understood=False, seconds_since_last=None)  # a neighbour's conversation, not for the store
    assert side_talk(scrap, understood=False, seconds_since_last=2.0)  # "Okay." right after a turn: noise the recogniser guessed at
    assert side_talk(long_text, understood=True, seconds_since_last=None) is None  # understood: always answered
    assert side_talk(3, understood=False, seconds_since_last=30.0) is None  # a short unclear turn, a while later: "say it again" is right
    assert side_talk(scrap, understood=False, seconds_since_last=30.0) is None  # a lone scrap with nothing before it: still asked to repeat
    assert side_talk(long_text, understood=False, seconds_since_last=None, noisy=False) is None  # switched off


def test_sarvam_speech_detector_settings_come_from_the_environment_and_nonsense_is_ignored():
    assert sarvam_vad_options({}) == {}
    got = sarvam_vad_options({"AIVA_SARVAM_VOLUME": "0.3", "AIVA_SARVAM_MIN_FRAMES": "6", "AIVA_SARVAM_HIGH_SENSITIVITY": "true", "AIVA_SARVAM_POSITIVE": "abc"})
    assert got == {"start_speech_volume_threshold": 0.3, "min_speech_frames": 6, "high_vad_sensitivity": True}  # the unreadable one is left at Sarvam's default


def test_languages():
    assert STT_LANGUAGE["en"] == "en-IN" and STT_LANGUAGE["hi"] == "hi" and STT_LANGUAGE["ta"] == "ta"
    assert BRAIN_LANGUAGE["thanglish"] == "ta"  # Tamil script comes back, so the Tamil pack reads it
    assert SPEAKS == {"en"}  # Deepgram has no Hindi or Tamil voice


def _without_sarvam():
    import os

    for k in ("SARVAM_API_KEY", "SARVAM_KEY"):
        os.environ.pop(k, None)


def test_who_has_a_voice():
    _without_sarvam()
    assert speaks("en") and speaks("en", "gemini")
    assert not speaks("hi") and not speaks("ta") and not speaks("hinglish")  # brain alone: the browser voice reads them
    assert speaks("hi", "gemini") and speaks("hinglish", "gemini") and speaks("ta", "gemini")  # Gemini's voice covers them


def test_sarvam_voices_hindi_and_tamil_with_its_key_under_either_name():
    import os

    from voice import tts_for
    from livekit.plugins import sarvam

    _without_sarvam()
    try:
        for name in ("SARVAM_KEY", "SARVAM_API_KEY"):
            os.environ[name] = "test-key"
            for lang in ("hi", "hinglish", "ta", "thanglish"):
                assert speaks(lang), f"{lang} should be spoken with {name}"  # no Gemini needed
                assert isinstance(tts_for(lang), sarvam.TTS)
            assert speaks("en")
            _without_sarvam()
        assert not speaks("hi") and tts_for("hi") is None
    finally:
        _without_sarvam()


def test_sarvam_first_gemini_as_the_backup_when_both_are_there():
    import os

    from voice import tts_for
    from livekit.agents import tts as lk_tts

    os.environ["SARVAM_KEY"], os.environ["LLM_API_KEY"] = "test-key", "test-key"
    try:
        assert isinstance(tts_for("hi", "gemini"), lk_tts.FallbackAdapter)  # Sarvam first, Gemini behind it
        assert not isinstance(tts_for("hi", "brain"), lk_tts.FallbackAdapter)  # no Gemini in brain mode: Sarvam alone
    finally:
        _without_sarvam()
        os.environ.pop("LLM_API_KEY", None)


def test_detect_language_from_the_recogniser_then_from_the_script():
    from voice import detect_language

    assert detect_language("hi-IN", "", "en") == "hi"
    assert detect_language("ta-IN", "x", "en") == "ta"
    assert detect_language("en-IN", "two tickets", "hi") == "en"
    assert detect_language("hi", "x", "en") == "hi"
    # no usable code: the script of the words decides
    assert detect_language(None, "मुझे दो टिकट चाहिए", "en") == "hi"
    assert detect_language(None, "எனக்கு இரண்டு டிக்கெட்", "en") == "ta"
    assert detect_language(None, "two tickets to Central", "hi") == "en"
    # another language, or nothing to go on: keep what we have
    assert detect_language("bn-IN", "আমার দুটি টিকিট", "en") is None
    assert detect_language(None, "", "hi") is None
    assert detect_language(None, "123 456", "hi") is None


def test_auto_hearing_needs_sarvam_and_uses_it():
    import os

    from livekit.plugins import sarvam
    from voice import stt_for

    os.environ["SARVAM_KEY"] = "test-key"
    try:
        assert isinstance(stt_for("auto", []), sarvam.STT)
    finally:
        _without_sarvam()


def _keys(dg: bool, sv: bool):
    for k in ("DEEPGRAM_API_KEY", "SARVAM_KEY", "SARVAM_API_KEY"):
        os.environ.pop(k, None)
    if dg:
        os.environ["DEEPGRAM_API_KEY"] = "test-deepgram"
    if sv:
        os.environ["SARVAM_KEY"] = "test-sarvam"


def test_who_hears_follows_the_setting_and_the_keys():
    """Mirrors the table in apps/web/tests/core/modes.test.ts (speechProviders): keep the two equal."""
    from voice import stt_provider

    try:
        _keys(True, True)
        assert [stt_provider(l) for l in ("en", "hi", "ta", "auto")] == ["deepgram", "sarvam", "sarvam", "sarvam"]  # auto
        assert [stt_provider(l, "sarvam") for l in ("en", "hi")] == ["sarvam", "sarvam"]
        assert [stt_provider(l, "deepgram") for l in ("en", "hi", "auto")] == ["deepgram", "deepgram", "sarvam"]  # auto language needs Sarvam
        _keys(True, False)
        assert [stt_provider(l, "sarvam") for l in ("en", "hi")] == ["deepgram", "deepgram"]  # no Sarvam key: Deepgram
        assert stt_provider("auto") is None
        _keys(False, True)
        assert [stt_provider(l) for l in ("en", "hi")] == ["sarvam", "sarvam"]
        _keys(False, False)
        assert stt_provider("en") is None
    finally:
        _keys(True, False)


def test_who_speaks_follows_the_setting_and_the_keys():
    from voice import tts_chain

    try:
        _keys(True, True)
        assert tts_chain("en") == ["deepgram", "sarvam"]  # Deepgram first; Sarvam (Indian English) behind it
        assert tts_chain("hi") == ["sarvam"] and tts_chain("ta", "gemini") == ["sarvam", "gemini"]
        assert tts_chain("en", voice="sarvam") == ["sarvam", "deepgram"]  # one voice identity for every language
        assert tts_chain("hi", voice="sarvam") == ["sarvam"]
        assert tts_chain("en", voice="deepgram") == ["deepgram"]
        assert tts_chain("hi", "brain", "deepgram") == []  # Deepgram has no Hindi voice: the kiosk's voice reads it
        assert tts_chain("hi", "gemini", "deepgram") == ["gemini"]
        _keys(True, False)
        assert tts_chain("en", voice="sarvam") == ["deepgram"] and tts_chain("hi") == []
        _keys(False, True)
        assert tts_chain("en") == ["sarvam"] and tts_chain("hinglish") == ["sarvam"]
    finally:
        _keys(True, False)


def test_latin_hinglish_is_turned_into_native_script_only_for_the_voice_and_never_blocks():
    import asyncio

    from voice import to_native_script

    try:
        _keys(True, False)  # no Sarvam key: the text is returned untouched
        assert asyncio.run(to_native_script(None, "Ho gaya!", "hinglish")) == "Ho gaya!"
        _keys(True, True)
        assert asyncio.run(to_native_script(None, "Ho gaya!", "hi")) == "Ho gaya!"  # not a Latin-script language
        assert asyncio.run(to_native_script(None, "x" * 1001, "hinglish")) == "x" * 1001  # over the service's limit
        assert asyncio.run(to_native_script(None, "  ", "thanglish")) == "  "
    finally:
        _keys(True, False)



def test_a_shops_own_voice_replaces_the_standard_one_and_bad_values_are_ignored():
    import role as role_mod

    plain = sarvam_settings("hi")
    assert plain["model"] == "bulbul:v4-flash" and "pace" not in plain
    own = sarvam_settings("hi", {"sarvam": "priya", "pace": 0.85})
    assert own["model"] == "bulbul:v3" and own["speaker"] == "priya" and own["pace"] == 0.85  # the v3 voices speak every language
    assert sarvam_settings("ta", {"sarvam": "priya"})["speaker"] == "priya"
    bad = sarvam_settings("hi", {"sarvam": "x; drop table", "pace": 9, "deepgram": 3})
    assert bad["model"] == "bulbul:v4-flash" and "pace" not in bad  # not an id, out of range
    assert chosen({"gemini": "Charon"}, "gemini") == "Charon" and chosen({"gemini": ""}, "gemini") == "" and chosen(None, "gemini") == ""
    assert role_mod.from_json({"pack": "tv-retail", "voice": {"sarvam": "priya"}}).voice == {"sarvam": "priya"}
    assert role_mod.from_json({"pack": "tv-retail", "voice": "nope"}).voice == {}


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
