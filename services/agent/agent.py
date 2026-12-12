"""AIVA live voice agent (Tier 1, Part 4).

Only the voice pipeline: Deepgram hears the customer, the brain (our Next.js app, POST /api/turn) decides what to say,
and the reply is spoken (English) or sent as text for the kiosk's browser voice (Hindi, Hinglish, Tamil). No store data, no
flow logic and no prices live here: they all come back from the brain. See README.md.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time

import aiohttp
import numpy as np
from livekit import rtc
from livekit.agents import Agent, AgentServer, AgentSession, FlushSentinel, JobContext, JobProcess, cli, llm
from livekit.agents.voice import io as voice_io
from livekit.agents.voice import room_io
from livekit.plugins import silero

try:  # Krisp noise removal (LiveKit Cloud). Not in requirements.txt: only used where it is installed AND switched on. A plugin must be imported here, on the main thread.
    from livekit.plugins import noise_cancellation
except ImportError:
    noise_cancellation = None

import avatar as avatar_worker
import chat
import llm as model_layer  # not "llm": LiveKit's own llm module is imported under that name above
import metro as metro_data
import phrasing
import role as role_mod
import sales
import shopper
import speaker as speaker_mod
import visit as visit_mod
import voiceprint
import webexplain
from brain import Brain, fetch_keyterms, heartbeat_loop, log_chat, read_by_rules, understood
from voice import BRAIN_LANGUAGE, SIDE_TALK_ON, detect_language, sarvam_key, side_talk, speaks, stalled_turn, stt_for, to_native_script, tts_for

VERSION = "0.1.0"
AGENT_NAME = os.environ.get("LIVEKIT_AGENT_NAME", "").strip() or "aiva"  # the name the token asks LiveKit to dispatch (apps/web/src/app/api/livekit-token); must match the app
SLOW_MODEL_S = 6.0  # a first model attempt that took longer than this and gave nothing is not followed by a second one (2.5 s through OpenRouter: see llm.py)

# Text-stream topics between the kiosk and the agent.
TOPIC_TURN = "aiva.turn"  # agent -> kiosk: { result: TurnResult, spoken: bool }
TOPIC_INPUT = "aiva.input"  # kiosk -> agent: { source: "typed"|"tap", text?, tap?, system?, lang? }
TOPIC_CAPTION = "aiva.caption"  # agent -> kiosk: { text, final } while the customer is still talking
TOPIC_LANGUAGE = "aiva.language"  # agent -> kiosk: { lang } auto mode: the language it detected
TOPIC_STATUS = "aiva.status"  # agent -> kiosk: { state: "listening"|"thinking"|"speaking" }
TOPIC_PRESENCE = "aiva.presence"  # kiosk -> agent: { camera: "on"|"off", people: [{ id, near, facing, talking, side }] } about 5 times a second (docs/EXTENSION-PLAN.md section 6)
TOPIC_USER = "aiva.user"  # agent -> kiosk: { speaking } the customer's voice started or stopped (Sarvam sends no words until the sentence ends)
LIPS_SPAN = os.environ.get("AIVA_LIPS_SPAN", "on").strip().lower() not in ("0", "off", "false", "no")  # AIVA_LIPS_SPAN=off reads the whole stretch of sound again
LIPS_SPAN_EXTRA_S = 1.5  # sound that runs this much longer than the lips did is read only where the lips moved
PARTS_MIN_S, PART_S, PARTS_MAX = 2.0, 1.5, 4  # a sentence of at least this much speech is also read in up to 4 stretches of 1.5 s when the whole did not match
TOPIC_HEARD = "aiva.heard"  # agent -> kiosk: { from, role, action, why, voice } once for every spoken sentence, including the ones not acted on

log = logging.getLogger("aiva.agent")

SAME_SENTENCE_S = 3.0  # sound that resumes within this is the same sentence still going
NOT_FOR_HER = "\0not for her"  # the model's answer to words said to somebody else: nothing is spoken (never a real reply: it starts with a NUL)
SILENCE_ON = os.environ.get("AIVA_NOT_FOR_ME", "").strip().lower() not in ("0", "off", "false", "no")
MIN_SIDE_TALK_WORDS = 4  # "two", "Egmore", "yes please": too little to tell who it was for, and too likely to be the answer to her question


# Said while the web is being asked, which takes a few seconds: without it the customer thinks she did not hear.
LOOKING_LINE = {
    "en": "Let me check that for you.",
    "hi": "एक पल, मैं देखकर बताती हूँ।",
    "hinglish": "Ek second, main check karke batati hoon.",
    "ta": "ஒரு நிமிடம், பார்த்துச் சொல்கிறேன்.",
    "thanglish": "Oru nimisham, paathu solren.",
}


def may_be_side_talk(text: str, view: dict) -> bool:
    """May the model leave this spoken sentence unanswered? Never when the store is waiting for an answer: a customer ignored is worse than a neighbour answered."""
    if not SILENCE_ON or len(text.split()) < MIN_SIDE_TALK_WORDS:
        return False
    if view.get("state") in ("SEATS", "CONFIRM", "UPSELL", "PAY") or any(o.get("id") in ("yes", "no") for o in view.get("options") or []):
        return False
    return not shopper.is_yes_or_no(text)


LIPS_QUIET_S = 1.0  # the customer's mouth has been still this long
LIPS_MIN_OPEN_S = 1.5  # and the turn has been open at least this long


def lips_say_done(turn: dict, presence: "speaker_mod.Presence", now: float) -> bool:
    """A voice that never stops (a relative talking behind the customer, a TV) keeps the library's turn open for ever, so the customer is never answered. The camera
    knows better: they spoke (their lips moved during this turn) and their mouth has been still for a second. Only with a camera, and only when they did move."""
    if turn["user"] != "speaking" or now - turn["since"] < LIPS_MIN_OPEN_S:
        return False
    moved = presence.lips_last_moved()
    if moved is None:
        return False
    began = max(turn["since"], turn["committed_at"])
    return moved > began and now - moved >= LIPS_QUIET_S


HUSH_S = 1.5  # silence given to the recogniser so it finishes the customer's sentence


HUSH_LOOK_S = 1.0  # the sound of this last stretch decides whether it is somebody else still talking


def not_the_customers_sound(tail: "voiceprint.AudioTail", orderer_level: float | None, now: float) -> bool:
    """Is what the microphone hears now clearly not the customer at the screen? Their lips read as still, but cameras miss lips: sound about as loud as they usually
    are may well be them still talking, and must never be silenced. Unknown until their loudness has been learned."""
    if orderer_level is None:
        return False
    audio, seconds = tail.take(now - HUSH_LOOK_S, now)
    return seconds < 0.3 or float(np.sqrt(np.mean(np.square(audio)))) < speaker_mod.LOUD_RATIO * orderer_level


class LipsGate(voice_io.AudioInput):
    """The microphone as the recogniser hears it: untouched, except for a moment after the customer's mouth stopped while another voice kept going. Sarvam's recogniser
    ends a sentence only when it hears silence (it has no flush, so commit_user_turn alone does nothing), and a relative talking behind the customer never gives it
    any: the customer's words were held back and then judged as one long blur with the other voice, and ignored. The voice match reads its own copy of the microphone."""

    def __init__(self, source: voice_io.AudioInput, presence: "speaker_mod.Presence") -> None:
        super().__init__(label="lips gate", source=source)
        self.presence, self.since, self.until = presence, 0.0, 0.0

    def hush(self, now: float) -> None:
        self.since, self.until = now, now + HUSH_S

    def lift(self) -> None:  # the sentence has come through: the microphone is heard again at once
        self.until = 0.0

    def hushed(self, now: float) -> bool:
        if now >= self.until:
            return False
        moved = self.presence.lips_last_moved()
        return moved is None or moved <= self.since  # they have started to speak again: not a word of it may be lost

    async def __anext__(self) -> rtc.AudioFrame:
        frame = await self.source.__anext__()
        if not self.hushed(time.monotonic()):
            return frame
        return rtc.AudioFrame(bytes(frame.samples_per_channel * frame.num_channels * 2), frame.sample_rate, frame.num_channels, frame.samples_per_channel)


def gate_interruptions(session, who: speaker_mod.Speaker, agent: "BrainAgent") -> None:  # noqa: ANN001
    """Two places where the library cuts her off, both made to ask the camera and the voice first:
      1. sound while she speaks (the voice detector, or the first words the recogniser hears): only when somebody facing the screen has their lips moving
         (speaker.Presence.may_interrupt), so a voice from behind, a phone call or a relative does not stop her mid-sentence;
      2. the end of a turn: the library interrupts what she is saying BEFORE anyone has looked at whose sentence it was. Here the sentence is judged first (speaker.py), and
         one that is not the customer's is dropped without touching her speech.
    With no camera message the library's own behaviour stands. If a LiveKit update renames these hooks, the old behaviour stays and the log says so."""
    activity = getattr(session, "_activity", None)
    original = getattr(activity, "_interrupt_by_audio_activity", None)
    completing = getattr(activity, "_user_turn_completed_impl", None)
    if activity is None or original is None or completing is None:
        log.warning("interruptions are not gated by the camera: this LiveKit version has no hook for it")
        return

    def gated() -> None:
        if who.presence.may_interrupt():
            original()

    async def judged_first(old_task, info, turn_hooks=None):  # noqa: ANN001
        try:
            if getattr(info, "new_transcript", "") and not getattr(info, "skip_reply", False):
                verdict = await agent.hear_who()
                agent.prejudged = verdict
                if verdict is not None and verdict.action == "ignored":
                    log.info("turn left unanswered (%s): %s", verdict.why, info.new_transcript[:80])
                    agent.visit.overheard(info.new_transcript)
                    agent.caption_waiting = ""
                    agent.prejudged = None
                    await agent.publish(TOPIC_CAPTION, {"text": "", "final": False})
                    if old_task is not None:
                        await asyncio.wait({old_task})
                    return  # she keeps talking: this was not said to her
        except Exception as e:  # noqa: BLE001 - never let a judging error stop the conversation: the turn goes on as the library would have it
            log.warning("could not judge the turn before it ended: %s", type(e).__name__)
            agent.prejudged = None
        return await completing(old_task, info, turn_hooks)

    started = getattr(activity, "on_start_of_speech", None)

    def gated_start(ev, speech_start_time):  # noqa: ANN001
        """The first sound of anybody pauses the reply that is about to be spoken, and every further sound keeps it paused: with a relative talking behind
        the customer, she was never heard. Sound with nobody's lips moving in front of the screen starts the turn as usual but does not hold her back."""
        if started is None or who.presence.may_interrupt():
            return started(ev, speech_start_time) if started is not None else None
        activity._pause_enabled = lambda: False
        try:
            return started(ev, speech_start_time)
        finally:
            del activity._pause_enabled

    activity._interrupt_by_audio_activity = gated
    activity._user_turn_completed_impl = judged_first
    if started is not None:
        activity.on_start_of_speech = gated_start
    log.info("interruptions are gated by the camera and the voice")


def room_start_options(env=None) -> dict:
    """Extra options for starting the session. AIVA_NOISE_CANCEL=bvc removes other voices and noise before anything hears the microphone; =nc removes noise only."""
    env = os.environ if env is None else env
    kind = str(env.get("AIVA_NOISE_CANCEL", "")).strip().lower()
    if kind not in ("bvc", "nc"):
        return {}
    if noise_cancellation is None:
        log.warning("AIVA_NOISE_CANCEL is set but livekit-plugins-noise-cancellation is not installed: no noise removal")
        return {}
    chosen = noise_cancellation.BVC() if kind == "bvc" else noise_cancellation.NC()
    log.info("noise removal: %s", kind)
    return {"room_options": room_io.RoomOptions(audio_input=room_io.AudioInputOptions(noise_cancellation=chosen))}


def vad_options(env=None) -> dict:
    """Silero's settings from the environment (unset = Silero's own defaults): a higher activation threshold hears far-away voices less, a longer silence waits longer before closing a turn.
    scripts/crowd_bench.py measures what each does in a noisy room before it is kept."""
    env = os.environ if env is None else env
    out: dict = {}
    for name, var in (("activation_threshold", "AIVA_VAD_ACTIVATION"), ("min_silence_duration", "AIVA_VAD_SILENCE"), ("min_speech_duration", "AIVA_VAD_MIN_SPEECH"), ("deactivation_threshold", "AIVA_VAD_DEACTIVATION")):
        try:
            out[name] = float(str(env.get(var, "")).strip())
        except ValueError:
            continue
    return out


def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load(**vad_options())  # loaded once per process, before any customer arrives
    proc.userdata["ears"] = voiceprint.Ears.load()  # the speaker model, or None: then who is talking is judged on the camera alone


server = AgentServer(setup_fnc=prewarm)


@server.on("worker_registered")
def _registered(*_: object) -> None:
    """Registered with LiveKit: from now on tell the app, so the kiosk knows live voice is available."""

    async def run() -> None:
        http = aiohttp.ClientSession()
        try:
            await heartbeat_loop(http, VERSION)
        finally:
            await http.close()

    asyncio.get_event_loop().create_task(run())


class NoLLM(llm.LLM):
    """LiveKit only starts a reply when the session HAS a language model object (verified in 1.9: without one the
    pipeline never calls llm_node). Ours never runs: BrainAgent.llm_node answers from the brain instead."""

    def chat(self, **_: object):  # noqa: ANN201
        raise RuntimeError("the brain answers, not a language model")


def last_user_message(chat_ctx) -> tuple[str, float | None]:
    """What the customer last said, and how sure Deepgram was (0 to 1), so the brain can ask "did you mean...?" when unsure."""
    for item in reversed(chat_ctx.items):
        if getattr(item, "type", "") == "message" and getattr(item, "role", "") == "user":
            conf = getattr(item, "transcript_confidence", None)
            return (item.text_content or "").strip(), (conf if isinstance(conf, (int, float)) and 0 < conf <= 1 else None)
    return "", None


class BrainAgent(Agent):
    """An agent whose 'language model' is our brain: it never invents a reply, it relays the brain's."""

    def __init__(self, room: rtc.Room, brain: Brain, lang: str, mode: str, http: aiohttp.ClientSession) -> None:
        super().__init__(instructions="The replies come from the store's brain, not from here.")
        self.room = room
        self.brain = brain
        self.lang = lang
        self.mode = mode  # "brain": the brain alone; "gemini": Gemini also answers what the rules do not understand (guarded)
        self.http = http
        self.last_result: dict | None = None
        self.memory = phrasing.Memory()  # what the agent said recently, so it can vary its wording
        self.flow_question = ""  # the last real question of the ticket flow, not a "sorry, say it again" repair prompt
        self.store_question = ""  # the last thing the store itself asked (its offer, "shall I go ahead?")
        self.role: role_mod.Role | None = None  # the pack's assistant: its manner (admin-editable), tools and sources
        self.visit = visit_mod.Visit()  # what has been said and done since this customer arrived, and by whom (visit.py)
        self.speaking_now = "customer"  # whose sentence is being answered
        self.note_tasks: set[asyncio.Task] = set()
        self.here = "central"  # the station this kiosk stands in (admin setting): the guide gives routes and fares from here
        self.voice_pref = "sarvam"  # the admin's choice of who speaks: sarvam | auto | deepgram
        self.last_turn_at: float | None = None  # when the last turn was answered (monotonic), to tell a scrap of noise right after it from a new request
        self.voice_failed = False  # the agent's voice broke (a quota, an outage): the kiosk's own voice reads from then on
        self.who: speaker_mod.Speaker | None = None  # who is talking, from the camera (aiva.presence) and the voice; None until the entrypoint sets it up
        self.tail: voiceprint.AudioTail | None = None  # the last seconds of the customer's microphone, to cut one sentence's audio out of
        self.ears: voiceprint.Ears | None = None  # the speaker model, when it is installed
        self.prejudged: speaker_mod.Verdict | None = None  # whose sentence it was, decided as the turn ended, before the library could cut her speech off for it
        self.caption_waiting = ""  # the final words of the sentence being judged: shown on the kiosk once it is known to be the customer's
        self.began = 0.0  # when the sentence being answered started (monotonic; 0 = not known)
        self.ended = 0.0  # when the customer last stopped making sound (monotonic; 0 = not known)

    def heard_state(self, new: str, old: str, now: float) -> None:
        """The voice detector's view of the customer, kept to know when one sentence started and ended."""
        if new == "speaking":
            # A short pause is the same sentence. After a longer one, whatever came before (a cough, a noise with no words) is not part of it.
            if not self.began or now - self.ended > SAME_SENTENCE_S:
                self.began = now
        elif old == "speaking":
            self.ended = now

    async def hear_who(self) -> speaker_mod.Verdict | None:
        """Whose sentence was it, and what to do with it: the camera and the voice together (speaker.py). Tells the kiosk either way."""
        if self.who is None:
            return None
        now = time.monotonic()
        began, self.began = (self.began or now - 6.0), 0.0
        end = self.ended if self.ended > began else now  # where the sound stopped, not where the answer starts
        embedding, seconds, level = None, 0.0, None
        if self.ears is not None and self.tail is not None and self.who.presence.watching():  # the voice is only compared when a camera is telling us who is there
            heard_from, heard_to = began, end
            span = self.who.presence.lips_span(began, end, self.who.orderer) if LIPS_SPAN else None
            if span and span[1] - span[0] >= speaker_mod.MIN_SPEECH_S and (end - began) > (span[1] - span[0]) + LIPS_SPAN_EXTRA_S:  # lips seen for a moment only say too little to cut by
                # Somebody else's voice kept going before or after (a sister behind them): the voice is read from where the lips were moving, not the whole stretch of sound.
                heard_from, heard_to = max(began, span[0] - 0.5), min(end, span[1] + 0.5)
                log.info("voice: read from where the lips moved (%.1f s of the %.1f s of sound)", heard_to - heard_from, end - began)
            audio, seconds = self.tail.take(heard_from, heard_to)
            if seconds < speaker_mod.MIN_SPEECH_S and (heard_from, heard_to) != (began, end):
                audio, seconds = self.tail.take(began, end)  # too little left to read a voice from: a voice that goes unread is taken on trust, so read it all
            if seconds > 0:
                level = float(np.sqrt(np.mean(np.square(audio)))) if len(audio) else None
            if seconds >= speaker_mod.MIN_SPEECH_S:
                try:
                    louder = audio * min(20.0, 0.08 / max(level or 0.0, 1e-4)) if level else audio  # a quiet microphone must not hide a voice from the model
                    embedding = await asyncio.get_running_loop().run_in_executor(None, self.ears.embed, np.clip(louder, -1.0, 1.0).astype(np.float32))
                except Exception as e:  # noqa: BLE001 - a voice that cannot be read must not stop the answer
                    log.warning("could not read the voice: %s", type(e).__name__)
            log.info("voice: %.1f s of speech, level %s, %s", seconds, "?" if level is None else f"{level:.3f}", "read" if embedding is not None else "not read (too little speech or no audio)")
        parts = None
        if embedding is not None and seconds >= PARTS_MIN_S and self.who.orderer is not None:
            whole = self.who.prints.score(self.who.orderer, embedding)
            if whole is not None and whole < speaker_mod.MATCH:  # not clearly the orderer: is the orderer in a stretch of it? (somebody talking at the same time blurs the whole)
                try:
                    parts = await asyncio.get_running_loop().run_in_executor(None, self.read_parts, audio)
                    log.info("voice parts: whole %.2f, stretches %s", whole, [round(self.who.prints.score(self.who.orderer, v) or 0.0, 2) for v in parts])
                except Exception as e:  # noqa: BLE001
                    log.warning("could not read parts of the voice: %s", type(e).__name__)
        state = (self.last_result or {}).get("view", {}).get("state")
        verdict = self.who.judge(began, end, embedding, seconds, money=state in ("CONFIRM", "PAY"), level=level, parts=parts)
        if verdict.action in ("repeat", "confirm") and self.last_result is None and not self.spoken():
            # Nothing on the screen yet and no voice of ours to say it: the sentence goes to the store as it is heard.
            verdict = speaker_mod.Verdict("acted", verdict.role, verdict.who, "nothing to ask with yet", verdict.voice)
        log.info("who: %s %s from %s (%s)%s", verdict.action, verdict.role, verdict.who, verdict.why, "" if verdict.voice is None else f" voice {verdict.voice:.2f}")
        await self.publish(TOPIC_HEARD, verdict.message())
        return verdict

    def read_parts(self, audio: np.ndarray) -> list[list[float]]:
        """Signatures of up to four 1.5 s stretches spread over the sentence's speech (never silence), each as loud as it is: a quiet stretch is not boosted past the sentence's own level."""
        size = int(PART_S * voiceprint.RATE)
        if len(audio) < size + 1:
            return []
        starts = np.linspace(0, len(audio) - size, num=min(PARTS_MAX, max(2, int((len(audio) - size) / (0.75 * voiceprint.RATE)) + 1))).astype(int)
        out = []
        for i in starts:
            piece = audio[i : i + size]
            level = float(np.sqrt(np.mean(np.square(piece))))
            if level < 0.01:
                continue
            piece = piece * min(20.0, 0.08 / max(level, 1e-4))
            out.append(self.ears.embed(np.clip(piece, -1.0, 1.0).astype(np.float32)))
        return out

    async def ask(self, line: str) -> str:
        """Say something of her own (ask to repeat, ask the orderer) without bothering the store: the screen keeps what it shows, only the words change."""
        if self.last_result is not None:
            shown = {**self.last_result, "reply": {**self.last_result["reply"], "text": line}, "events": []}
            await self.publish(TOPIC_TURN, {"result": shown, "spoken": self.spoken()})
        return line

    def spoken(self) -> bool:
        """Does the agent speak the replies itself? False when this language has no voice or the voice has failed."""
        return speaks(self.lang, self.mode, self.voice_pref) and not self.voice_failed

    async def publish(self, topic: str, payload: dict) -> None:
        try:
            await self.room.local_participant.send_text(json.dumps(payload, ensure_ascii=False), topic=topic)
        except Exception as e:  # a closing room must not crash the job
            log.warning("could not publish %s: %s", topic, e)

    async def respond(self, **fields) -> dict | None:
        """One turn through the brain; the whole result goes to the kiosk so cards, chips and cart update."""
        result = await self.brain.turn(**fields)
        if result is not None and SIDE_TALK_ON and fields.get("source") == "voice" and not fields.get("partial"):
            understood = not any(e.get("type") == "speech.not_understood" for e in result.get("events", []))
            since = None if self.last_turn_at is None else time.monotonic() - self.last_turn_at
            why = side_talk(len(str(fields.get("text", "")).split()), understood, since)
            if why:  # most likely people talking to each other: no "sorry" spoken, none shown
                log.info("turn left unanswered (%s): %s", why, str(fields.get("text", ""))[:80])
                return {**result, "ignored": why}
        if result is not None:
            self.last_turn_at = time.monotonic()
            if not fields.get("partial") and result.get("view", {}).get("banner") not in ("reprompt", "staff_requested"):
                self.store_question = shopper.store_asks(result["reply"]["text"])  # the store's words, before any rewording
            result = await self.say_in_own_words(result, fields)
            if not fields.get("partial"):
                self.remember(fields, result)
            self.last_result = result
            if result.get("view", {}).get("banner") not in ("reprompt", "staff_requested"):  # a "say it again" line is not the question to come back to
                self.flow_question = chat.last_sentence(result["reply"]["text"])
            await self.publish(TOPIC_TURN, {"result": result, "spoken": self.spoken()})
        elif not fields.get("partial"):
            # The brain did not answer (down, or an error): say so, so the kiosk stops "thinking" and shows its notice
            # instead of leaving the customer looking at a silent screen.
            await self.publish(TOPIC_STATUS, {"state": "error"})
        return result

    def remember(self, fields: dict, result: dict) -> None:
        """One answered turn goes into the visit's memory: a sentence, or what was tapped."""
        reply = result.get("reply", {}).get("text", "")
        tap = fields.get("tap") or {}
        if fields.get("text"):
            self.remember_turn(str(fields["text"]), reply)
        elif tap.get("value") and tap.get("value") not in ("restart", "staff", "start") and not str(tap["value"]).startswith(("phone", "email")):
            self.visit.heard(visit_mod.SCREEN, f"(tapped: {self.visit.tapped(str(tap['value']))})", reply)
        self.visit.screen(result.get("view", {}))

    def remember_turn(self, said: str, reply: str, asked: str | None = None) -> None:
        """What one person said and what was answered. Notes about them are taken on the side: the answer never waits for it."""
        personal = chat.has_personal_data(said)
        who, number = self.speaking_now, self.visit.number
        if asked is None:  # what she had asked before this sentence, so a short answer can be understood
            asked = chat.last_sentence((self.last_result or {}).get("reply", {}).get("text", ""))
        self.visit.heard(who, said, reply, personal=personal)
        if self.mode != "gemini" or self.http is None or personal or len(said.split()) < 2 or shopper.is_yes_or_no(said) and len(said.split()) < 4:
            return

        async def note() -> None:
            try:
                facts = await visit_mod.take_notes(self.http, said, asked)
            except Exception as e:  # noqa: BLE001 - notes are an extra: never in the way of the conversation
                log.warning("notes: %s", type(e).__name__)
                return
            if facts:
                self.visit.note(who, facts, number)
                log.info("notes: %d taken", len(facts))  # what was noted is not logged

        task = asyncio.get_running_loop().create_task(note())
        self.note_tasks.add(task)
        task.add_done_callback(self.note_tasks.discard)

    async def lead_screen(self, text: str, confidence: float | None, spoken: bool = False, on_wait=None) -> str | None:
        """The sales agent: the model decides what the screen shows by calling tools that the engine runs. Rules keep the moments that must stay exact
        (confirming, paying, a yes or no, a short answer to the add-on offer), and anything the model does not turn into a tool call goes the usual way."""
        role = self.role
        if self.mode != "gemini" or not role or not role.has("screen"):
            return None
        if role.kind == "sales":
            shop = sales.Shop(role, sales.SELLABLE)
            if not shop:
                return None
            several = bool((self.last_result or {}).get("view", {}).get("several"))  # the counter takes an order of several products
            tools: shopper.SalesTools | shopper.MetroTools = shopper.SalesTools(shop, role, several)
        else:
            metro = await metro_data.get(self.http)
            if metro is None:
                return None
            tools = shopper.MetroTools(metro, self.here, self.lang, role)
        view = (self.last_result or {}).get("view", {})
        state = view.get("state")
        if state in ("PAY", "BILL", "END"):
            return None
        if state == "SEATS" and not shopper.is_asking(text):
            return None  # a show time, seat numbers, a row, how many: the rules read them, and only they may hold a seat
        if state in ("SEATS", "UPSELL", "CONFIRM"):
            # A change of mind is followed, however it is phrased. Only films count as "another one": an extra named on its own is for the offer.
            films = [i["label"] for i in tools.shop.items.values() if i["attrs"].get("kind") == "film"] if role.kind == "sales" else []
            if shopper.leaves_the_step(text, films, [str(line.get("label") or "") for line in view.get("cart") or []]):
                return None
        # Several products: "a coke too" or "show me fridges" while a yes or no is awaited changes the order, with every tool. A plain yes or no stays with the rules.
        adding_more = state in ("CONFIRM", "UPSELL") and role.kind == "sales" and tools.several and shopper.changes_the_order(text, tools.shop)
        if state == "UPSELL" and len(text.split()) < 4 and not shopper.is_asking(text) and not adding_more and not shopper.wants_stations(text):
            return None  # "yes", "no thanks": the add-on offer is answered by the rules
        # The store is waiting for a yes or no (or the customer asked something about its offer): the rules read an answer,
        # and a question is answered without touching the screen, so nothing chosen is lost.
        open_question = any(o.get("id") in ("yes", "no") for o in view.get("options") or [])
        if open_question and state not in ("CONFIRM", "UPSELL"):
            # "Did you mean Egmore?": a yes or a no is for the rules; anything else is a new sentence, and the model takes it as usual
            if shopper.is_yes_or_no(text) and not shopper.is_asking(text):
                return None
            open_question = False
        asks_for_list = role.kind != "sales" and state in ("UPSELL", "CONFIRM") and shopper.wants_stations(text)  # a wish to see the stations again: the model's tool does it
        if asks_for_list:
            open_question = False
        waiting = (state in ("SEATS", "CONFIRM") or open_question) and not asks_for_list  # on the seat map a question is answered and the seats stay as they are
        # "Okay, I will take the Zest one" while an extra is on offer is about the product, not a yes to the extra.
        about_product = state == "UPSELL" and role.kind == "sales" and any(str(i["attrs"].get("brand") or "").lower() in text.lower() for i in tools.shop.items.values() if i["attrs"].get("brand"))
        # Only an answer to the store's question goes to the rules (a yes, a no, a few words). Anything longer is a sentence like any other: the model reads it
        # and uses whatever tool it needs, at every step.
        words = len(text.split())
        if waiting and not (adding_more or about_product or shopper.is_asking(text) or shopper.is_adding(text)) and ((shopper.is_yes_or_no(text) and words <= 6) or words <= 3):
            return None
        # Every tool stays open at every step: the model decides what the sentence needs (show the list, change the order, answer in words). A plain yes or no
        # never reaches it (the rules take those above), and the tools' own guards still refuse a wrong or invented change.
        answer_only = False
        if role.kind != "sales" and not shopper.is_asking(text) and " from " not in f" {text.lower()} ":
            # "2 tickets to Egmore": the rules read both every time, the model dropped one of them about half the time
            if {"destination", "passengers"} <= await read_by_rules(self.http, text, self.brain.lang, self.brain.pack):
                return None
        question = self.flow_question or (chat.last_sentence(self.last_result["reply"]["text"]) if self.last_result else "")
        if answer_only:
            question = self.store_question or question
        began = time.monotonic()
        silent_ok = spoken and may_be_side_talk(text, view)
        led = await shopper.run_tools(self.http, self.brain, role, tools, text, self.lang, self.last_result, question, [], answer_only, may_stay_silent=silent_ok,
                                      on_wait=on_wait, visit=self.visit.for_model(self.speaking_now))
        if led is None:
            log.info("timing: the model-led screen passed after %.2f s (no tool, so the rules answer)", time.monotonic() - began)
            return None
        if led.silent:
            return NOT_FOR_HER
        result = led.result
        reply = led.reply
        if not led.own_words and not led.fast:
            result = await self.say_in_own_words(result, {"text": text})  # the model's words were refused: the store's line, worded under the usual guard
            reply = result["reply"]["text"]
        else:
            self.memory.remember(reply)  # the model's own words, or the store's line spoken at once
        log.info("screen led by the model: %s (%s)", result.get("view", {}).get("state"), "its own words" if led.own_words else f"the store's line, {led.why}")
        shown = {**result, "reply": {**result["reply"], "text": reply}}
        if led.route:
            shown = {**shown, "view": {**shown.get("view", {}), "route": led.route}}  # the way, drawn as a card from the metro data
        self.last_result = shown
        if led.asks:
            self.store_question = led.asks
        if shown.get("view", {}).get("banner") not in ("reprompt", "staff_requested"):
            self.flow_question = chat.last_sentence(reply)
        self.remember_turn(text, reply, question)
        self.visit.screen(shown.get("view", {}))
        await self.publish(TOPIC_TURN, {"result": shown, "spoken": self.spoken()})
        await log_chat(self.http, self.brain.session_id, self.brain.lang, text, reply, confidence, self.brain.shop, self.brain.kiosk, self.brain.preview)
        return reply

    async def say_in_own_words(self, result: dict, fields: dict) -> dict:
        """Tier 1: the model words the brain's reply naturally; the guard throws the wording away unless it keeps every fact."""
        canonical = result["reply"]["text"]
        view = result.get("view", {})
        skip = (
            self.mode != "gemini"
            or not phrasing.phrasing_enabled()
            or fields.get("partial")
            or view.get("banner") == "staff_requested"  # calling a person is never reworded
            or view.get("state") == "PAY"  # nor is the payment step
            or fields.get("system") == "greet"  # the hello must be quick: someone has just stopped and is waiting
        )
        if not skip:
            wording, why = await phrasing.rephrase(self.http, canonical, str(fields.get("text") or ""), self.memory, self.lang, self.brain.pack, role=self.role)
            log.info("phrasing: %s", "own words" if wording else f"brain's line ({why})")
            if wording:
                result = {**result, "reply": {**result["reply"], "text": wording}}
        self.memory.remember(result["reply"]["text"])
        return result

    async def try_chat(self, text: str, confidence: float | None, spoken: bool = False, on_wait=None) -> str | None:
        """Hybrid only. Rules first: if the brain understands the sentence, return None and let it answer. Otherwise ask
        Gemini whether this is small talk. Its answer is used only if the guard passes, and always ends with the brain's own
        question, so the conversation (and the order) carries on. Anything else returns None: the brain answers as usual.
        `on_wait` is called if the web has to be asked, so something can be said meanwhile."""
        if self.mode == "gemini" and self.role and self.role.has("screen"):
            started = time.monotonic()
            if said := await self.lead_screen(text, confidence, spoken, on_wait):
                return said
            if time.monotonic() - started > (2.5 if model_layer.router() == "openrouter" else SLOW_MODEL_S):
                # The model is slow or timing out: a second call would keep the customer waiting (and the kiosk, which gives up on the
                # agent after a while, would ask the brain too and count one question as two misses). The rules answer now.
                log.info("open conversation: skipped (the model is slow)")
                return None
        if self.mode != "gemini" or self.last_result is None:
            return None  # the first sentence always goes to the brain, so the session and the screen exist
        if await understood(self.http, text, self.brain.lang, self.brain.pack):
            return None
        question = self.flow_question or chat.last_sentence(self.last_result["reply"]["text"])
        role = self.role
        # What this assistant can do comes from its pack (the admin sees and edits it); without the pack's answer, the built-in metro stores keep the guide.
        guide_on = role.has("guide") or role.has("nearest") if role else self.brain.pack in ("ticketing", "chennai-metro")
        metro = await metro_data.get(self.http) if guide_on else None
        shop = sales.Shop(role) if role and role.has("advise") else None
        routed = await chat.route(
            self.http, text, self.lang, self.brain.pack, question,
            metro.catalog_for_model() if metro and (not role or role.has("guide")) else None,
            metro.stations_for_model() if metro and (not role or role.has("nearest")) else None,
            role, shop or None, self.visit.for_model(self.speaking_now),
        )
        log.info("open conversation: %s%s", routed.kind, f" ({routed.why})" if routed.why else "")
        if routed.kind == "nearest" and metro:
            # The model chose the station; the sentences, route and fare are computed here, and the answer says plainly when the metro is not close.
            canonical = metro.nearest(routed.place, routed.station, routed.distance, self.here, self.lang)
            if canonical is None:
                return None
            wording, why = await phrasing.rephrase(
                self.http, canonical, "", self.memory, {"hinglish": "hi", "thanglish": "ta"}.get(self.lang, self.lang), self.brain.pack, guide=True
            )
            log.info("nearest station: %s (%s)", "own words" if wording else f"dataset sentences ({why})", routed.distance)
            routed = chat.Routed("chat", wording or canonical)
        if routed.kind == "advise" and shop:
            # The model picked the TVs and which details matter; the sentences, prices and sizes are the catalog's, worded in the store's manner under the guard.
            canonical = shop.advise(routed.item_ids, routed.focus, routed.need, self.lang)
            if canonical is None:
                return None
            wording, why = await phrasing.rephrase(
                self.http, canonical, "", self.memory, {"hinglish": "hi", "thanglish": "ta"}.get(self.lang, self.lang), self.brain.pack, role=role, advice=True
            )
            log.info("sales advice: %s", "own words" if wording else f"catalog sentences ({why})")
            routed = chat.Routed("chat", wording or canonical)
        if routed.kind == "explain" and role and role.web_enabled:
            if on_wait:
                on_wait()
            explained, why = await webexplain.explain(self.http, routed.topic, self.lang, role.sources)
            log.info("web explain: %s", "answered from a trusted site" if explained else f"nothing said ({why})")
            if not explained:
                return None
            routed = chat.Routed("chat", explained)
        if routed.kind == "guide" and metro:
            # Facts (route, stops, fare) come from the dataset; the model only chose the place and may say it more warmly under the guard.
            facts = [metro.describe(pid, self.here, self.lang) for pid in routed.place_ids[:1]]
            if not facts or facts[0] is None:
                return None
            canonical = facts[0]
            if len(routed.place_ids) > 1:
                more = metro.also(routed.place_ids[1], self.lang)
                canonical = f"{canonical} {more}" if more else canonical
            wording, why = await phrasing.rephrase(
                self.http, canonical, "", self.memory, {"hinglish": "hi", "thanglish": "ta"}.get(self.lang, self.lang), self.brain.pack, guide=True
            )
            log.info("guide: %s", "own words" if wording else f"dataset sentences ({why})")
            routed = chat.Routed("chat", wording or canonical)
        if routed.kind != "chat":
            return None
        said = f"{routed.reply} {question}".strip()
        self.remember_turn(text, said, question)
        # The kiosk shows the same screen with Gemini's words; events are emptied so nothing is replayed.
        shown = {**self.last_result, "reply": {**self.last_result["reply"], "text": said}, "events": []}
        await self.publish(TOPIC_TURN, {"result": shown, "spoken": self.spoken()})
        await log_chat(self.http, self.brain.session_id, self.brain.lang, text, said, confidence, self.brain.shop, self.brain.kiosk, self.brain.preview)
        return said

    async def llm_node(self, chat_ctx, tools, model_settings):  # noqa: ANN001  (signature fixed by LiveKit)
        text, confidence = last_user_message(chat_ctx)
        if not text:
            return
        verdict, self.prejudged = (self.prejudged if self.prejudged is not None else await self.hear_who()), None
        if not (verdict and verdict.action == "ignored"):
            await self.publish(TOPIC_CAPTION, {"text": self.caption_waiting or text, "final": True})
            self.caption_waiting = ""
        if verdict and verdict.action == "new_customer":
            # Somebody else has stepped up in place of the customer who left: the order, the memory of the visit and the voices of the last one are
            # dropped, and what they just said is answered as the first words of a new visit.
            log.info("a new customer has taken the counter: starting afresh")
            self.visit.reset()
            await self.respond(tap={"value": "restart"})
        self.speaking_now = visit_mod.who_label(verdict.who, verdict.role) if verdict else "customer"
        if verdict and verdict.action == "ignored":
            await self.publish(TOPIC_CAPTION, {"text": "", "final": False})  # anything shown live while it was heard is taken away
            self.caption_waiting = ""
            log.info("turn left unanswered (%s): %s", verdict.why, text[:80])
            self.visit.overheard(text)  # the model is told somebody else was talking nearby, not what to do about it
            return
        if verdict and verdict.action in ("repeat", "confirm"):
            lines = speaker_mod.REPEAT_LINE if verdict.action == "repeat" else speaker_mod.CONFIRM_LINE
            yield await self.ask(lines.get(self.lang, lines["en"]))
            return
        started = time.monotonic()
        waiting = asyncio.Event()
        answer = asyncio.ensure_future(self.try_chat(text, confidence, spoken=True, on_wait=waiting.set))
        asked_web = asyncio.ensure_future(waiting.wait())
        try:
            await asyncio.wait({answer, asked_web}, return_when=asyncio.FIRST_COMPLETED)
            if not answer.done():
                yield LOOKING_LINE.get(self.lang, LOOKING_LINE["en"])
                yield FlushSentinel()  # spoken now, not held until the answer's first sentence is there
            said = await answer
        finally:
            asked_web.cancel()
            answer.cancel()  # the customer spoke over her: the unfinished answer is dropped, as before
        if said == NOT_FOR_HER:
            log.info("turn left unanswered (not meant for her): %s", text[:80])
            if verdict:  # the kiosk was told "acted" before the model read the words: tell it what happened after all
                await self.publish(TOPIC_HEARD, {**verdict.message(), "action": "ignored", "why": "the words were not meant for her"})
            return
        if said:
            log.info("timing: the assistant took %.2f s to decide and word the answer (spoken)", time.monotonic() - started)
            yield said
            return
        fields = {"source": "voice", "text": text}
        if confidence is not None:
            fields["sttConfidence"] = round(confidence, 3)
        result = await self.respond(**fields)
        log.info("timing: the assistant took %.2f s to answer by the store's rules (spoken)", time.monotonic() - started)
        if result and result.get("ignored"):
            return
        if result and result["reply"]["text"]:
            yield result["reply"]["text"]


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    meta = json.loads(ctx.job.metadata or "{}")
    session_id = meta.get("sessionId") or ctx.room.name
    lang = meta.get("lang", "en")
    auto = lang == "auto"  # the kiosk asked the agent to detect the customer's language (Tier 1 with Sarvam)
    if auto:
        lang = "en"  # until the customer speaks: English, then the agent follows what it hears
    pack = meta.get("pack", "ticketing")
    shop = meta.get("shop", "")  # the shop this counter belongs to; empty for the single-shop install
    kiosk = meta.get("kiosk", "")
    mode = meta.get("mode", "brain")
    hearing = meta.get("hearing", "sarvam")  # the admin's speech settings, sent with the room token
    voice_pref = meta.get("voice", "sarvam")
    want_avatar = bool(meta.get("avatar"))  # the admin switched on the talking face video
    log.info("room %s: session=%s lang=%s pack=%s mode=%s", ctx.room.name, session_id, lang, pack, mode)

    await ctx.connect()
    http = aiohttp.ClientSession()
    ctx.add_shutdown_callback(http.close)

    # The agent is visible in the room as soon as it connects, about a second before it can answer. Anything the kiosk sends in between (a tap, a typed
    # question) is read now and held until the agent is ready, never dropped.
    ready = asyncio.Event()
    inbox: dict = {"fn": None}

    async def early_input(reader: rtc.TextStreamReader, participant_identity: str) -> None:
        raw = await reader.read_all()
        await ready.wait()
        await inbox["fn"](raw)

    ctx.room.register_text_stream_handler(TOPIC_INPUT, lambda r, who: asyncio.create_task(early_input(r, who)))

    # Who is in front of the kiosk (the camera's message) and a copy of the customer's microphone, for the voice match. Both are optional: without them everything works as before.
    presence = speaker_mod.Presence()
    who = speaker_mod.Speaker(presence)
    tail = voiceprint.AudioTail()
    listeners: set[asyncio.Task] = set()

    async def read_presence(reader: rtc.TextStreamReader) -> None:
        presence.update(await reader.read_all())

    def keep(coro) -> None:  # noqa: ANN001  (a task nobody holds on to can be dropped before it runs)
        task = asyncio.create_task(coro)
        listeners.add(task)
        task.add_done_callback(listeners.discard)

    ctx.room.register_text_stream_handler(TOPIC_PRESENCE, lambda r, _who: keep(read_presence(r)))

    async def copy_audio(track: rtc.Track) -> None:
        stream = rtc.AudioStream.from_track(track=track, sample_rate=voiceprint.RATE, num_channels=1)
        try:
            async for event in stream:
                tail.push(np.frombuffer(event.frame.data, dtype=np.int16).copy())
        finally:
            await stream.aclose()

    def listen(track: rtc.Track, participant: rtc.RemoteParticipant) -> None:
        # the kiosk's microphone only: the agent's own voice (and its avatar's) is a participant of kind "agent"
        if track.kind == rtc.TrackKind.KIND_AUDIO and participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD:
            keep(copy_audio(track))

    ctx.room.on("track_subscribed", lambda track, _pub, participant: listen(track, participant))
    for participant in ctx.room.remote_participants.values():  # a microphone that was already there before the agent joined
        for publication in participant.track_publications.values():
            if publication.track is not None:
                listen(publication.track, participant)
    asyncio.create_task(model_layer.warm(http))  # the handshake with the model is paid now, not on the customer's first sentence

    brain = Brain(http, session_id, BRAIN_LANGUAGE.get(lang, lang), pack, shop, kiosk, preview=meta.get("preview") is True)
    # the store's own names (so the recogniser expects them) and the assistant's role: fetched together, not one after the other
    keyterms, early_role = await asyncio.gather(fetch_keyterms(http, pack, shop), role_mod.fetch(http, pack, shop, kiosk, meta.get("preview") is True))
    if early_role is not None and early_role.kind == "guide":
        asyncio.create_task(metro_data.get(http))  # the metro dataset is read before the first question, not during it
    log.info("keyterms for the recogniser: %d", len(keyterms))

    async def native_script(text):  # noqa: ANN001  (what is SPOKEN only: Latin-letter Hinglish/Thanglish become Hindi/Tamil script for Sarvam)
        if agent.lang not in ("hinglish", "thanglish") or not sarvam_key():
            async for chunk in text:
                yield chunk
            return
        whole = "".join([c async for c in text])
        spoken_text = await to_native_script(http, whole, agent.lang)
        log.info("voice text for %s: %s", agent.lang, "turned into native script" if spoken_text != whole else "unchanged")
        yield spoken_text

    session = AgentSession(
        stt=stt_for("auto" if auto else lang, keyterms, hearing),
        tts=tts_for(lang, mode, voice_pref, early_role.voice if early_role else None),
        tts_text_transforms=["filter_markdown", "filter_emoji", native_script],
        llm=NoLLM(),
        vad=ctx.proc.userdata["vad"],
        turn_detection="vad",
        min_endpointing_delay=0.7,  # 0.5 split "two tickets to Central" into two turns in a reviewer's Hindi test
        # LiveKit would otherwise start the reply before the customer's turn is over. Our reply is not just words: it changes the order and records who spoke,
        # so it must run once, on the whole sentence.
        preemptive_generation=False,
    )
    agent = BrainAgent(ctx.room, brain, lang, mode, http)
    agent.voice_pref = voice_pref
    agent.who, agent.tail, agent.ears = who, tail, ctx.proc.userdata.get("ears")
    log.info("who is talking: voice ID %s (the camera's messages are used whenever the kiosk sends them)", "on" if agent.ears else "off")
    agent.here = meta.get("here", "central")
    agent.role = early_role  # fetched at the start of each customer: an edit in the admin reaches the next one
    log.info("language model: %s", model_layer.describe())
    log.info("role: %s", f"{agent.role.name} (tools: {', '.join(agent.role.tools) or 'none'}, web {'on' if agent.role.web_enabled else 'off'})" if agent.role else "built-in")
    if agent.role and agent.role.live:
        log.info("settings in force:\n  %s", "\n  ".join(agent.role.live))

    heard_words = {"n": 0}
    turn = {"user": "listening", "interim": "", "text_at": 0.0, "since": 0.0, "committed_at": 0.0}  # what the customer's turn looks like right now (see voice.stalled_turn)

    def apply_language(new: str) -> None:
        """The customer speaks another language: the brain answers in it, the right voice speaks it, and the kiosk follows."""
        old, agent.lang = agent.lang, new
        brain.lang = BRAIN_LANGUAGE.get(new, new)
        voice = tts_for(new, mode, voice_pref, agent.role.voice if agent.role else None)
        if voice is not None:
            agent.update_options(tts=voice)
        session.output.set_audio_enabled(speaks(new, mode, voice_pref) and not agent.voice_failed)
        log.info("language: %s -> %s", old, new)
        asyncio.get_event_loop().create_task(agent.publish(TOPIC_LANGUAGE, {"lang": new}))

    @session.on("user_input_transcribed")
    def _heard(ev) -> None:  # noqa: ANN001
        if auto and ev.is_final:
            # A single word ("yes", "okay") says little about the language: once the conversation has started, only a real sentence switches it.
            words = len(ev.transcript.split())
            new = detect_language(getattr(ev, "language", None), ev.transcript, agent.lang)
            if new and new != agent.lang and (heard_words["n"] == 0 or words >= 2):
                apply_language(new)
            heard_words["n"] += 1
        turn["interim"] = "" if ev.is_final else ev.transcript
        turn["text_at"] = time.monotonic()
        if ev.is_final and turn.get("gate"):
            turn["gate"].lift()
        # What the microphone hears is not always the customer: a voice from behind, a phone call. It is shown only when it can be theirs. Live words appear
        # only while somebody facing the screen has their lips moving (always, with no camera); the final sentence waits for the verdict on whose it was
        # (BrainAgent.llm_node), so an ignored sentence is never shown as if the customer had said it.
        if ev.is_final:
            agent.caption_waiting = ev.transcript
        elif who.presence.may_interrupt():
            asyncio.get_event_loop().create_task(agent.publish(TOPIC_CAPTION, {"text": ev.transcript, "final": False}))

    @session.on("user_state_changed")
    def _user_state(ev) -> None:  # noqa: ANN001
        now = time.monotonic()
        if str(ev.new_state) == "speaking":
            turn["since"] = now
        elif turn["since"] and str(ev.old_state) == "speaking":
            log.info("timing: the customer spoke for %.1f s", now - turn["since"])
        agent.heard_state(str(ev.new_state), str(ev.old_state), now)
        if "speaking" in (str(ev.new_state), str(ev.old_state)):
            asyncio.get_event_loop().create_task(agent.publish(TOPIC_USER, {"speaking": str(ev.new_state) == "speaking"}))
        turn["user"] = str(ev.new_state)

    async def close_stalled_turns() -> None:
        """The VAD can stay on "speaking" for as long as there is noise. Close the turn on the text we have once it has stopped changing."""
        while True:
            await asyncio.sleep(0.4)
            now = time.monotonic()
            if stalled_turn(turn["user"], turn["interim"], turn["text_at"], now):
                log.info("turn closed on the text: the voice detector still heard sound %.1f s after the last word (%d characters)", now - turn["text_at"], len(turn["interim"]))
                turn["interim"] = ""
                try:
                    await session.commit_user_turn()
                except Exception as e:  # noqa: BLE001 - never let the safety net end the conversation
                    log.warning("could not close the turn: %s", type(e).__name__)
            elif lips_say_done(turn, who.presence, now):
                log.info("turn closed on the lips: the customer's mouth stopped %.1f s ago, but a voice behind them kept the sound going", now - (who.presence.lips_last_moved() or now))
                turn["committed_at"] = now
                if turn.get("gate") and not_the_customers_sound(tail, who.orderer_level, now):
                    turn["gate"].hush(now)
                try:
                    await session.commit_user_turn()
                except Exception as e:  # noqa: BLE001 - never let the safety net end the conversation
                    log.warning("could not close the turn: %s", type(e).__name__)
            elif turn["user"] == "speaking" and now - turn["since"] > 20 and not turn["interim"]:
                turn["since"] = now
                log.warning("the voice detector has heard sound for over 20 s with no words: a noisy microphone or room")

    closer = asyncio.create_task(close_stalled_turns())

    async def stop_closer() -> None:
        closer.cancel()

    ctx.add_shutdown_callback(stop_closer)

    @session.on("metrics_collected")
    def _metrics(ev) -> None:  # noqa: ANN001  (the stages LiveKit measures for us: how long it waited for the end of the sentence, and the voice's first sound)
        m = ev.metrics
        kind = type(m).__name__
        if kind == "EOUMetrics":
            log.info("timing: waited %.2f s for the end of the sentence; its text came %.2f s after it", m.end_of_utterance_delay, m.transcription_delay)
        elif kind == "TTSMetrics" and not getattr(m, "cancelled", False):
            log.info("timing: the voice's first sound came %.2f s after the text (%.1f s of speech)", m.ttfb, m.audio_duration)

    @session.on("agent_state_changed")
    def _state(ev) -> None:  # noqa: ANN001
        asyncio.get_event_loop().create_task(agent.publish(TOPIC_STATUS, {"state": str(ev.new_state)}))

    @session.on("error")
    def _error(ev) -> None:  # noqa: ANN001
        # A voice that fails (Gemini's quota, an outage) must not leave the customer with a silent screen: hand the reply to the
        # kiosk's own voice, once, and stop asking the broken voice.
        if getattr(ev.error, "type", "") != "tts_error" or agent.voice_failed:
            return
        agent.voice_failed = True
        log.warning("the voice failed (%s): the kiosk's voice reads from now on", getattr(ev.error, "error", ev.error))
        session.output.set_audio_enabled(False)
        if agent.last_result is not None:
            shown = {**agent.last_result, "events": []}
            asyncio.get_event_loop().create_task(agent.publish(TOPIC_TURN, {"result": shown, "spoken": False}))

    async def on_input(raw: str) -> None:
        """Typed text, taps and the kiosk's silence timers arrive here and take the same road as speech."""
        try:
            data = json.loads(raw)
        except Exception:
            return
        fields = {k: v for k, v in data.items() if k in ("source", "text", "tap", "system", "partial", "sttConfidence")}
        if fields.get("system") in ("greet", "idle_30s") or (fields.get("tap") or {}).get("value") == "restart":
            who.reset()  # someone new at the counter: nobody is the orderer yet and no voice is remembered
            agent.visit.reset()  # and nothing the last one said
        agent.speaking_now = visit_mod.SCREEN
        if "lang" in data:
            if auto and data["lang"] in BRAIN_LANGUAGE and data["lang"] != agent.lang:
                apply_language(data["lang"])  # typed in another language (or picked on the screen): the voice follows
            elif not auto:
                brain.lang = BRAIN_LANGUAGE.get(data["lang"], data["lang"])
        said = None
        started = time.monotonic()
        if fields.get("source") == "typed" and fields.get("text"):
            hold = lambda: session.say(LOOKING_LINE.get(agent.lang, LOOKING_LINE["en"])) if agent.spoken() else None  # noqa: E731
            said = await agent.try_chat(str(fields["text"]), None, on_wait=hold)  # typed questions get the same guarded treatment
        result = None if said else await agent.respond(**fields)
        if not fields.get("partial"):
            log.info("timing: the assistant took %.2f s to answer a %s", time.monotonic() - started, fields.get("source", "typed") + " input")
        reply = said or (result["reply"]["text"] if result else "")
        if reply and not fields.get("partial") and agent.spoken():
            try:
                session.say(reply)  # the agent speaks answers to typed and tapped input too
            except RuntimeError:  # the kiosk has already left the room (the goodbye after someone walked away): nobody to say it to
                log.info("nothing said: the session is closing")

    inbox["fn"] = on_input

    await session.start(agent=agent, room=ctx.room, **room_start_options())
    gate_interruptions(session, who, agent)
    if session.input.audio is not None:
        turn["gate"] = session.input.audio = LipsGate(session.input.audio, who.presence)
    if want_avatar:
        # The face: a second participant plays the agent's voice with moving video. If it cannot start, the agent simply keeps
        # speaking directly and the kiosk keeps its drawn face.
        await avatar_worker.start_avatar(ctx, session)
    if not agent.spoken():
        # No voice for this language (Deepgram speaks English only, and Gemini's voice is off): the kiosk's browser voice reads
        # the reply, so the agent sends text and stays silent. Without this LiveKit raised "tts_node called but no TTS node is available" on every turn.
        session.output.set_audio_enabled(False)
    ready.set()  # from here the agent can answer: whatever the kiosk sent while it was getting ready is handled now


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    cli.run_app(server)
