"""Builds packs/vertical/chennai-metro/dataset.json, the one data file behind the Chennai Metro ticket flow and the Gemini guide.

  python scripts/build_chennai_metro.py <Fare-Table.pdf>

VERIFIED from official CMRL documents (chennaimetrorail.org, fare table last updated 09/10/2026, timetable w.e.f. 24/11/2026):
  - the single-journey fare for every pair of the 51 stations (the matrix in Fare-Table.pdf, parsed and checked: symmetric, 10 on the diagonal)
  - first / last train and frequency per line
FROM Wikipedia (List of Chennai Metro stations, as read 2026-11-29): the order of the stations on each line, and the interchanges.
CURATED (verified: false): Tamil / Hindi spellings, the places near stations. Walking is described in words only, never in invented numbers.
Review the curated parts before a real deployment.
"""
import json
import os
import re
import sys

import pypdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chennai_upcoming  # noqa: E402  (stations not open yet: names only)

# the order of rows and columns in the official fare matrix
ORDER = [
    "airport", "meenambakkam", "nanganallur-road", "alandur", "guindy", "little-mount", "saidapet", "nandanam", "teynampet", "ag-dms",
    "thousand-lights", "lic", "government-estate", "central", "high-court", "mannadi", "washermanpet", "sir-theagaraya-college", "tondiarpet",
    "new-washermanpet", "tollgate", "kaladipet", "tiruvottriyur-theradi", "tiruvottriyur", "wimco-nagar", "wimco-nagar-depot",
    "st-thomas-mount", "ekkattuthangal", "ashok-nagar", "vadapalani", "arumbakkam", "cmbt", "koyambedu", "thirumangalam", "anna-nagar-tower",
    "anna-nagar-east", "shenoy-nagar", "pachaiyappas-college", "kilpauk", "nehru-park", "egmore",
    "porur-junction", "porur-bypass", "thelliyaragaram", "iyyapanthangal", "kattupakkam", "kumananchavadi", "karayanchavadi",
    "poonamallee-government-hospital", "poonamallee-bus-stand", "poonamallee-bypass",
]

# name (English, as people say it), Tamil, Hindi (curated)
NAMES = {
    "airport": ("Chennai International Airport", "சென்னை பன்னாட்டு விமான நிலையம்", "चेन्नई इंटरनेशनल एयरपोर्ट", ["Airport", "एयरपोर्ट", "ஏர்போர்ட்"]),
    "meenambakkam": ("Meenambakkam", "மீனம்பாக்கம்", "मीनमबक्कम", []),
    "nanganallur-road": ("Nanganallur Road", "நங்கநல்லூர் சாலை", "नंगनल्लूर रोड", ["OTA", "OTA Nanganallur Road"]),
    "alandur": ("Arignar Anna Alandur", "ஆலந்தூர்", "आलंदूर", ["Alandur"]),
    "guindy": ("Guindy", "கிண்டி", "गिंडी", []),
    "little-mount": ("Little Mount", "சின்னமலை", "लिटिल माउंट", []),
    "saidapet": ("Saidapet", "சைதாப்பேட்டை", "सैदापेट", []),
    "nandanam": ("Nandanam", "நந்தனம்", "नंदनम", []),
    "teynampet": ("Teynampet", "தேனாம்பேட்டை", "तेयनामपेट", []),
    "ag-dms": ("AG-DMS", "ஏ.ஜி.-டி.எம்.எஸ்", "ए जी डी एम एस", ["AGDMS", "DMS"]),
    "thousand-lights": ("Thousand Lights", "ஆயிரம் விளக்கு", "थाउजेंड लाइट्स", []),
    "lic": ("LIC", "எல்.ஐ.சி", "एलआईसी", []),
    "government-estate": ("Government Estate", "அரசினர் தோட்டம்", "गवर्नमेंट एस्टेट", ["Omandurar"]),
    "central": ("Chennai Central", "சென்ட்ரல்", "सेंट्रल", ["Central", "MGR Central", "Puratchi Thalaivar Dr. M.G. Ramachandran Central"]),
    "high-court": ("High Court", "உயர் நீதிமன்றம்", "हाई कोर्ट", ["Highcourt"]),
    "mannadi": ("Mannadi", "மண்ணடி", "मन्नाडी", []),
    "washermanpet": ("Washermanpet", "வண்ணாரப்பேட்டை", "वाशरमनपेट", ["Washermenpet"]),
    "sir-theagaraya-college": ("Sir Theagaraya College", "சர் தியாகராயா கல்லூரி", "सर थियागराया कॉलेज", ["Theagaraya College", "Thyagaraya College"]),
    "tondiarpet": ("Tondiarpet", "தண்டையார்பேட்டை", "तोंडियारपेट", []),
    "new-washermanpet": ("New Washermanpet", "புது வண்ணாரப்பேட்டை", "न्यू वाशरमनपेट", ["New Washermenpet"]),
    "tollgate": ("Tollgate", "டோல்கேட்", "टोलगेट", []),
    "kaladipet": ("Kaladipet", "கலாடிப்பேட்டை", "कलाडीपेट", []),
    "tiruvottriyur-theradi": ("Tiruvottriyur Theradi", "திருவொற்றியூர் தேரடி", "तिरुवोट्टियूर थेराडी", ["Thiruvotriyur Theradi"]),
    "tiruvottriyur": ("Tiruvottriyur", "திருவொற்றியூர்", "तिरुवोट्टियूर", ["Thiruvotriyur"]),
    "wimco-nagar": ("Wimco Nagar", "விம்கோ நகர்", "विम्को नगर", []),
    "wimco-nagar-depot": ("Wimco Nagar Depot", "விம்கோ நகர் டிப்போ", "विम्को नगर डिपो", []),
    "st-thomas-mount": ("St. Thomas Mount", "பரங்கிமலை", "सेंट थॉमस माउंट", ["Parangimalai"]),
    "ekkattuthangal": ("Ekkattuthangal", "எக்காட்டுத்தாங்கல்", "एक्काटुतांगल", []),
    "ashok-nagar": ("Ashok Nagar", "அசோக் நகர்", "अशोक नगर", []),
    "vadapalani": ("Vadapalani", "வடபழனி", "वडापलनी", []),
    "arumbakkam": ("Arumbakkam", "அரும்பாக்கம்", "अरुंबक्कम", []),
    "cmbt": ("CMBT", "சி.எம்.பி.டி", "सीएमबीटी", ["Puratchi Thalaivi Dr. J. Jayalalithaa CMBT", "Bus Terminus"]),
    "koyambedu": ("Koyambedu", "கோயம்பேடு", "कोयम्बेडु", []),
    "thirumangalam": ("Thirumangalam", "திருமங்கலம்", "तिरुमंगलम", []),
    "anna-nagar-tower": ("Anna Nagar Tower", "அண்ணா நகர் டவர்", "अन्ना नगर टावर", []),
    "anna-nagar-east": ("Anna Nagar East", "அண்ணா நகர் கிழக்கு", "अन्ना नगर ईस्ट", []),
    "shenoy-nagar": ("Shenoy Nagar", "ஷெனாய் நகர்", "शेनॉय नगर", []),
    "pachaiyappas-college": ("Pachaiyappa's College", "பச்சையப்பன் கல்லூரி", "पचैयप्पा कॉलेज", ["Pachiappas College"]),
    "kilpauk": ("Kilpauk Medical College", "கீழ்ப்பாக்கம் மருத்துவக் கல்லூரி", "किलपॉक मेडिकल कॉलेज", ["Kilpauk"]),
    "nehru-park": ("Nehru Park", "நேரு பூங்கா", "नेहरू पार्क", []),
    "egmore": ("Egmore", "எழும்பூர்", "एग्मोर", ["Egg More", "Eggmore"]),  # "egg more": how Chrome hears Egmore
    "porur-junction": ("Porur Junction", "போரூர் சந்திப்பு", "पोरूर जंक्शन", ["Porur"]),
    "porur-bypass": ("Porur Bypass", "போரூர் புறவழிச்சாலை", "पोरूर बाइपास", []),
    "thelliyaragaram": ("Thelliyaragaram", "தெள்ளியரகரம்", "तेल्लियारगरम", []),
    "iyyapanthangal": ("Iyyapanthangal", "ஐயப்பன்தாங்கல்", "अय्यप्पनथांगल", []),
    "kattupakkam": ("Kattupakkam", "காட்டுப்பாக்கம்", "कट्टुपक्कम", []),
    "kumananchavadi": ("Kumananchavadi", "குமணன்சாவடி", "कुमणंचावडी", []),
    "karayanchavadi": ("Karayanchavadi", "கரையான்சாவடி", "करयंचावडी", []),
    "poonamallee-government-hospital": ("Poonamallee Government Hospital", "பூந்தமல்லி அரசு மருத்துவமனை", "पूनमल्ली गवर्नमेंट हॉस्पिटल", []),
    "poonamallee-bus-stand": ("Poonamallee Bus Stand", "பூந்தமல்லி பேருந்து நிலையம்", "पूनमल्ली बस स्टैंड", []),
    "poonamallee-bypass": ("Poonamallee Bypass", "பூந்தமல்லி புறவழிச்சாலை", "पूनमल्ली बाइपास", ["Poonamallee"]),
}

# station order on each line (Wikipedia), north to south / start to end
LINES = {
    "blue": {"name": "Blue Line", "towards": {"forward": "Chennai International Airport", "back": "Wimco Nagar Depot"}, "stations": [
        "wimco-nagar-depot", "wimco-nagar", "tiruvottriyur", "tiruvottriyur-theradi", "kaladipet", "tollgate", "new-washermanpet", "tondiarpet",
        "sir-theagaraya-college", "washermanpet", "mannadi", "high-court", "central", "government-estate", "lic", "thousand-lights", "ag-dms",
        "teynampet", "nandanam", "saidapet", "little-mount", "guindy", "alandur", "nanganallur-road", "meenambakkam", "airport"]},
    "green": {"name": "Green Line", "towards": {"forward": "St. Thomas Mount", "back": "Chennai Central"}, "stations": [
        "central", "egmore", "nehru-park", "kilpauk", "pachaiyappas-college", "shenoy-nagar", "anna-nagar-east", "anna-nagar-tower", "thirumangalam",
        "koyambedu", "cmbt", "arumbakkam", "vadapalani", "ashok-nagar", "ekkattuthangal", "alandur", "st-thomas-mount"]},
    "yellow": {"name": "Yellow Line", "towards": {"forward": "Poonamallee Bypass", "back": "Vadapalani"}, "stations": [
        "vadapalani", "porur-junction", "porur-bypass", "thelliyaragaram", "iyyapanthangal", "kattupakkam", "kumananchavadi", "karayanchavadi",
        "poonamallee-government-hospital", "poonamallee-bus-stand", "poonamallee-bypass"]},
}

# official timetable (CMRL, w.e.f. 24.11.2026): weekday peak 0800-1100 and 1700-2000 at the stated headway
HOURS = {
    "blue": {"first": "05:00", "last": "23:00", "headway_peak_min": 6, "headway_offpeak_min": 7},
    "green": {"first": "05:00", "last": "23:00", "headway_peak_min": 12, "headway_offpeak_min": 14},
    "yellow": {"first": "07:00", "last": "21:00", "headway_peak_min": 15, "headway_offpeak_min": 15},
}

# CURATED places near stations. verified=false unless a public page states it. Walking is in words: short (a few minutes), medium (about a
# quarter of an hour, an auto helps), long (take an auto or a bus). interests: what a visitor might ask for.
PLACES = [
    ("govt-museum", "egmore", "short", ["museum", "history", "culture", "kids"], ("Government Museum, Egmore", "அரசு அருங்காட்சியகம், எழும்பூர்", "गवर्नमेंट म्यूज़ियम, एग्मोर"), False),
    ("connemara-library", "egmore", "short", ["library", "books", "history"], ("Connemara Public Library", "கன்னிமாரா பொது நூலகம்", "कोनेमारा पब्लिक लाइब्रेरी"), False),
    ("egmore-railway", "egmore", "short", ["train", "railway"], ("Chennai Egmore railway station", "சென்னை எழும்பூர் ரயில் நிலையம்", "चेन्नई एग्मोर रेलवे स्टेशन"), True),
    ("central-railway", "central", "short", ["train", "railway"], ("Chennai Central railway station", "சென்னை சென்ட்ரல் ரயில் நிலையம்", "चेन्नई सेंट्रल रेलवे स्टेशन"), True),
    ("ripon-building", "central", "short", ["history", "architecture", "sightseeing"], ("Ripon Building", "ரிப்பன் மாளிகை", "रिपन बिल्डिंग"), True),
    ("victoria-hall", "central", "short", ["history", "architecture", "sightseeing"], ("Victoria Public Hall", "விக்டோரியா பொது அரங்கம்", "विक्टोरिया पब्लिक हॉल"), True),
    ("govt-general-hospital", "central", "short", ["hospital", "medical"], ("Rajiv Gandhi Government General Hospital", "ராஜீவ் காந்தி அரசு பொது மருத்துவமனை", "राजीव गांधी गवर्नमेंट जनरल हॉस्पिटल"), True),
    ("fort-st-george", "high-court", "medium", ["history", "fort", "museum", "sightseeing", "culture"], ("Fort St. George and its museum", "புனித ஜார்ஜ் கோட்டை", "फोर्ट सेंट जॉर्ज"), False),
    ("madras-high-court", "high-court", "short", ["court", "architecture", "sightseeing"], ("Madras High Court", "சென்னை உயர் நீதிமன்றம்", "मद्रास हाई कोर्ट"), True),
    ("marina-beach", "government-estate", "long", ["beach", "sea", "sightseeing", "evening", "food", "kids"], ("Marina Beach", "மெரினா கடற்கரை", "मरीना बीच"), False),
    ("chepauk-stadium", "government-estate", "medium", ["cricket", "sports", "stadium"], ("M. A. Chidambaram (Chepauk) Stadium", "எம். ஏ. சிதம்பரம் (சேப்பாக்கம்) அரங்கம்", "एम ए चिदंबरम (चेपॉक) स्टेडियम"), False),
    ("thousand-lights-mosque", "thousand-lights", "short", ["mosque", "religion", "architecture"], ("Thousand Lights Mosque", "ஆயிரம் விளக்கு பள்ளிவாசல்", "थाउजेंड लाइट्स मस्जिद"), True),
    ("express-avenue", "thousand-lights", "medium", ["mall", "shopping", "food", "cinema"], ("Express Avenue mall", "எக்ஸ்பிரஸ் அவென்யூ மால்", "एक्सप्रेस एवेन्यू मॉल"), False),
    ("spencer-plaza", "lic", "medium", ["mall", "shopping"], ("Spencer Plaza", "ஸ்பென்சர் பிளாசா", "स्पेंसर प्लाज़ा"), False),
    ("t-nagar-shopping", "nandanam", "long", ["shopping", "market", "clothes", "jewellery", "food"], ("T. Nagar shopping area", "தி. நகர் கடை வீதி", "टी नगर शॉपिंग एरिया"), False),
    ("little-mount-church", "little-mount", "medium", ["church", "religion", "history", "culture"], ("Little Mount Shrine", "சின்னமலை தேவாலயம்", "लिटिल माउंट श्राइन"), False),
    ("guindy-national-park", "guindy", "medium", ["park", "nature", "animals", "kids", "snake park"], ("Guindy National Park and Snake Park", "கிண்டி தேசிய பூங்கா", "गिंडी नेशनल पार्क"), False),
    ("anna-university", "guindy", "medium", ["university", "college", "study"], ("Anna University (Guindy campus)", "அண்ணா பல்கலைக்கழகம்", "अन्ना यूनिवर्सिटी"), False),
    ("alandur-interchange", "alandur", "short", ["transfer", "interchange"], ("the Blue and Green line interchange for the Airport", "நீலம் மற்றும் பச்சை வழித்தட மாற்று நிலையம்", "ब्लू और ग्रीन लाइन इंटरचेंज"), True),
    ("st-thomas-mount-shrine", "st-thomas-mount", "medium", ["church", "religion", "history", "hill", "view"], ("St. Thomas Mount shrine", "பரங்கிமலை புனித தோமையார் ஆலயம்", "सेंट थॉमस माउंट श्राइन"), False),
    ("vadapalani-temple", "vadapalani", "short", ["temple", "religion", "culture", "murugan"], ("Vadapalani Murugan Temple", "வடபழனி முருகன் கோயில்", "वडापलनी मुरुगन मंदिर"), False),
    ("forum-vijaya-mall", "vadapalani", "short", ["mall", "shopping", "food", "cinema"], ("Forum Vijaya Mall", "ஃபோரம் விஜயா மால்", "फोरम विजया मॉल"), True),
    ("koyambedu-market", "koyambedu", "medium", ["market", "vegetables", "bus"], ("Koyambedu Market", "கோயம்பேடு சந்தை", "कोयम्बेडु मार्केट"), True),
    ("kurungaleeswarar-temple", "koyambedu", "medium", ["temple", "religion", "culture"], ("Kurungaleeswarar Temple", "குறுங்காலீஸ்வரர் கோயில்", "कुरुंगालीश्वरर मंदिर"), True),
    ("cmbt-bus", "cmbt", "short", ["bus", "outstation", "bus terminus"], ("Chennai Mofussil Bus Terminus (CMBT)", "சென்னை புறநகர் பேருந்து நிலையம்", "चेन्नई मोफ्यूसिल बस टर्मिनस"), True),
    ("anna-nagar-tower-park", "anna-nagar-tower", "short", ["park", "garden", "kids", "evening", "walk"], ("Anna Nagar Tower Park", "அண்ணா நகர் டவர் பூங்கா", "अन्ना नगर टावर पार्क"), False),
    ("airport-terminals", "airport", "short", ["airport", "flight"], ("Chennai International Airport terminals", "சென்னை விமான நிலைய முனையங்கள்", "चेन्नई एयरपोर्ट टर्मिनल"), True),
    ("kilpauk-hospital", "kilpauk", "short", ["hospital", "medical"], ("Kilpauk Medical College Hospital", "கீழ்ப்பாக்கம் மருத்துவக் கல்லூரி மருத்துவமனை", "किलपॉक मेडिकल कॉलेज हॉस्पिटल"), True),
    ("washermanpet-railway", "washermanpet", "short", ["train", "railway"], ("Washermanpet railway station", "வண்ணாரப்பேட்டை ரயில் நிலையம்", "वाशरमनपेट रेलवे स्टेशन"), True),
]


def parse_fares(pdf_path):
    text = pypdf.PdfReader(pdf_path).pages[0].extract_text()
    nums = [int(x) for x in re.findall(r"(?<![\w.])(?:10|20|30|40|50|60)(?![\w.])", text)]
    n = len(ORDER)
    assert len(nums) == n * n, f"expected {n * n} fares, found {len(nums)}"
    m = [nums[i * n:(i + 1) * n] for i in range(n)]
    assert all(m[i][j] == m[j][i] for i in range(n) for j in range(n)), "fare matrix is not symmetric: the parse is wrong"
    assert all(m[i][i] == 10 for i in range(n)), "diagonal should be the minimum fare"
    ix = {s: i for i, s in enumerate(ORDER)}
    # neighbours on a line cost the minimum, and the airport is far from the northern end: cheap sanity checks on the row/column order
    assert m[ix["central"]][ix["egmore"]] == 10 and m[ix["airport"]][ix["wimco-nagar-depot"]] == 50 and m[ix["alandur"]][ix["guindy"]] == 10
    return m


def main():
    fares = parse_fares(sys.argv[1])
    for line in LINES.values():
        for s in line["stations"]:
            assert s in NAMES, s
    stations = {}
    for sid in ORDER:
        en, ta, hi, alt = NAMES[sid]
        stations[sid] = {"id": sid, "name": en, "ta": ta, "hi": hi, "aliases": alt, "lines": [k for k, v in LINES.items() if sid in v["stations"]]}
    data = {
        "_about": "Generated by scripts/build_chennai_metro.py. fares and hours: official CMRL documents (verified). station order and interchanges: Wikipedia. names in Tamil / Hindi and places: curated, verified=false unless stated; review before deployment.",
        "network": {"operator": "Chennai Metro Rail Limited", "fare_table_updated": "2026-10-09", "timetable_effective": "2026-11-24", "upcoming_note": "Not open yet: names and lines only, from Wikipedia (2026-11-29). No fares, no timetable, no opening dates."},
        "lines": {k: {**v, "hours": HOURS[k]} for k, v in LINES.items()},
        "interchanges": {"central": ["blue", "green"], "alandur": ["blue", "green"], "vadapalani": ["green", "yellow"]},
        "stations": stations,
        "upcoming": chennai_upcoming.build(),
        "fare_order": ORDER,
        "fares": fares,
        "places": [
            {"id": pid, "station": st, "walk": walk, "interests": it, "name": {"en": n[0], "ta": n[1], "hi": n[2]}, "verified": v}
            for pid, st, walk, it, n, v in PLACES
        ],
    }
    out = "packs/vertical/chennai-metro/dataset.json"
    with open(out, "w", encoding="utf8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"wrote {out}: {len(stations)} stations, {len(PLACES)} places, fares {len(fares)}x{len(fares)}")


if __name__ == "__main__":
    main()
