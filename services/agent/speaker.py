"""Who is talking to the counter: the camera's view of the people (aiva.presence) and the voice's match, put together into one decision per spoken
sentence (docs/EXTENSION-PLAN.md sections 2 and 6). Plain Python, no LiveKit and no audio: it is given what the camera saw and a voice measurement,
and answers "act on it", "ask the orderer to confirm", "ask to repeat" or "ignore it", with the reason, so every rule can be tested.

Every signal can be missing: no camera (the agent behaves as before), no voiceprint yet, a sentence too short to judge. The rules never need all of them.
"""
from __future__ import annotations

import json
import math
import os
import time
from dataclasses import dataclass, field
from typing import Callable

KEEP_S = 15.0  # the agent stamps each presence message on arrival and keeps this much of the past, so no clocks need to agree
MIN_SPEECH_S = 0.6  # less speech than this is too little for a voice to be compared
MATCH = 0.5  # how alike two voices must be to count as the same person (cosine, -1 to 1). A first guess: scripts/voice_check.py measures real voices
STRONG = 0.65  # a match this sure is also used to improve the voiceprint
LONE_MATCH = 0.35  # enough, when the lips are the orderer's and nobody has ever been beside them: one voice differs a little from sentence to sentence
SHOTS = 6  # how many separate sentences of a person's voice are kept: one sentence alone can sound quite unlike the next (a question, a laugh, a cough)
MARGIN_VOICE = 0.12  # how much likelier the orderer than the other known voice, for a voice that is not quite a match
STILL_VOICE = 0.3  # with the orderer's voice proved, a voice under this heard while their lips stay still is not theirs
FAR = 0.15  # a voice this unlike the orderer's, heard while the only person's lips stay still, is somebody else's: nothing is more certain than lips and voice agreeing
BLEND = 0.2  # how much a new sentence moves the voiceprint
MIN_FRAMES = 2  # the lips must be seen moving in at least this many camera frames of the sentence: one is a flicker
MARGIN_S = 0.4  # camera frames this long before the sentence starts and after it ends still belong to it

LONG_GONE_S = 5.0  # gone this long, any voice that is not clearly theirs is somebody else's (families sound alike: a looser rule would keep the wrong order)
GONE_S = 2.0  # the orderer not seen by the camera for this long has left (or turned right away): a different face and voice then is somebody new
PART_MATCH = 0.42  # a stretch of 1.5 s inside the sentence that sounds this much like the orderer: they were speaking in it, whoever else was too
MIXED_MATCH = 0.33  # a voice this much like the orderer, as loud as they are, is them with somebody else talking over
LOUD_RATIO = 0.75
LEVEL_RATIO = 0.45  # a sentence this much quieter than the orderer usually is (about 7 dB) came from further away: somebody behind them, a voice on a phone
LEVEL_KEEP = 0.7  # how much of the orderer's usual loudness is kept when a new sentence of theirs is heard
STILL_ROUGH = 0.45  # a still mouth only overrules a voice scoring under this: the camera often misses a real customer's lips (a live test dropped one at 0.51), so only a voice clearly unlike theirs loses to it
STILL_FRAMES = 8  # about 1.6 s of camera: the orderer's mouth that did not move for this long while a voice only roughly like theirs spoke
STRICT_FRAMES = 5  # a sentence seen in this many camera frames (about a second) with the only person's lips still the whole time was not theirs
# Off unless asked for: the camera often misses a real customer's lips (angle, light, a mask), and then their own words were thrown away without a word
# (seen in the first live test: "Hello, can you hear me?" and "I am going to Nungambakkam" were dropped). A background voice is already caught by
# its voiceprint; this extra rule is only for the time before the customer has a voiceprint.
# One group, one visit (the default): everybody who stands at the counter is part of the same conversation, whoever they are. Nobody new restarts it (it ends when
# the group goes away or the journey is done, which the kiosk decides), and what a person in the group says is taken as the group's, money included. Set
# AIVA_GROUP_VISIT=0 for the stricter counter where a stranger stepping up starts afresh and only the orderer may confirm what changes money.
GROUP_VISIT = os.environ.get("AIVA_GROUP_VISIT", "1").strip().lower() not in ("0", "off", "false", "no")
STRICT_LIPS = os.environ.get("AIVA_STRICT_LIPS", "0").strip().lower() in ("1", "on", "true", "yes")

COMPANY_FRAMES = 3  # this many camera messages with two people in them and the visit has more than one person (one or two can be a false face)

ROLES = ("orderer", "companion", "unknown")
ACTIONS = ("acted", "confirm", "repeat", "ignored", "new_customer")

# What she says when she could not tell who spoke. Plain and polite; spoken in the customer's language.
REPEAT_LINE = {
    "en": "Sorry, could you say that again?",
    "hi": "माफ़ कीजिए, क्या आप दोबारा बोल सकते हैं?",
    "hinglish": "Sorry, kya aap dobara bol sakte hain?",
    "ta": "மன்னிக்கவும், மீண்டும் சொல்ல முடியுமா?",
    "thanglish": "Sorry, thirumba sollunga please?",
}
# She will not carry out a companion's words that change money: she asks the orderer.
CONFIRM_LINE = {
    "en": "Could the person ordering confirm that, please?",
    "hi": "क्या ऑर्डर करने वाले इसकी पुष्टि कर सकते हैं?",
    "hinglish": "Kya order karne wale ise confirm kar sakte hain?",
    "ta": "ஆர்டர் செய்பவர் இதை உறுதிப்படுத்த முடியுமா?",
    "thanglish": "Order panravanga idha confirm panna mudiyuma?",
}


@dataclass(frozen=True)
class Person:
    """One person the camera sees. `talking` can stay on about two seconds after the lips stop: it means "was speaking just now"."""

    id: str
    near: float = 0.0
    facing: bool = False
    talking: bool = False
    side: str = "centre"


@dataclass(frozen=True)
class Verdict:
    """What was done with one spoken sentence, as the kiosk is told (`aiva.heard`)."""

    action: str  # acted | confirm | repeat | ignored | new_customer (somebody else has taken the earlier customer's place: start afresh)
    role: str = "unknown"  # orderer | companion | unknown
    who: str | None = None  # the camera's id of the person it came from
    why: str = ""
    voice: float | None = None  # how like the orderer's voice it was (cosine), when it could be told

    def message(self) -> dict:
        return {"from": self.who, "role": self.role, "action": self.action, "why": self.why, "voice": None if self.voice is None else round(self.voice, 2)}


def parse_presence(raw: str | bytes | dict) -> tuple[str, list[Person]] | None:
    """The camera's message: ("on" | "off", the people). Anything that is not a well-formed message is None, so a bad message changes nothing."""
    try:
        data = json.loads(raw) if isinstance(raw, (str, bytes)) else raw
        camera = data.get("camera", "off")
        people = []
        for p in data.get("people") or []:
            people.append(
                Person(
                    id=str(p["id"])[:40],
                    near=min(1.0, max(0.0, float(p.get("near", 0)))),
                    facing=bool(p.get("facing", False)),
                    talking=bool(p.get("talking", False)),
                    side=str(p.get("side", "centre")),
                )
            )
    except (ValueError, TypeError, KeyError, AttributeError):
        return None
    return ("on" if camera == "on" else "off", people[:8])


class Presence:
    """The last 15 seconds of what the camera said. With no message for that long (no camera, or it failed) the agent behaves as it did before."""

    def __init__(self, keep: float = KEEP_S, clock: Callable[[], float] = time.monotonic) -> None:
        self.keep = keep
        self.clock = clock
        self.frames: list[tuple[float, str, list[Person]]] = []
        self.crowded = 0  # messages with two or more people in them, this visit

    def update(self, raw: str | bytes | dict) -> bool:
        parsed = parse_presence(raw)
        if parsed is None:
            return False
        now = self.clock()
        self.frames = [f for f in self.frames if now - f[0] <= self.keep]
        self.frames.append((now, *parsed))
        if len(parsed[1]) > 1:
            self.crowded += 1
        return True

    def watching(self) -> bool:
        """Is a camera telling us who is there right now?"""
        now = self.clock()
        last = self.frames[-1] if self.frames else None
        return last is not None and last[1] == "on" and now - last[0] <= self.keep

    def seen_within(self, who: str, seconds: float) -> bool:
        """Was this person in view in the last few seconds?"""
        now = self.clock()
        return any(now - at <= seconds and kind == "on" and any(p.id == who for p in people) for at, kind, people in self.frames)

    def unseen_for(self, who: str) -> float:
        """How many seconds since this person was last in view (the whole memory of the camera, 15 s, when they are not in it at all)."""
        now = self.clock()
        for at, kind, people in reversed(self.frames):
            if kind == "on" and any(p.id == who for p in people):
                return now - at
        return self.keep

    def frames_between(self, start: float, end: float) -> int:
        """How many camera messages (camera on) fell inside one spoken sentence."""
        return sum(1 for at, kind, _ in self.frames if kind == "on" and start - MARGIN_S <= at <= end + MARGIN_S)

    def may_interrupt(self) -> bool:
        """Should sound while she is speaking cut her off? With a camera telling us who is there, only when somebody facing the screen has their lips moving:
        a voice from behind, a phone call or the shop's radio does not stop her. With no camera it always may, as before."""
        if not self.watching():
            return True
        people = self.frames[-1][2]
        return any(p.talking and p.facing for p in people)

    def lips_last_moved(self) -> float | None:
        """When somebody facing the screen last had their lips moving, on this presence's clock; None when nobody has in the camera's memory (or there is no camera)."""
        if not self.watching():
            return None
        for at, kind, people in reversed(self.frames):
            if kind == "on" and any(p.talking and p.facing for p in people):
                return at
        return None

    def lips_span(self, start: float, end: float, only: str | None = None) -> tuple[float, float] | None:
        """The first and last moments between `start` and `end` when somebody facing the screen (or only this person) had their lips moving; None when nobody did."""
        times = [at for at, kind, people in self.frames if kind == "on" and start <= at <= end and any(p.talking and p.facing and (only is None or p.id == only) for p in people)]
        return (min(times), max(times)) if times else None

    def together(self, a: str, b: str) -> bool:
        """Were these two seen side by side lately? Then they are two people, not one person the camera lost and found again."""
        return any({a, b} <= {p.id for p in people} for _, _, people in self.frames)

    def window(self, start: float, end: float) -> list[Person]:
        """The people over one spoken sentence (times on this presence's clock): lips that moved in at least MIN_FRAMES frames count as talking; where
        they stood and whether they faced the screen are from their last frame there. With no frame in the window, the latest one stands in."""
        frames = [f for f in self.frames if start - MARGIN_S <= f[0] <= end + MARGIN_S and f[1] == "on"]
        if not frames and self.watching():
            frames = [self.frames[-1]]
        seen: dict[str, Person] = {}
        talked: dict[str, int] = {}
        for _, _, people in frames:
            for p in people:
                seen[p.id] = p
                talked[p.id] = talked.get(p.id, 0) + (1 if p.talking else 0)
        need = 1 if len(frames) < MIN_FRAMES else MIN_FRAMES
        # Talking stays on for a while after the lips stop, so the person who spoke just before this sentence still shows it at its start: talking now
        # means the flag was on in enough frames AND is still on in the last one.
        return [Person(p.id, p.near, p.facing, talked[p.id] >= need and p.talking, p.side) for p in seen.values()]


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


class Voiceprints:
    """One voiceprint per person the camera has followed, held in memory for the visit and gone with it (nothing is written anywhere)."""

    def __init__(self) -> None:
        self.prints: dict[str, list[float]] = {}  # the blended voiceprint of each person
        self.shots: dict[str, list[list[float]]] = {}  # and their last few sentences, kept as they were heard

    def best(self, embedding: list[float]) -> tuple[str | None, float]:
        """Whose voice this is most like, and how like: (None, 0) when nobody has a voiceprint yet."""
        found: tuple[str | None, float] = (None, 0.0)
        for who in self.prints:
            s = self.score(who, embedding) or 0.0
            if found[0] is None or s > found[1]:
                found = (who, s)
        return found

    def score(self, who: str, embedding: list[float]) -> float | None:
        """How like this person: the best of the blend and each sentence kept (a person sounds different from one sentence to the next, the closest is what counts)."""
        vec = self.prints.get(who)
        if vec is None:
            return None
        return max([cosine(embedding, vec), *(cosine(embedding, shot) for shot in self.shots.get(who, []))])

    def learn(self, who: str, embedding: list[float]) -> None:
        old = self.prints.get(who)
        self.prints[who] = list(embedding) if old is None else [(1 - BLEND) * o + BLEND * n for o, n in zip(old, embedding)]
        self.shots[who] = (self.shots.get(who, []) + [list(embedding)])[-SHOTS:]

    def rename(self, old: str, new: str) -> None:
        if old in self.prints and old != new:
            self.prints[new] = self.prints.pop(old)
            if old in self.shots:
                self.shots[new] = self.shots.pop(old)


@dataclass
class Speaker:
    """Decides, for each spoken sentence, whose it was and what to do with it. Keeps the orderer, the voiceprints and how many times in a row it has asked to repeat."""

    presence: Presence
    prints: Voiceprints = field(default_factory=Voiceprints)
    orderer: str | None = None
    sure: bool = False  # the orderer's voiceprint has agreed with a later sentence at least once; until then it is one sample, and may be a bad one
    doubts: dict = field(default_factory=dict)  # a person the camera sees, how many doubtful sentences they have spoken since the orderer left
    orderer_level: float | None = None  # how loud the orderer usually is at this microphone (RMS of the speech itself), from sentences that were surely theirs
    _level: float | None = None  # loudness of the sentence being judged
    _seen: int = 0  # camera messages during the sentence being judged
    asked: int = 0  # unclear sentences in a row: she asks to repeat once, then stops asking (the screen shows choices to tap)

    def reset(self) -> None:
        """A new customer: nobody is the orderer yet and no voice is remembered."""
        self.orderer = None
        self.asked = 0
        self.sure = False
        self.orderer_level = None
        self.doubts = {}
        self.prints = Voiceprints()
        self.presence.crowded = 0

    def judge(self, start: float, end: float, embedding: list[float] | None = None, seconds: float = 0.0, money: bool = False, level: float | None = None, parts: list[list[float]] | None = None) -> Verdict:
        """`start` and `end` are when the sentence began and ended on the presence's clock. `embedding` is the voice's signature for it (None when there was no audio),
        `seconds` how much speech it was made from, `parts` the signatures of stretches inside it (read only when the whole did not match: two people talking at once blur into one signal, but a stretch of it often has the orderer alone or clearly louder), `money` whether the screen is at a step a companion may not decide (confirming, paying)."""
        if not self.presence.watching():
            return Verdict("acted", why="no camera")  # exactly as before the camera existed
        self._seen = self.presence.frames_between(start, end)
        self._level = level if seconds >= 0.3 else None
        verdict = self._decide(self.presence.window(start, end), embedding if seconds >= MIN_SPEECH_S else None, money, parts if seconds >= MIN_SPEECH_S else None)
        if verdict.action == "acted" and verdict.role == "orderer" and self._level and ("lips and voice agree" in verdict.why or "first to speak" in verdict.why or "only person here" in verdict.why or (verdict.voice or 0.0) >= MATCH):
            old = self.orderer_level
            self.orderer_level = self._level if old is None else LEVEL_KEEP * old + (1 - LEVEL_KEEP) * self._level
        if verdict.action == "repeat":
            self.asked += 1
            if self.asked > 1:  # asked once already: never twice in a row. The words go to the store as they are heard, and an unclear one gets choices on the screen
                return Verdict("acted", verdict.role, verdict.who, "unclear twice: the screen shows choices", verdict.voice)
        else:
            self.asked = 0
        return verdict

    def _decide(self, people: list[Person], voice: list[float] | None, money: bool, parts: list[list[float]] | None = None) -> Verdict:
        prints = self.prints
        mine = None if voice is None or self.orderer is None else prints.score(self.orderer, voice)  # how like the orderer
        if mine is not None and mine < MATCH and parts and max(prints.score(self.orderer, v) or 0.0 for v in parts) >= PART_MATCH:
            mine = MATCH  # somewhere in the sentence the orderer's voice is clearly there (the rest was somebody talking over or behind them): as good as a match
        best, best_score = prints.best(voice) if voice is not None else (None, 0.0)
        rival = max([prints.score(w, voice) or 0.0 for w in prints.prints if w != self.orderer] or [0.0]) if voice is not None else 0.0
        # With another voice known (a family at the screen) it is not how alike, it is who is more alike: a clear lead over the other voice counts as the orderer's.
        is_orderer = mine is not None and (mine >= MATCH or (mine >= LONE_MATCH and len(prints.prints) > 1 and mine >= rival + MARGIN_VOICE))
        elsewhere = voice is not None and bool(prints.prints) and not is_orderer and best is not None and best_score >= MATCH  # clearly somebody else's voice
        new_voice = voice is not None and bool(prints.prints) and best_score < MATCH  # nobody's voice we know
        here = {p.id for p in people}
        talkers = [p for p in people if p.talking and p.facing]
        company = self.presence.crowded >= COMPANY_FRAMES
        # Much quieter than the orderer always is, and nobody facing the screen has their lips moving: a person further from the microphone, not the one at the counter.
        if self.orderer is not None and self.orderer_level and self._level and self._level < LEVEL_RATIO * self.orderer_level and not talkers and not (mine is not None and mine >= STRONG):
            return Verdict("ignored", why="much quieter than the orderer: somebody further away", voice=mine)
        self.sure = self.sure or is_orderer or (mine is not None and mine >= LONE_MATCH and any(p.talking and p.id == self.orderer for p in people))  # their own lips and a voice alike enough

        # Somebody new. The orderer has gone from view, one person facing the screen is speaking, and the voice is not the orderer's: another customer, not the first
        # one come back. A voice nothing like theirs starts afresh at once; a doubtful one (a family sounds alike, one sentence can sound unlike the next) is asked
        # to repeat once, and a second doubtful sentence from the same person starts afresh. (The same person returning has the same voice and goes on below,
        # where their old camera id is swapped for the new one.)
        if (
            not GROUP_VISIT
            and self.orderer is not None
            and self.sure  # their voiceprint has agreed with them at least once: a single doubtful sample is never reason to send them away
            and self.orderer not in here
            and not self.presence.seen_within(self.orderer, GONE_S)
            and len(talkers) == 1
            and mine is not None
            and mine < (LONE_MATCH if self.presence.unseen_for(self.orderer) < LONG_GONE_S else MATCH)  # the longer they have been gone, the less a doubtful voice counts as theirs
            and (new_voice or not prints.prints)
        ):
            p = talkers[0]
            self.doubts[p.id] = self.doubts.get(p.id, 0) + 1
            if mine < FAR or self.doubts[p.id] >= 2:
                self.reset()
                self.orderer = p.id
                self.prints.learn(p.id, voice)
                return Verdict("new_customer", "orderer", p.id, "a different person has taken the place of the earlier customer", mine)
            return Verdict("repeat", "unknown", p.id, "an unfamiliar voice after the customer left: asking once more", mine)

        # Lips and voice agree it was not them: the only person here kept their mouth still through a whole sentence AND the voice is nothing like theirs.
        # Neither alone is enough (a camera misses lips; a person sounds different from one sentence to the next), both together are.
        if self.orderer is not None and mine is not None and mine < (STILL_VOICE if self.sure else FAR) and not talkers and self._seen >= STRICT_FRAMES and len(people) == 1 and people[0].facing:
            return Verdict("ignored", why="the lips stayed still and the voice is not the orderer's", voice=mine)

        # One person, and nobody has ever been beside them: there is no companion to be. If the one sample of "their" voice has never agreed with them, the
        # sample is the likelier mistake (an echo, a television, a mumbled first word), so it is replaced rather than held against them.
        if not company and not self.sure and mine is not None and mine < MATCH and len(people) == 1 and people[0].facing:
            p = people[0]
            if not p.talking and self._seen >= STILL_FRAMES:  # their mouth stayed still through a long sentence: the voice that does not match is somebody else's, not a bad sample
                return Verdict("ignored", why="the lips stayed still and the voice is not the first sample's", voice=mine)
            if p.talking and voice is not None:  # their lips are the proof: remember this voice instead
                self.prints = Voiceprints()
                self.prints.learn(p.id, voice)
            else:
                prints.rename(self.orderer, p.id)
            self.orderer = p.id
            return Verdict("acted", "orderer", p.id, "the only person here", mine)

        # The orderer's voice, though a new face is talking: the camera lost them and found them again under another id.
        if is_orderer and self.orderer not in here and len(talkers) == 1 and talkers[0].id not in prints.prints:
            old, self.orderer = self.orderer, talkers[0].id
            prints.rename(old, self.orderer)
            return Verdict("acted", "orderer", self.orderer, "same voice, the camera found them again", mine)

        if not people:  # the camera is on and nobody is in front of it
            if is_orderer:
                return Verdict("acted", "orderer", self.orderer, "the orderer is out of view but the voice matches", mine)
            if (mine is not None and (self.sure or company)) or elsewhere:  # the voice was compared with one to be trusted, and it is not the orderer's
                return Verdict("ignored", why="nobody in view is speaking", voice=mine)
            # Nothing says this is a stranger: the camera may simply not see them (poor light, looking down, a face it cannot find), the sentence is too short to compare,
            # or there is no voice to compare it with. A customer the camera cannot see must still be answered.
            return Verdict("acted", why="the camera sees nobody and there is no voice to compare: not judged", voice=mine)

        # One person in view under an id never seen beside the orderer, while the orderer's own id has gone: the camera lost them and found them again.
        # (A short "yes" has no voice to say so, and without this they would be asked to confirm their own order, again and again.) When there has never
        # been a second person, it is them whatever the voice says; a voice that differs is then dealt with below as the orderer's own.
        found_again = people and people[0].id not in prints.prints and (mine is None or mine >= MATCH) and not elsewhere
        if (
            self.orderer is not None
            and self.orderer not in here
            and len(people) == 1
            and (talkers or people[0].facing)
            and not (mine is not None and mine < FAR and GROUP_VISIT)  # a voice nothing like theirs is another member of the group, not the same person found again
            and (not company or (found_again and not self.presence.together(self.orderer, people[0].id)))
        ):
            prints.rename(self.orderer, people[0].id)
            self.orderer = people[0].id

        if len(talkers) >= 2:  # two at once
            if is_orderer:
                return Verdict("acted", "orderer", self.orderer, "two people spoke; the voice is the orderer's", mine)
            return Verdict("repeat", why="two people spoke at once", voice=mine)

        if len(talkers) == 1:
            p = talkers[0]
            if self.orderer is None:  # the first to speak to her is the orderer, and their voice becomes the voiceprint
                self.orderer = p.id
                if voice is not None:
                    prints.learn(p.id, voice)
                return Verdict("acted", "orderer", p.id, "first to speak, facing the screen")
            if p.id == self.orderer:
                if elsewhere:
                    return Verdict("repeat", "orderer", p.id, "the lips are the orderer's, the voice is someone else's", mine)
                if voice is not None and mine is not None and mine >= STRONG:
                    prints.learn(p.id, voice)
                if mine is not None and mine >= MATCH:
                    return Verdict("acted", "orderer", p.id, "lips and voice agree", mine)
                if prints.prints.get(p.id) is None and voice is not None:
                    prints.learn(p.id, voice)  # the orderer's first clear sentence, when the voiceprint was missing: nothing to doubt it against
                    return Verdict("acted", "orderer", p.id, "lips match; their voice is remembered from now", mine)
                if mine is not None and mine >= FAR and mine >= rival:
                    return Verdict("acted", "orderer", p.id, "the lips are the orderer's and no other voice fits better", mine)
                if new_voice and not company and mine is not None and mine >= LONE_MATCH:
                    return Verdict("acted", "orderer", p.id, "lips match; the voice is close enough for the only person here", mine)
                if new_voice:
                    return Verdict("repeat", "orderer", p.id, "the lips are the orderer's but the voice is new", mine)
                return Verdict("acted", "orderer", p.id, "lips match; the voice was too short to judge", mine)
            # someone other than the orderer is talking
            if is_orderer and mine is not None and mine >= STRONG:
                return Verdict("repeat", "companion", p.id, "the lips are another person's, the voice is the orderer's", mine)
            if is_orderer:  # the voice only just matches the orderer's (a sister, a son) while another person's lips move: the lips are the better witness
                is_orderer = False
            if p.id not in prints.prints and voice is not None and not elsewhere:
                prints.learn(p.id, voice)
            if money and not GROUP_VISIT:
                return Verdict("confirm", "companion", p.id, "a companion; the orderer confirms what changes money", mine)
            return Verdict("acted", "companion", p.id, "a companion, taken as an addition", mine)

        # Nobody's lips are seen moving.
        if is_orderer and mine is not None and mine < STILL_ROUGH and self._seen >= STILL_FRAMES and any(p.id == self.orderer and p.facing for p in people):
            # the orderer is there, facing the screen, and their mouth stayed still through a long sentence: a voice that only roughly sounds like them (a relative's)
            # is not them. A voice that matches well is still taken, whatever the camera saw.
            return Verdict("ignored", why="the orderer's lips stayed still and the voice is only roughly theirs", voice=mine)
        if is_orderer:
            return Verdict("acted", "orderer", self.orderer, "the lips were not seen but the voice matches the orderer", mine)
        if (
            self.orderer is not None and mine is not None and mine >= MIXED_MATCH and mine >= rival and self._level and self.orderer_level
            and self._level >= LOUD_RATIO * self.orderer_level and any(p.id == self.orderer for p in people)
        ):
            # Two people talking at once blend into one signal that matches neither well (0.35-0.45 against the orderer, 0.0-0.15 against a stranger alone). The
            # loud one is the one at the counter: as loud as the orderer usually is, and still sounds like them.
            return Verdict("acted", "orderer", self.orderer, "as loud as the orderer usually is and sounds like them, over a quieter voice", mine)
        if (new_voice and mine is not None) or elsewhere:  # "new" means nothing while the orderer has no voiceprint to differ from
            return Verdict("ignored", why="a voice nobody in view is making", voice=mine)
        facing = [p for p in people if p.facing]
        # Their lips were watched for the whole sentence and never moved: somebody behind them, or on the phone, was talking, not them.
        if STRICT_LIPS and self._seen >= STRICT_FRAMES and len(people) == 1 and people[0].facing:
            return Verdict("ignored", why="the lips of the only person here stayed still the whole sentence", voice=mine)
        # One person, no voice to compare: the lips were most likely missed. The orderer need not face the screen: they look at the choices, a friend's phone, the
        # map on the wall, and "four tickets" said then must not be thrown away.
        if len(people) == 1 and (facing or people[0].id == self.orderer):
            p = people[0]
            if self.orderer is None:
                self.orderer = p.id
            if voice is not None and prints.prints.get(p.id) is None:
                prints.learn(p.id, voice)
            return Verdict("acted", "orderer" if p.id == self.orderer else "companion", p.id, "the only person here; their lips were not seen")
        if facing:
            return Verdict("repeat", why="could not tell which of them spoke", voice=mine)
        return Verdict("ignored", why="nobody is facing the screen", voice=mine)
