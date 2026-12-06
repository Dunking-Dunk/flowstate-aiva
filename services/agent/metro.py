"""The Chennai Metro guide's facts. Everything a customer is told as FACT is computed here from the dataset, never by the language model:
which station, which line, which direction, how many stops, where to change, and the official fare (CMRL fare table, 09/10/2026).

The model's only jobs are to pick WHICH place suits what the customer asked for (from the dataset's list of ids) and, afterwards, to say
the finished sentences more warmly (under the phrasing guard, which keeps every number and name). See chat.route and phrasing.acceptable.
"""
from __future__ import annotations

import heapq
import logging
import os
import re
import time

import aiohttp

log = logging.getLogger("aiva.metro")

# the two ends of each line, as station ids: a leg is described as "towards <end>"
TERMINI = {
    "blue": {"forward": "airport", "back": "wimco-nagar-depot"},
    "green": {"forward": "st-thomas-mount", "back": "central"},
    "yellow": {"forward": "poonamallee-bypass", "back": "vadapalani"},
}
LINE_NAME = {
    "en": {"blue": "Blue Line", "green": "Green Line", "yellow": "Yellow Line"},
    "hi": {"blue": "ब्लू लाइन", "green": "ग्रीन लाइन", "yellow": "येलो लाइन"},
    "ta": {"blue": "ப்ளூ லைன்", "green": "கிரீன் லைன்", "yellow": "எல்லோ லைன்"},  # what people say at the station, not the official Tamil words
}
TRANSFER_COST = 4  # a change of line is worth about four stops when choosing a route


class Metro:
    def __init__(self, data: dict) -> None:
        self.stations: dict = data["stations"]
        self.lines: dict = data["lines"]
        self.order: list[str] = data["fare_order"]
        self.fares: list[list[int]] = data["fares"]
        self.places: dict[str, dict] = {p["id"]: p for p in data["places"]}
        self.upcoming: dict[str, dict] = {u["id"]: u for u in data.get("upcoming", [])}  # stations not open yet: names only, no fares or routes
        self.line_pos = {k: {s: i for i, s in enumerate(v["stations"])} for k, v in self.lines.items()}

    # --- facts ---------------------------------------------------------------------------------
    def fare(self, a: str, b: str) -> int | None:
        if a not in self.order or b not in self.order:
            return None
        return self.fares[self.order.index(a)][self.order.index(b)]

    def name(self, station: str, lang: str) -> str:
        s = self.stations[station]
        return s.get(lang) or s["name"] if lang in ("hi", "ta") else s["name"]

    def plan(self, a: str, b: str) -> list[dict] | None:
        """The legs of the best route from station a to station b: [{line, from, to, stops, towards}]. Fewest stops, changes weighed in."""
        if a not in self.stations or b not in self.stations:
            return None
        if a == b:
            return []
        start = [(0, a, line) for line in self.stations[a]["lines"]]
        dist: dict[tuple[str, str], int] = {(a, line): 0 for _, _, line in start}
        prev: dict[tuple[str, str], tuple[str, str] | None] = {k: None for k in dist}
        heap = list(start)
        heapq.heapify(heap)
        goal: tuple[str, str] | None = None
        while heap:
            d, st, line = heapq.heappop(heap)
            if d > dist.get((st, line), 1 << 30):
                continue
            if st == b:
                goal = (st, line)
                break
            seq = self.lines[line]["stations"]
            i = self.line_pos[line][st]
            for j in (i - 1, i + 1):
                if 0 <= j < len(seq):
                    node = (seq[j], line)
                    if d + 1 < dist.get(node, 1 << 30):
                        dist[node] = d + 1
                        prev[node] = (st, line)
                        heapq.heappush(heap, (d + 1, seq[j], line))
            for other in self.stations[st]["lines"]:  # change line here
                if other != line:
                    node = (st, other)
                    if d + TRANSFER_COST < dist.get(node, 1 << 30):
                        dist[node] = d + TRANSFER_COST
                        prev[node] = (st, line)
                        heapq.heappush(heap, (d + TRANSFER_COST, st, other))
        if goal is None:
            return None
        path = []
        node: tuple[str, str] | None = goal
        while node is not None:
            path.append(node)
            node = prev[node]
        path.reverse()
        legs: list[dict] = []
        cur: dict | None = None
        for st, line in path:
            if cur is None or line != cur["line"]:  # the first leg, or a change of line at this station
                if cur is not None:
                    legs.append(cur)
                cur = {"line": line, "from": st, "to": st, "stops": 0}
            elif st != cur["to"]:
                cur["to"] = st
                cur["stops"] += 1
        if cur is not None:
            legs.append(cur)
        legs = [leg for leg in legs if leg["stops"] > 0]
        for leg in legs:
            forward = self.line_pos[leg["line"]][leg["to"]] > self.line_pos[leg["line"]][leg["from"]]
            leg["towards"] = TERMINI[leg["line"]]["forward" if forward else "back"]
        return legs

    # --- words ---------------------------------------------------------------------------------
    def describe(self, place_id: str, here: str, lang: str) -> str | None:
        """The facts about getting to one place, in English, Hindi or Tamil (Hinglish and Thanglish use the Hindi and Tamil text).
        Numbers, station names and line names all come from the dataset. None if the place or the station is unknown."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        if lang not in ("en", "hi", "ta"):
            lang = "en"
        p = self.places.get(place_id)
        if p is None or here not in self.stations:
            return None
        there = p["station"]
        place = p["name"].get(lang) or p["name"]["en"]
        st = self.name(there, lang)
        walk = WALK[lang][p["walk"]]
        if there == here:
            return T[lang]["here"].format(place=place, walk=walk)
        route = self.route_text(here, there, lang)
        if route is None:
            return None
        return f"{T[lang]['intro'].format(place=place, station=st, walk=walk)} {route}"

    def route_text(self, here: str, there: str, lang: str, named: bool = False) -> str | None:
        """How to get from here to there by metro (line, direction, stops, change) and the official fare. None if no route.
        named=True: here is a station the customer named, not the kiosk's own, so the first step says "From <station>" instead of "From here"."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        if lang not in ("en", "hi", "ta"):
            lang = "en"
        if here not in self.stations or there not in self.stations:
            return None
        if here == there:
            return T[lang]["same"]
        st = self.name(there, lang)
        legs = self.plan(here, there)
        fare = self.fare(here, there)
        if not legs or fare is None:
            return None
        ln = LINE_NAME[lang]

        def cnt(n: int) -> str:  # "1 stop", "3 stops" (Hindi and Tamil keep the number and a fixed word)
            return (f"{n} stop" if n == 1 else f"{n} stops") if lang == "en" else str(n)
        first = T[lang]["leg1_from" if named else "leg1"].format(origin=self.name(here, lang), line=ln[legs[0]["line"]], towards=self.name(TERMINI_ID(legs[0]["towards"]), lang), stops=cnt(legs[0]["stops"]), station=self.name(legs[0]["to"], lang) if len(legs) > 1 else st)
        if len(legs) > 1:
            second = T[lang]["leg2"].format(line=ln[legs[1]["line"]], towards=self.name(TERMINI_ID(legs[1]["towards"]), lang), stops=cnt(legs[1]["stops"]), station=st)
            route = f"{first} {second}"
        else:
            route = first
        return f"{route} {T[lang]['fare'].format(fare=fare)}"

    def route_card(self, here: str, there: str, lang: str, named: bool = False) -> dict | None:
        """The same route as route_text, as steps for a card on the kiosk screen: {from, to, fare, steps: [{line, text}]}. None if no route."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        lang = lang if lang in ("en", "hi", "ta") else "en"
        if here == there or here not in self.stations or there not in self.stations:
            return None
        legs, fare = self.plan(here, there), self.fare(here, there)
        if not legs or fare is None:
            return None
        ln = LINE_NAME[lang]
        steps = []
        for i, leg in enumerate(legs):
            n = leg["stops"]
            stops = (f"{n} stop" if n == 1 else f"{n} stops") if lang == "en" else str(n)
            station = self.name(there, lang) if i == len(legs) - 1 else self.name(leg["to"], lang)
            text = T[lang][("leg1_from" if named else "leg1") if i == 0 else "leg2"].format(origin=self.name(here, lang), line=ln[leg["line"]], towards=self.name(TERMINI_ID(leg["towards"]), lang), stops=stops, station=station)
            steps.append({"line": leg["line"], "text": text})
        return {"from": self.name(here, lang), "to": self.name(there, lang), "fare": fare, "steps": steps}

    def resolve(self, value: str) -> tuple[str | None, str | None]:
        """What a customer or the model called a station -> (open station id, None) | (None, name of a station that is not open yet) | (None, None)."""
        slug = lambda s: re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")  # noqa: E731
        key = slug(value)
        if not key:
            return None, None
        for sid, s in self.stations.items():
            if key in {slug(sid), slug(s["name"]), *[slug(a) for a in s.get("aliases", [])]}:
                return sid, None
        for u in self.upcoming.values():
            if key in {slug(u["id"]), slug(u["name"]), *[slug(a) for a in u.get("aliases", [])]}:
                return None, u["name"]
        return None, None

    def nearest(self, place: str, station: str, distance: str, here: str, lang: str) -> str | None:
        """"The nearest metro station to <place> is <station>", honest about distance, then the route and fare from here.
        distance: near | far | none (none = no metro close by: the nearest station, then an auto or bus). The place is the customer's own words."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        if lang not in ("en", "hi", "ta") or station not in self.stations or distance not in ("near", "far", "none"):
            return None
        route = self.route_text(here, station, lang)
        if route is None:
            return None
        place = place or T[lang]["there"]
        head = T[lang]["nearest_" + distance].format(place=place, station=self.name(station, lang))
        return f"{head} {route}"

    def also(self, place_id: str, lang: str) -> str | None:
        """One more place to consider, named with its station (no route: the first suggestion carries the facts)."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        lang = lang if lang in ("en", "hi", "ta") else "en"
        p = self.places.get(place_id)
        if p is None:
            return None
        return T[lang]["also"].format(place=p["name"].get(lang) or p["name"]["en"], station=self.name(p["station"], lang))

    def stations_for_model(self) -> str:
        """The 51 station ids and names, for the model to choose the nearest one from."""
        return "\n".join(f"{sid} | {s['name']}" for sid, s in self.stations.items())

    def catalog_for_model(self, lang: str = "en") -> str:
        """The list the model chooses from: id | name | station | what it is good for. Nothing else about the network is sent."""
        out = []
        for pid, p in self.places.items():
            out.append(f"{pid} | {p['name']['en']} | near {self.stations[p['station']]['name']} | {', '.join(p['interests'])}")
        return "\n".join(out)


def TERMINI_ID(x: str) -> str:  # the dataset stores termini as ids already; kept as a function so a name could be mapped later
    return x


WALK = {
    "en": {"short": "just a short walk away", "medium": "a bit of a walk, so an auto helps", "long": "best reached by auto or bus from there"},
    "hi": {"short": "वहाँ से थोड़ी ही दूर पैदल", "medium": "वहाँ से थोड़ा चलना पड़ेगा, ऑटो भी ले सकते हैं", "long": "वहाँ से ऑटो या बस से जाना ठीक रहेगा"},
    "ta": {"short": "அங்க இருந்து கொஞ்ச தூரம் நடந்தா போதும்", "medium": "அங்க இருந்து கொஞ்சம் நடக்கணும், ஆட்டோவும் எடுக்கலாம்", "long": "அங்க இருந்து ஆட்டோ இல்லன்னா பஸ்ல போறது நல்லது"},
}
T = {
    "en": {
        "here": "{place} is close to this station, {walk}.",
        "intro": "{place} is near {station} station, {walk}.",
        "leg1": "From here, take the {line} towards {towards} for {stops} to {station}.",
        "leg1_from": "From {origin}, take the {line} towards {towards} for {stops} to {station}.",
        "leg2": "Change there to the {line} towards {towards} and ride {stops} more to {station}.",
        "fare": "The fare is Rs {fare}.",
        "also": "Another option is {place}, near {station} station.",
        "same": "You are already at that station.",
        "there": "that place",
        "nearest_near": "The nearest metro station to {place} is {station}, just a short walk away.",
        "nearest_far": "The nearest metro station to {place} is {station}, but it is a fair distance away, so an auto or bus helps.",
        "nearest_none": "There is no metro station very close to {place}. The nearest is {station}, so take an auto or bus from there.",
    },
    "hi": {
        "here": "{place} इसी स्टेशन के पास है, {walk}।",
        "intro": "{place} {station} स्टेशन के पास है, {walk}।",
        "leg1": "यहाँ से {line} पर {towards} की ओर {stops} स्टॉप जाकर {station} पर उतरिए।",
        "leg1_from": "{origin} से {line} पर {towards} की ओर {stops} स्टॉप जाकर {station} पर उतरिए।",
        "leg2": "वहाँ से {line} बदलकर {towards} की ओर {stops} स्टॉप और जाकर {station} पर उतरिए।",
        "fare": "किराया {fare} रुपये है।",
        "also": "एक और विकल्प {place} है, {station} स्टेशन के पास।",
        "same": "आप उसी स्टेशन पर हैं।",
        "there": "उस जगह",
        "nearest_near": "{place} के सबसे नज़दीक का मेट्रो स्टेशन {station} है, थोड़ी ही दूर पैदल।",
        "nearest_far": "{place} के सबसे नज़दीक का मेट्रो स्टेशन {station} है, पर वह काफ़ी दूर है, इसलिए ऑटो या बस काम आएगी।",
        "nearest_none": "{place} के बहुत पास कोई मेट्रो स्टेशन नहीं है। सबसे नज़दीक {station} है, वहाँ से ऑटो या बस ले लीजिए।",
    },
    "ta": {  # everyday spoken Chennai Tamil (நீங்க, -ங்க, இல்லன்னா), the way a person at the counter would say it; names of stations and places come from the dataset
        "here": "{place} இந்த ஸ்டேஷன் பக்கத்துலயே இருக்கு, {walk}.",
        "intro": "{place} {station} ஸ்டேஷன் பக்கத்துல இருக்கு, {walk}.",
        "leg1": "இங்க இருந்து {line}ல {towards} பக்கம் {stops} ஸ்டாப் போய் {station}ல இறங்குங்க.",
        "leg1_from": "{origin}ல இருந்து {line}ல {towards} பக்கம் {stops} ஸ்டாப் போய் {station}ல இறங்குங்க.",
        "leg2": "அங்க {line}க்கு மாறி {towards} பக்கம் இன்னும் {stops} ஸ்டாப் போய் {station}ல இறங்குங்க.",
        "fare": "டிக்கெட் {fare} ரூபாய்.",
        "also": "இன்னொரு ஆப்ஷன் {place}, {station} ஸ்டேஷன் பக்கத்துல.",
        "same": "நீங்க இப்போ அந்த ஸ்டேஷன்லதான் இருக்கீங்க.",
        "there": "அந்த இடம்",
        "nearest_near": "{place}க்கு பக்கத்துல இருக்கற மெட்ரோ ஸ்டேஷன் {station}, கொஞ்ச தூரம் நடந்தா போதும்.",
        "nearest_far": "{place}க்கு பக்கத்துல இருக்கற மெட்ரோ ஸ்டேஷன் {station}, ஆனா கொஞ்சம் தூரம், ஆட்டோ இல்லன்னா பஸ் பிடிங்க.",
        "nearest_none": "{place}க்கு பக்கத்துல மெட்ரோ ஸ்டேஷன் இல்ல. பக்கத்துல இருக்கறது {station}, அங்க இருந்து ஆட்டோ இல்லன்னா பஸ்ல போங்க.",
    },
}

# ---- the dataset, fetched from the app (one source of truth) and cached ----------------------------
_cache: dict = {"at": 0.0, "metro": None}
TTL_S = 600


async def get(http: aiohttp.ClientSession) -> Metro | None:
    now = time.time()
    if _cache["metro"] is not None and now - _cache["at"] < TTL_S:
        return _cache["metro"]
    engine = os.environ.get("ENGINE_URL", "http://localhost:3000").rstrip("/")
    secret = os.environ.get("LIVEKIT_API_SECRET", "").strip()
    try:
        async with http.get(f"{engine}/api/agent/metro", headers={"Authorization": f"Bearer {secret}"}, timeout=aiohttp.ClientTimeout(total=4)) as r:
            if r.status != 200:
                log.warning("metro dataset answered %s", r.status)
                return _cache["metro"]
            _cache.update(at=now, metro=Metro(await r.json()))
    except Exception as e:  # noqa: BLE001
        log.warning("metro dataset unreachable: %s", e)
    return _cache["metro"]
