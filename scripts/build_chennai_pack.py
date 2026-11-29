"""Builds packs/vertical/chennai-metro/ (the ticket flow for the real Chennai Metro network) from the ticketing pack and the dataset.

  python scripts/build_chennai_pack.py

flow.json, upsell.json, replies.json: copied from the ticketing pack (the flow is the same; only its id changes).
slots.json: the destination is now ALL 51 stations, with English, Tamil and Hindi names and the spellings people use.
catalog.json: single / return / make-it-a-return, priced per pair of stations by the engine from the OFFICIAL fare table (attrs.fare = "od"),
so the prices written here are only the minimum fare, used if a pair is unknown.
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "packs", "vertical", "ticketing")
DST = os.path.join(ROOT, "packs", "vertical", "chennai-metro")


def load(name):
    return json.load(open(os.path.join(SRC, name), encoding="utf8"))


def save(name, data):
    os.makedirs(DST, exist_ok=True)
    with open(os.path.join(DST, name), "w", encoding="utf8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def variants(en):
    """Spellings people say and write, beyond the official name."""
    out = {en.lower()}
    out.add(en.lower().replace("-", " "))
    out.add(en.lower().replace(".", "").replace("'", ""))
    out.add(en.lower() + " station")
    out.add(en.lower() + " metro")
    return out


def main():
    metro = json.load(open(os.path.join(DST, "dataset.json"), encoding="utf8"))

    flow = load("flow.json")
    flow["id"] = "chennai-metro"
    save("flow.json", flow)
    save("upsell.json", load("upsell.json"))
    replies = load("replies.json")
    replies["stations_shown"] = {
        "en": "Here are {count} stations. Tap one, or tell me where you are going.",
        "hi": "ये रहे {count} स्टेशन। एक छूएँ, या बताएँ कि कहाँ जाना है।",
        "hinglish": "Ye rahe {count} station. Ek tap kariye, ya batayiye kahan jana hai.",
        "ta": "இதோ {count} நிலையங்கள். ஒன்றைத் தட்டுங்கள், அல்லது எங்கே போகிறீர்கள் என்று சொல்லுங்கள்.",
        "thanglish": "Idho {count} station. Onnu tap pannunga, illa enga pogaporeenga nu sollunga.",
    }
    replies["extras_shown"] = {
        "en": "Here is what can go with your ticket.",
        "hi": "आपके टिकट के साथ ये जुड़ सकता है।",
        "hinglish": "Aapke ticket ke saath ye judd sakta hai.",
        "ta": "உங்கள் டிக்கெட்டுடன் இதைச் சேர்க்கலாம்.",
        "thanglish": "Ungal ticket-oda idhai serkalam.",
    }
    replies["not_open"] = {
        "en": "{label} is not open yet.",
        "hi": "{label} अभी खुला नहीं है।",
        "hinglish": "{label} abhi khula nahi hai.",
        "ta": "{label} இன்னும் திறக்கப்படவில்லை.",
        "thanglish": "{label} innum thirakkala.",
    }
    save("replies.json", replies)

    slots = load("slots.json")
    slots["pack"] = "chennai-metro"
    values = []
    for sid in metro["fare_order"]:
        st = metro["stations"][sid]
        aliases = set()
        for name in [st["name"], *st["aliases"]]:
            aliases |= variants(name)
        aliases |= {st["ta"], st["hi"], st["ta"] + " ஸ்டேஷன்", st["hi"] + " स्टेशन"}
        aliases.discard(st["name"].lower())
        values.append({
            "id": sid,
            "label": st["name"],
            "names": {"hi": st["hi"], "ta": st["ta"]},
            "aliases": sorted(a for a in aliases if a and a.lower() != st["name"].lower()),
        })
    # Stations still being built: understood by name, never taken as a destination (the engine says "not open yet"). No fares.
    for up in metro.get("upcoming", []):
        aliases = set()
        for name in [up["name"], *up["aliases"]]:
            aliases |= variants(name)
        values.append({
            "id": up["id"],
            "label": up["name"],
            "closed": True,
            "aliases": sorted(a for a in aliases if a and a.lower() != up["name"].lower()),
        })
    slots["slots"]["destination"]["values"] = values
    save("slots.json", slots)

    # One catalog row per OPEN station, so the stations can be listed, searched and chosen like anything else for sale. The price is the official fare
    # from the station this kiosk stands in, worked out at the time (platform.priceItem); the number saved here is the fare from Central.
    names = {"blue": "Blue Line", "green": "Green Line", "yellow": "Yellow Line"}
    station_items, seen = [], set()
    for line in ("blue", "green", "yellow"):
        for sid in metro["lines"][line]["stations"]:
            if sid in seen:
                continue
            seen.add(sid)
            st = metro["stations"][sid]
            from_central = metro["fares"][metro["fare_order"].index("central")][metro["fare_order"].index(sid)]
            station_items.append({
                "id": "to-" + sid,
                "label": "Ticket to " + st["name"],
                "price": max(from_central, 10),
                "attrs": {"kind": "station", "station": sid, "lines": ",".join(st["lines"]), "subtitle": " · ".join(names[x] for x in st["lines"]), "stock": True},
            })
    assert len(station_items) == len(metro["fare_order"]), (len(station_items), len(metro["fare_order"]))
    save("catalog.json", {
        "pack": "chennai-metro",
        "demo": True,
        "note": "Fares are the official CMRL single-journey fares (fare table updated 09/10/2026), worked out for each pair of stations by the engine from the dataset (dataset.json); the price written on each item is only the minimum fare, used if a pair is unknown. Payment is a demo and cannot take money. Return is two single fares. Each open station is also listed here as a ticket to that station (its price is the fare from the kiosk station, worked out at the time).",
        "currency": "INR",
        "items": [
            {"id": "single", "label": "Single journey", "price": 10, "attrs": {"kind": "fare", "validity": "Today, one way", "fare": "od", "fareMultiplier": 1}},
            {"id": "return", "label": "Return journey", "price": 20, "attrs": {"kind": "fare", "validity": "Today, both ways", "fare": "od", "fareMultiplier": 2}},
            {"id": "addon_return", "label": "Make it a return", "price": 10, "attrs": {"kind": "addon", "fare": "od", "fareMultiplier": 1}},
            *station_items,
        ],
    })
    print(f"wrote {DST}: {len(values)} stations ({len(metro.get('upcoming', []))} not open yet)")


if __name__ == "__main__":
    main()
