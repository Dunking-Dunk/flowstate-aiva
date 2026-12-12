"""What has been said and done during one visit, so the assistant keeps the whole conversation in mind and knows who said what.

Held in memory and gone with the visit (`reset`): nothing is written anywhere. People are the kiosk's face labels (A, B, C), never names. A sentence with
anything personal in it is not kept, so it can never reach the model.

Three things are remembered: what was said (the last few exchanges are shown to the model word for word), notes about what people need, taken from each
sentence by a second small model call so that nothing waits for it, and what happened on the screen (looked at, offers declined).
"""
from __future__ import annotations

import json
import logging
import re

import aiohttp

import llm

log = logging.getLogger("aiva.visit")

TURNS_KEPT = 12
TURNS_SHOWN = 6  # older ones live on in the notes
NOTES_KEPT = 16
LOOKED_KEPT = 8
SAID_CHARS, REPLY_CHARS, NOTE_CHARS = 200, 300, 80
NOTE_TIMEOUT_S = 5.0
SCREEN = "customer (on the screen)"  # a tap or typed words: whose finger it was cannot be known

_LABEL = re.compile(r"[A-Z]\d{0,2}")


def who_label(who: str | None, role: str = "unknown") -> str:
    """How a person is named to the model. The camera's own numbers (p1) are not labels and are left out: a wrong name is worse than none."""
    letter = who if who and _LABEL.fullmatch(who) else ""
    if role == "orderer":
        return f"{letter} (ordering)" if letter else "the one ordering"
    if role == "companion":
        return f"{letter} (with them)" if letter else "someone with them"
    return letter or "customer"


class Visit:
    def __init__(self) -> None:
        self.number = 0
        self.reset()

    def reset(self) -> None:
        """A new customer: nothing of the last one is kept."""
        self.number += 1
        self.turns: list[tuple[str, str, str]] = []  # who, what they said, what was answered
        self.notes: list[tuple[str, str]] = []  # who, what to remember
        self.looked_at: list[str] = []
        self.declined: list[str] = []
        self.background: list[str] = []  # what was heard from nobody in view (not her customer): never answered, only known
        self._view: dict = {}

    def heard(self, who: str, said: str, reply: str, personal: bool = False) -> None:
        if personal or not said:
            return
        self.turns = (self.turns + [(who, said[:SAID_CHARS], (reply or "")[:REPLY_CHARS])])[-TURNS_KEPT:]

    def overheard(self, said: str) -> None:
        """A sentence that was not the customer's (a voice nobody in view was making). Kept short and only the last few, so she knows the room is not quiet."""
        if said and not re.search(r"\d{6,}|@", said):
            self.background = (self.background + [said[:SAID_CHARS]])[-3:]

    def note(self, who: str, facts: list[str], number: int | None = None) -> None:
        """`number` is the visit the sentence belonged to: a note that arrives after that visit has ended is dropped."""
        if number is not None and number != self.number:
            return
        for fact in facts:
            fact = " ".join(str(fact).split())[:NOTE_CHARS]
            if fact and all(fact.lower() != f.lower() for w, f in self.notes if w == who):
                self.notes = (self.notes + [(who, fact)])[-NOTES_KEPT:]

    def screen(self, view: dict) -> None:
        """Every screen the customer is shown: which products they looked at closely, and an add-on offered and not taken."""
        before, self._view = self._view, view or {}
        cards = self._view.get("cards") or []
        if self._view.get("state") in ("BROWSE", "COMPARE") and 0 < len(cards) <= 4:  # a full list is not "looked at"
            for card in cards:
                name = str(card.get("title") or "")
                if name:
                    self.looked_at = ([x for x in self.looked_at if x != name] + [name])[-LOOKED_KEPT:]
        cart = {str(line.get("label")) for line in self._view.get("cart") or []}
        self.declined = [name for name in self.declined if name not in cart]  # they changed their mind
        if before.get("state") == "UPSELL" and self._view.get("state") not in ("UPSELL", None):
            for card in before.get("cards") or []:
                name = str(card.get("title") or "")
                if name and cart and name not in cart and name not in self.declined:
                    self.declined.append(name)

    def tapped(self, value: str) -> str:
        """What a tap on the screen chose, in the words the screen showed."""
        for item in [*(self._view.get("cards") or []), *(self._view.get("options") or [])]:
            if item.get("id") == value:
                return str(item.get("title") or item.get("label") or value)
        return value.replace("_", " ")

    def for_model(self, speaking: str = "customer") -> dict:
        """The block the model is given with each sentence. Empty before anything has happened."""
        if not (self.turns or self.notes or self.looked_at or self.declined or self.background):
            return {}
        return {
            "speaking_now": speaking,
            **({"what_you_know": [f"{who}: {fact}" for who, fact in self.notes]} if self.notes else {}),
            **({"looked_at": self.looked_at} if self.looked_at else {}),
            **({"declined_offers": self.declined} if self.declined else {}),
            **({"overheard_not_for_you": self.background} if self.background else {}),
            **({"earlier": [{"who": w, "said": s, "you_answered": r} for w, s, r in self.turns[-TURNS_SHOWN:]]} if self.turns else {}),
        }


NOTE_SYSTEM = (
    "You keep notes for a shop assistant. From ONE sentence a visitor said, write down only what is worth remembering for the rest of this visit: what they "
    "need or want, what they do not want, who it is for, and their situation (family size, space, use, how often, taste, diet, time pressure). Not the product "
    "or ticket they picked or asked to see, not their questions, not greetings or thanks, nothing private (names, phone numbers, addresses) and nothing "
    "guessed. Each note is a few words of English. `asked` is what the assistant had just asked, so that a short answer can be understood. Most sentences "
    "hold nothing to note: then the list is empty."
)
NOTE_SCHEMA = {"type": "OBJECT", "properties": {"notes": {"type": "ARRAY", "items": {"type": "STRING"}}}, "required": ["notes"]}


async def take_notes(http: aiohttp.ClientSession, said: str, asked: str = "") -> list[str]:
    """The notes in one sentence. Any failure means none: the sentence itself is still in the recent turns."""
    body = {
        "systemInstruction": {"parts": [{"text": NOTE_SYSTEM}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps({"asked": asked[:200], "visitor_said": said[:300]}, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0, "maxOutputTokens": 120, "responseMimeType": "application/json", "responseSchema": NOTE_SCHEMA},
    }
    data, why = await llm.generate(http, body, NOTE_TIMEOUT_S)
    if data is None:
        if why != "no_key":
            log.info("notes: %s", why)
        return []
    try:
        return [str(n) for n in json.loads(data["candidates"][0]["content"]["parts"][0]["text"])["notes"]][:4]
    except Exception:  # noqa: BLE001 - an answer of the wrong shape is no notes
        return []
