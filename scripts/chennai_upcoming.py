"""Chennai Metro stations that are NOT open yet (Phase 2: Yellow Line extension, Purple Line, Red Line).

They are in the data so the kiosk understands the name and says honestly that the station is not open yet, instead of not knowing it or, worse,
selling a ticket to it. They have no fares, no timetable and no opening dates (the sources disagree on dates). Source: the Wikipedia pages of
Lines 3, 4 and 5 (community-edited; station names and order only), read on 2026-11-29. Stations that are already open (Thousand Lights, Nandanam,
Kilpauk, Thirumangalam, Koyambedu, Alandur, St. Thomas Mount, Vadapalani) are in the main list and are not repeated here. The proposed Red Line
branch to Pattabiram (names "to be confirmed") and the planned Yellow Line stations beyond Poonamallee Bypass are left out.

Run `python scripts/chennai_upcoming.py` to write the list into packs/vertical/chennai-metro/dataset.json (build_chennai_metro.py does the same).
"""
import json
import os
import re
import sys

# (name, lines it will be on). Order follows each line from the north or west; a station on two lines is listed once.
Y, P, R = "yellow", "purple", "red"
UPCOMING = [
    # Yellow Line, Vadapalani to Lighthouse, and the six stations between Vadapalani and Porur that trains pass without stopping today
    ("Lighthouse", [Y]), ("Kutchery Road", [Y]), ("Thirumayilai", [Y, P]), ("Alwarpet", [Y]), ("Bharathidasan Road", [Y]), ("Boat Club", [Y]),
    ("Panagal Park", [Y]), ("Kodambakkam", [Y]), ("Kodambakkam Powerhouse", [Y]),
    ("Saligramam", [Y]), ("Virugambakkam South", [Y]), ("Alwarthirunagar", [Y, R]), ("Valasaravakkam", [Y, R]), ("Karambakkam", [Y, R]), ("Alapakkam", [Y, R]),
    # Purple Line, Madhavaram Milk Colony to SIPCOT 2
    ("Madhavaram Milk Colony", [P, R]), ("Madhavaram High Road", [P]), ("Moolakadai", [P]), ("Sembiyum", [P]), ("Perambur Market", [P]), ("Perambur", [P]),
    ("Ayanavaram", [P]), ("Otteri", [P]), ("Pattalam", [P]), ("Perambur Barracks Road", [P]), ("Purasaiwakkam", [P]), ("Kellys", [P]),
    ("Chetpet", [P]), ("Sterling Road", [P]), ("Nungambakkam", [P]), ("Anna Flyover", [P]), ("Royapettah", [P]), ("Dr. Radhakrishnan Salai", [P]),
    ("Mandaveli", [P]), ("Greenways Road", [P]), ("Adyar Junction", [P]), ("Adyar Depot", [P]), ("Indira Nagar", [P]), ("Thiruvanmiyur", [P]),
    ("Tharamani", [P]), ("Nehru Nagar", [P]), ("Kandanchavadi", [P]), ("Perungudi", [P]), ("Thoraipakkam", [P]), ("Mettukuppam", [P]),
    ("PTC Colony", [P]), ("Okkiyampet", [P]), ("Karapakkam", [P]), ("Okkiyam Thoraipakkam", [P]), ("Sholinganallur", [P, R]),
    ("Sholinganallur Lake I", [P]), ("Sholinganallur Lake II", [P]), ("Semmancheri Depot", [P]), ("Semmancheri I", [P]), ("Semmancheri II", [P]),
    ("Gandhi Nagar", [P]), ("Navallur", [P]), ("Siruseri", [P]), ("SIPCOT 1", [P]), ("SIPCOT 2", [P]),
    # Red Line, Madhavaram Milk Colony to Sholinganallur
    ("Madhavaram Depot", [R]), ("Assisi Nagar", [R]), ("Manjambakkam", [R]), ("Velmurugan Nagar", [R]), ("Madhavaram Bus Terminus", [R]),
    ("Shastri Nagar", [R]), ("Retteri Junction", [R]), ("Kolathur Junction", [R]), ("Srinivasa Nagar", [R]), ("Villivakkam", [R]),
    ("Villivakkam Bus Terminus", [R]), ("Villivakkam CTH Road", [R]), ("Anna Nagar West", [R]), ("Anna Nagar KV", [R]), ("Koyambedu Market", [R]),
    ("Natesan Nagar", [R]), ("Virugambakkam", [R]), ("Mugalivakkam", [R]), ("Ramapuram", [R]), ("Manapakkam", [R]), ("Chennai Trade Centre", [R]),
    ("Butt Road", [R]), ("Adambakkam", [R]), ("Vanuvampet", [R]), ("Ullagaram", [R]), ("Madipakkam", [R]), ("Kilkattalai", [R]), ("Echangadu", [R]),
    ("Kovilambakkam", [R]), ("Vellakkal", [R]), ("Medavakkam I", [R]), ("Medavakkam II", [R]), ("Perumbakkam", [R]), ("Classical Tamil Institute", [R]),
    ("Elcot", [R]),
]
# other spellings people use (the names above are matched too, with and without "station")
ALIASES = {
    "Alapakkam": ["alapakkam junction"],
    "Indira Nagar": ["indira-nagar", "indiranagar"],
    "Thirumayilai": ["mylapore"],
    "Mandaveli": ["mandaiveli"],
    "Tharamani": ["taramani"],
    "Kellys": ["kelly's", "kellys junction"],
    "Shastri Nagar": ["sastri nagar"],
    "Medavakkam I": ["medavakkam 1"],
    "Medavakkam II": ["medavakkam 2"],
    "Sholinganallur Lake I": ["sholinganallur lake 1"],
    "Sholinganallur Lake II": ["sholinganallur lake 2"],
    "Semmancheri I": ["semmancheri 1"],
    "Semmancheri II": ["semmancheri 2"],
    "Okkiyampet": ["okkiyam pettai"],
    "Madhavaram Milk Colony": ["madhavaram"],
    "Villivakkam": ["villivakam"],
    "Lighthouse": ["light house"],
}


def sid(name: str) -> str:
    return "x-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")  # "x-" marks a station that is not open: no fares, no timetable


def build() -> list:
    out = []
    seen = set()
    for name, lines in UPCOMING:
        i = sid(name)
        assert i not in seen, name
        seen.add(i)
        out.append({"id": i, "name": name, "lines": lines, "aliases": ALIASES.get(name, [])})
    return out


if __name__ == "__main__":
    path = os.path.join(os.path.dirname(__file__), "..", "packs", "vertical", "chennai-metro", "dataset.json")
    data = json.load(open(path, encoding="utf8"))
    data["upcoming"] = build()
    data["network"]["upcoming_note"] = "Not open yet: names and lines only, from Wikipedia (2026-11-29). No fares, no timetable, no opening dates."
    with open(path, "w", encoding="utf8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"wrote {len(data['upcoming'])} upcoming stations into the dataset", file=sys.stderr)
