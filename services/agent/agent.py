"""AIVA live voice agent (Tier 1, Part 4).

Only the voice pipeline: Deepgram hears the customer, the brain (our Next.js app, POST /api/turn) decides what to say,
and the reply is spoken (English) or sent as text for the kiosk's browser voice (Hindi, Hinglish, Tamil). No store data, no
flow logic and no prices live here: they all come back from the brain. See README.md.
"""
from __future__ import annotations

import asyncio
import json
import logging

import aiohttp
from livekit import rtc
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, JobProcess, cli, llm
from livekit.plugins import silero

from brain import Brain, fetch_keyterms, heartbeat_loop
from voice import BRAIN_LANGUAGE, SPEAKS, stt_for, tts_for

VERSION = "0.1.0"
AGENT_NAME = "aiva"  # the name the token asks LiveKit to dispatch (apps/web/src/app/api/livekit-token)

# Text-stream topics between the kiosk and the agent.
TOPIC_TURN = "aiva.turn"  # agent -> kiosk: { result: TurnResult, spoken: bool }
TOPIC_INPUT = "aiva.input"  # kiosk -> agent: { source: "typed"|"tap", text?, tap?, system?, lang? }
TOPIC_CAPTION = "aiva.caption"  # agent -> kiosk: { text, final } while the customer is still talking
TOPIC_STATUS = "aiva.status"  # agent -> kiosk: { state: "listening"|"thinking"|"speaking" }

log = logging.getLogger("aiva.agent")


def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load()  # loaded once per process, before any customer arrives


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

    def __init__(self, room: rtc.Room, brain: Brain, lang: str) -> None:
        super().__init__(instructions="The replies come from the store's brain, not from here.")
        self.room = room
        self.brain = brain
        self.lang = lang

    async def publish(self, topic: str, payload: dict) -> None:
        try:
            await self.room.local_participant.send_text(json.dumps(payload, ensure_ascii=False), topic=topic)
        except Exception as e:  # a closing room must not crash the job
            log.warning("could not publish %s: %s", topic, e)

    async def respond(self, **fields) -> dict | None:
        """One turn through the brain; the whole result goes to the kiosk so cards, chips and cart update."""
        result = await self.brain.turn(**fields)
        if result is not None:
            await self.publish(TOPIC_TURN, {"result": result, "spoken": self.lang in SPEAKS})
        return result

    async def llm_node(self, chat_ctx, tools, model_settings):  # noqa: ANN001  (signature fixed by LiveKit)
        text, confidence = last_user_message(chat_ctx)
        if not text:
            return
        fields = {"source": "voice", "text": text}
        if confidence is not None:
            fields["sttConfidence"] = round(confidence, 3)
        result = await self.respond(**fields)
        if result and result["reply"]["text"]:
            yield result["reply"]["text"]


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    meta = json.loads(ctx.job.metadata or "{}")
    session_id = meta.get("sessionId") or ctx.room.name
    lang = meta.get("lang", "en")
    pack = meta.get("pack", "ticketing")
    log.info("room %s: session=%s lang=%s pack=%s", ctx.room.name, session_id, lang, pack)

    await ctx.connect()
    http = aiohttp.ClientSession()
    ctx.add_shutdown_callback(http.close)

    brain = Brain(http, session_id, BRAIN_LANGUAGE.get(lang, lang), pack)
    keyterms = await fetch_keyterms(http, pack)  # the store's own names, so the recogniser expects them
    log.info("keyterms for the recogniser: %d", len(keyterms))

    session = AgentSession(
        stt=stt_for(lang, keyterms),
        tts=tts_for(lang),
        llm=NoLLM(),
        vad=ctx.proc.userdata["vad"],
        turn_detection="vad",
        min_endpointing_delay=0.5,
    )
    agent = BrainAgent(ctx.room, brain, lang)

    @session.on("user_input_transcribed")
    def _heard(ev) -> None:  # noqa: ANN001
        asyncio.get_event_loop().create_task(agent.publish(TOPIC_CAPTION, {"text": ev.transcript, "final": ev.is_final}))

    @session.on("agent_state_changed")
    def _state(ev) -> None:  # noqa: ANN001
        asyncio.get_event_loop().create_task(agent.publish(TOPIC_STATUS, {"state": str(ev.new_state)}))

    async def on_input(reader: rtc.TextStreamReader, participant_identity: str) -> None:
        """Typed text, taps and the kiosk's silence timers arrive here and take the same road as speech."""
        try:
            data = json.loads(await reader.read_all())
        except Exception:
            return
        fields = {k: v for k, v in data.items() if k in ("source", "text", "tap", "system", "partial", "sttConfidence")}
        if "lang" in data:
            brain.lang = BRAIN_LANGUAGE.get(data["lang"], data["lang"])
        result = await agent.respond(**fields)
        if result and not fields.get("partial") and lang in SPEAKS and result["reply"]["text"]:
            session.say(result["reply"]["text"])  # the agent speaks answers to typed and tapped input too

    ctx.room.register_text_stream_handler(TOPIC_INPUT, lambda r, who: asyncio.create_task(on_input(r, who)))

    await session.start(agent=agent, room=ctx.room)
    if lang not in SPEAKS:
        # No voice for this language (Deepgram speaks English only): the kiosk's browser voice reads the reply, so the agent
        # sends text and stays silent. Without this LiveKit raised "tts_node called but no TTS node is available" on every turn.
        session.output.set_audio_enabled(False)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    cli.run_app(server)
