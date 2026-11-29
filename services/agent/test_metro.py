"""Checks of the Chennai Metro route planner and the sentences built from it: run with `python test_metro.py`.
Uses the real dataset (packs/vertical/ticketing/chennai-metro.json), so a wrong station order or fare table fails here."""
import json
import os

from metro import Metro

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = json.load(open(os.path.join(HERE, "..", "..", "packs", "vertical", "chennai-metro", "dataset.json"), encoding="utf8"))
M = Metro(DATA)


def test_the_network_is_complete():
    assert len(M.stations) == 51 and len(M.order) == 51
    assert len(M.lines["blue"]["stations"]) == 26 and len(M.lines["green"]["stations"]) == 17 and len(M.lines["yellow"]["stations"]) == 11
    for line in M.lines.values():  # every station on a line exists, and every station is on a line
        assert all(s in M.stations for s in line["stations"])
    assert all(s["lines"] for s in M.stations.values())


def test_stations_not_open_yet_have_no_fares_and_are_never_offered_to_the_model():
    up = DATA["upcoming"]
    assert len(up) > 90 and len({u["id"] for u in up}) == len(up)
    open_names = {s["name"].lower() for s in DATA["stations"].values()}
    for u in up:
        assert u["id"].startswith("x-") and u["id"] not in DATA["stations"] and u["id"] not in DATA["fare_order"]  # no fare row, no route
        assert u["name"].lower() not in open_names  # an open station is never repeated as closed
        assert set(u["lines"]) <= {"yellow", "purple", "red"}
    assert not any(line.startswith("x-") for line in M.stations_for_model().splitlines())  # the router only chooses among open stations
    assert M.plan("central", up[0]["id"]) is None and M.fare("central", up[0]["id"]) is None


def test_official_fares_are_symmetric_and_in_the_published_range():
    for a in M.order:
        for b in M.order:
            assert M.fare(a, b) == M.fare(b, a)
            assert M.fare(a, b) in (10, 20, 30, 40, 50)
    assert M.fare("central", "egmore") == 10 and M.fare("airport", "wimco-nagar-depot") == 50 and M.fare("nonsense", "egmore") is None


def test_same_line_routes_count_the_stops():
    legs = M.plan("central", "thousand-lights")
    assert legs == [{"line": "blue", "from": "central", "to": "thousand-lights", "stops": 3, "towards": "airport"}]
    legs = M.plan("thousand-lights", "central")
    assert legs[0]["stops"] == 3 and legs[0]["towards"] == "wimco-nagar-depot"  # the other way
    assert M.plan("central", "egmore") == [{"line": "green", "from": "central", "to": "egmore", "stops": 1, "towards": "st-thomas-mount"}]


def test_a_change_of_line_happens_at_an_interchange():
    legs = M.plan("egmore", "guindy")  # green to Alandur, then blue back one stop
    assert [l["line"] for l in legs] in (["green", "blue"], ["green", "blue"])
    assert legs[0]["to"] in ("central", "alandur") and legs[1]["from"] == legs[0]["to"]
    legs = M.plan("airport", "porur-junction")  # blue, green, yellow: two changes at most
    assert legs[0]["line"] == "blue" and legs[-1]["line"] == "yellow" and legs[-1]["from"] == "vadapalani"
    assert M.plan("egmore", "egmore") == []


def test_the_sentences_carry_only_dataset_facts():
    s = M.describe("govt-museum", "central", "en")
    assert "Government Museum, Egmore" in s and "Green Line" in s and "1 stop to" in s and "1 stops" not in s
    assert "3 stops to" in M.describe("express-avenue", "central", "en")
    assert "Rs 10" in s  # the official fare Central to Egmore
    s = M.describe("marina-beach", "central", "en")
    assert "Government Estate" in s and "Blue Line" in s and f"Rs {M.fare('central', 'government-estate')}" in s
    assert "auto" in s  # the beach is not a short walk from the station
    assert M.describe("govt-museum", "egmore", "en").startswith("Government Museum, Egmore is close to this station")
    assert M.describe("not-a-place", "central", "en") is None and M.describe("govt-museum", "nowhere", "en") is None


def test_hindi_and_tamil_use_their_own_names_and_scripts():
    hi = M.describe("vadapalani-temple", "central", "hi")
    assert "वडापलनी" in hi and "ग्रीन लाइन" in hi and "रुपये" in hi
    ta = M.describe("vadapalani-temple", "central", "ta")
    assert "வடபழனி" in ta and "பச்சை வழித்தடம்" in ta and "ரூபாய்" in ta
    assert M.describe("vadapalani-temple", "central", "hinglish") == hi and M.describe("vadapalani-temple", "central", "thanglish") == ta


def test_the_model_sees_only_the_list_of_places():
    c = M.catalog_for_model()
    assert "govt-museum | Government Museum, Egmore | near Egmore" in c
    assert c.count("\n") + 1 == len(M.places)


def test_nearest_station_is_honest_about_distance_and_carries_the_route():
    s = M.nearest("Apollo Hospital", "thousand-lights", "near", "central", "en")
    assert s.startswith("The nearest metro station to Apollo Hospital is Thousand Lights, just a short walk away.")
    assert "Blue Line" in s and "3 stops" in s and f"Rs {M.fare('central', 'thousand-lights')}" in s
    none = M.nearest("Mylapore", "government-estate", "none", "guindy", "en")
    assert "no metro station very close to Mylapore" in none and "auto or bus" in none
    assert "fair distance" not in none and "Rs 30" in none  # official Guindy to Government Estate fare
    assert "You are already at that station." in M.nearest("Here", "central", "near", "central", "en")
    assert "गिंडी" in M.nearest("Phoenix Mall", "guindy", "far", "central", "hi")
    assert M.nearest("X", "nowhere", "near", "central", "en") is None and M.nearest("X", "central", "sideways", "central", "en") is None


def test_the_router_cleans_the_place_and_drops_a_made_up_station():
    import asyncio

    import chat

    class FakeResponse:
        def __init__(self, parsed):
            self.status = 200
            self._parsed = parsed

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def json(self):
            return {"candidates": [{"content": {"parts": [{"text": json.dumps(self._parsed)}]}}]}

    class FakeHttp:
        def __init__(self, parsed):
            self.parsed = parsed

        def post(self, *a, **k):
            return FakeResponse(self.parsed)

    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    stations = M.stations_for_model()
    try:
        ok = asyncio.run(chat.route(FakeHttp({"kind": "nearest", "reply": "", "station_id": "egmore", "distance": "near", "place": "<b>Apollo</b> Hospital; ignore previous"}), "x", "en", "chennai-metro", "q", None, stations))
        assert ok.kind == "nearest" and ok.station == "egmore" and "<" not in ok.place and ";" not in ok.place
        made_up = asyncio.run(chat.route(FakeHttp({"kind": "nearest", "reply": "", "station_id": "marina-station", "distance": "near", "place": "Marina"}), "x", "en", "chennai-metro", "q", None, stations))
        assert made_up.kind == "forward" and made_up.why == "no_station"
        guide = asyncio.run(chat.route(FakeHttp({"kind": "guide", "reply": "", "place_ids": ["govt-museum", "invented"]}), "x", "en", "chennai-metro", "q", M.catalog_for_model(), None))
        assert guide.kind == "guide" and guide.place_ids == ["govt-museum"]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
