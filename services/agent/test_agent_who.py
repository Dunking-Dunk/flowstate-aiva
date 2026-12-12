"""Checks that agent.py acts on speaker.py's verdicts: needs LiveKit installed, so run it where the agent runs (the agent image):
docker run --rm -v "$PWD:/app" -w /app --entrypoint python flowstate-aiva-agent python test_agent_who.py"""
import asyncio
import json
import os

os.environ.setdefault("DEEPGRAM_API_KEY", "test-deepgram")

import time

from livekit import rtc
from livekit.agents import llm

import agent as agent_mod
from speaker import Person, Presence, Speaker
import speaker as speaker_module

speaker_module.GROUP_VISIT = False  # these tests are about a counter where each person is their own customer; the group visit is tested in test_speaker.py

A = [1.0, 0.0, 0.0]
B = [0.0, 1.0, 0.0]


class FakeRoom:
    def __init__(self) -> None:
        self.sent: list[tuple[str, dict]] = []
        outer = self

        class Local:
            async def send_text(self, text, topic):
                outer.sent.append((topic, json.loads(text)))

        self.local_participant = Local()


class FakeBrain:
    session_id, lang, pack = "s", "en", "ticketing"

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def turn(self, **fields):
        self.calls.append(fields)
        return {"reply": {"text": "Two tickets to Central?"}, "view": {"state": "CONFIRM"}, "events": []}


class FakeEars:
    """Reads the 'voice' out of the audio: positive samples are the orderer's voice, negative samples somebody else's."""

    def embed(self, audio):
        return A if audio.mean() > 0 else B


def make(spoken_lang="en"):
    room, brain = FakeRoom(), FakeBrain()
    a = agent_mod.BrainAgent(room, brain, spoken_lang, "brain", None)
    clock_presence = Presence()
    a.who = Speaker(clock_presence)
    from voiceprint import AudioTail

    a.tail = AudioTail()
    a.ears = FakeEars()
    return a, room, brain


def feed(a, people, sign=1, seconds=2.0):
    """The camera and the microphone over one sentence that has just ended."""
    from voiceprint import RATE
    import numpy as np

    now = time.monotonic()
    a.began = now - seconds
    for _ in range(4):
        a.who.presence.update({"camera": "on", "people": [p.__dict__ for p in people]})
    a.tail.pieces.clear()  # the last sentence's audio is long past (the test runs them in one instant)
    a.tail.push((np.full(int(RATE * seconds), 1000 * sign, dtype=np.int16)), at=now)


def ctx_with(text):
    c = llm.ChatContext()
    c.add_message(role="user", content=text)
    return c


async def run(a, text):
    return [chunk async for chunk in a.llm_node(ctx_with(text), [], None)]


def heard(room):
    return [m for t, m in room.sent if t == "aiva.heard"]


def me(talking=True, facing=True, id="p1"):
    return Person(id, 0.8, facing, talking, "centre")


def test_the_first_sentence_is_acted_on_and_the_kiosk_is_told():
    async def go():
        a, room, brain = make()
        feed(a, [me()])
        out = await run(a, "two tickets to central")
        assert out == ["Two tickets to Central?"] and len(brain.calls) == 1
        assert heard(room) == [{"from": "p1", "role": "orderer", "action": "acted", "why": "first to speak, facing the screen", "voice": None}]

    asyncio.run(go())


def test_a_voice_nobody_in_view_is_making_never_reaches_the_store():
    async def go():
        a, room, brain = make()
        feed(a, [me()])
        await run(a, "two tickets to central")
        feed(a, [me()])
        await run(a, "and a return")  # the voice has now agreed twice, so another can be told from it
        brain.calls.clear()
        feed(a, [me(talking=False)], sign=-1)  # nobody's lips move, and the voice is not the orderer's
        assert await run(a, "what a lovely day") == []
        assert brain.calls == [] and heard(room)[-1]["action"] == "ignored"

    asyncio.run(go())


def test_two_people_at_once_get_one_polite_request_to_repeat_in_the_customers_language():
    async def go():
        a, room, brain = make("hinglish")
        feed(a, [me()])
        await run(a, "two tickets to central")
        brain.calls.clear()
        feed(a, [me(), me(id="p2")], sign=-1)
        out = await run(a, "no wait")
        assert out == ["Sorry, kya aap dobara bol sakte hain?"] and brain.calls == []
        assert heard(room)[-1]["action"] == "repeat"
        topics = [t for t, _ in room.sent]
        assert "aiva.turn" in topics  # the screen's words change, so a kiosk that speaks for her shows it too
        feed(a, [me(), me(id="p2")], sign=-1)  # still unclear: not asked again, the store answers
        out = await run(a, "no wait")
        assert len(brain.calls) == 1 and heard(room)[-1]["action"] == "acted"

    asyncio.run(go())


def test_a_companion_cannot_confirm_the_orderers_payment():
    async def go():
        a, room, brain = make()
        feed(a, [me(), me(talking=False, id="p2")])
        await run(a, "two tickets to central")  # the store's reply puts the screen at CONFIRM
        brain.calls.clear()
        feed(a, [me(talking=False), me(id="p2")], sign=-1)
        out = await run(a, "yes confirm")
        assert out == ["Could the person ordering confirm that, please?"] and brain.calls == []
        assert heard(room)[-1] | {"voice": None} == {"from": "p2", "role": "companion", "action": "confirm", "why": heard(room)[-1]["why"], "voice": None}

    asyncio.run(go())


def test_without_the_camera_everything_is_as_before():
    async def go():
        a, room, brain = make()
        a.who.presence.frames.clear()
        a.ears = None  # (the voice would not even be read: nothing to compare it with)
        out = await run(a, "two tickets to central")
        assert out == ["Two tickets to Central?"] and len(brain.calls) == 1
        assert heard(room)[-1]["why"] == "no camera"

    asyncio.run(go())


def test_a_noise_with_no_words_does_not_stretch_the_next_sentence():
    a, _, _ = make()
    a.heard_state("speaking", "listening", 100.0)  # a cough
    a.heard_state("listening", "speaking", 100.3)
    a.heard_state("speaking", "listening", 140.0)  # a real sentence much later
    assert a.began == 140.0
    a.heard_state("listening", "speaking", 141.0)
    a.heard_state("speaking", "listening", 142.0)  # a short pause inside the same sentence
    assert a.began == 140.0
    a.heard_state("listening", "speaking", 143.0)
    assert a.ended == 143.0


def test_the_camera_and_voice_are_read_over_the_sentence_not_the_silence_after_it():
    async def go():
        a, room, brain = make()
        feed(a, [me()])
        spans = []
        real = a.who.judge
        a.who.judge = lambda start, end, *rest, **kw: spans.append((start, end)) or real(start, end, *rest, **kw)
        a.began, a.ended = time.monotonic() - 5.0, time.monotonic() - 3.0
        await run(a, "two tickets to central")
        assert abs((spans[0][1] - spans[0][0]) - 2.0) < 0.05

    asyncio.run(go())


def test_the_kiosks_greet_is_answered_without_waiting_for_the_model():
    async def go():
        a, room, brain = make()
        a.mode = "gemini"
        real = agent_mod.phrasing.rephrase

        async def never(*args, **kwargs):
            raise AssertionError("the greeting must not be reworded")

        agent_mod.phrasing.rephrase = never
        try:
            result = await a.respond(source="tap", system="greet")
        finally:
            agent_mod.phrasing.rephrase = real
        assert result["reply"]["text"] == "Two tickets to Central?" and brain.calls == [{"source": "tap", "system": "greet"}]
        assert [t for t, _ in room.sent] == ["aiva.turn"]

    asyncio.run(go())


def test_only_a_longer_sentence_may_be_left_unanswered_and_never_an_awaited_answer():
    may = agent_mod.may_be_side_talk
    assert may("did you see the match last night", {"state": "BROWSE"})
    assert not may("two tickets please", {"state": "BROWSE"})  # too short
    assert not may("yes go ahead and do it", {"state": "CONFIRM"})
    assert not may("no I do not want that", {"state": "UPSELL"})
    assert not may("give me the row at the back", {"state": "SEATS"})  # the seat map is waiting for a choice
    assert not may("no the other one please", {"state": "BROWSE", "options": [{"id": "yes"}, {"id": "no"}]})


def test_words_the_model_says_were_not_for_her_get_no_answer_and_change_nothing():
    async def go():
        a, room, brain = make()
        feed(a, [me()])

        async def silent(text, confidence, spoken=False, on_wait=None):
            assert spoken
            return agent_mod.NOT_FOR_HER

        a.try_chat = silent
        assert await run(a, "did you see the match last night") == []
        assert brain.calls == [] and [m["action"] for m in heard(room)] == ["acted", "ignored"]

    asyncio.run(go())


def test_while_the_web_is_asked_she_says_so_first_and_otherwise_does_not():
    async def go():
        a, room, brain = make()
        order = []

        async def slow(text, confidence, spoken=False, on_wait=None):
            on_wait()
            await asyncio.sleep(0.05)
            order.append("answered")
            return "It cooks by pressure."

        a.try_chat = slow
        said = []
        async for chunk in a.llm_node(ctx_with("how does a pressure cooker work"), [], None):
            order.append("flush" if isinstance(chunk, agent_mod.FlushSentinel) else chunk)
            said.append(chunk)
        assert order == [agent_mod.LOOKING_LINE["en"], "flush", "answered", "It cooks by pressure."]

        async def quick(text, confidence, spoken=False, on_wait=None):
            return "Hello."

        a.try_chat = quick
        assert await run(a, "hello there to you") == ["Hello."]

    asyncio.run(go())


def test_each_sentence_is_remembered_with_who_said_it_and_forgotten_with_the_visit():
    async def go():
        a, room, brain = make()

        async def browsing(**fields):
            return {"reply": {"text": "Where to?"}, "view": {"state": "BROWSE"}, "events": []}

        brain.turn = browsing
        feed(a, [me(id="A")])
        await run(a, "two tickets to central")
        feed(a, [me(id="A", talking=False), me(id="B")], sign=-1)
        await run(a, "my mother cannot climb stairs")
        assert [(who, said) for who, said, _ in a.visit.turns] == [("A (ordering)", "two tickets to central"), ("B (with them)", "my mother cannot climb stairs")]
        feed(a, [me(id="A")])
        await run(a, "my number is 98765 43210")  # nothing personal is kept
        assert len(a.visit.turns) == 2
        a.visit.reset()
        assert a.visit.for_model() == {}

    asyncio.run(go())


def test_an_agent_with_no_speaker_set_up_behaves_as_before():
    async def go():
        a, room, brain = make()
        a.who = None
        assert await run(a, "two tickets to central") == ["Two tickets to Central?"]
        assert heard(room) == []

    asyncio.run(go())


def test_the_recogniser_gets_silence_after_the_customers_lips_stop_until_they_move_again():
    clock = [time.monotonic() - 1.0]
    presence = Presence(clock=lambda: clock[0])

    def lips(talking):
        clock[0] += 0.2
        presence.update({"camera": "on", "people": [{"id": "p1", "facing": True, "talking": talking}]})

    class Mic:
        async def __anext__(self):
            return rtc.AudioFrame(b"\x10\x00" * 160, 16000, 1, 160)

    gate = agent_mod.LipsGate(Mic(), presence)

    def heard():
        return any(bytes(asyncio.run(gate.__anext__()).data))

    lips(True)
    lips(True)
    assert heard()  # nothing asked for: the microphone as it is
    now = time.monotonic()
    clock[0] = now - 0.3  # the camera's messages are timed on the same clock as the gate
    gate.hush(now)
    assert not heard()
    gate.lift()
    assert heard()  # the sentence came through
    gate.hush(now - 0.1)
    clock[0] = now
    lips(True)
    assert heard()  # they started to speak again


def test_sound_as_loud_as_the_customer_is_never_silenced():
    from voiceprint import RATE, AudioTail
    import numpy as np

    now = time.monotonic()

    def tail(amplitude):
        t = AudioTail()
        wave = (amplitude * np.sin(np.arange(RATE) * 0.2) * 32767).astype(np.int16)
        t.push(wave, at=now - 0.01)
        return t

    loud, quiet = tail(0.3), tail(0.05)
    level = 0.2  # what the customer's sentences have measured
    assert not agent_mod.not_the_customers_sound(loud, level, now)  # may be them, with lips the camera missed
    assert agent_mod.not_the_customers_sound(quiet, level, now)
    assert not agent_mod.not_the_customers_sound(quiet, None, now)  # nothing learned yet


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
