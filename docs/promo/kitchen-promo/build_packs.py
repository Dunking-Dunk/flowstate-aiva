"""Make a COPY of the repo's packs with gas stoves added, for the kitchen promo only. The repo's own packs are not touched.

    python build_packs.py WORK_DIR

Writes WORK_DIR/packs (the copy), WORK_DIR/tenant.config.json (home-appliances active, English) and WORK_DIR/data (empty), and puts the stove
pictures in apps/web/public/products/kitchen-promo/ (new files; the kiosk can only serve pictures from its public folder).
All brands, models and prices are invented demo data, like the rest of the pack.
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PICS = ROOT / "apps" / "web" / "public" / "products" / "kitchen-promo"

STOVES = [
    # id, label, price, burners, top, ignition, warranty, good_for, extra point
    ("stove-hearth-2", "Hearth 2 burner steel stove", 2790, 2, "steel top", "manual", 1, "A small family or a first kitchen", "stainless steel top, wipes clean"),
    ("stove-hearth-3", "Hearth 3 burner glass top stove", 4490, 3, "glass top", "auto", 2, "Cooking for four or five people", "toughened glass top, one-click auto ignition"),
    ("stove-orbit-4", "Orbit 4 burner glass top stove", 7490, 4, "glass top", "auto", 2, "A big family or festival cooking", "four brass burners, toughened glass top, auto ignition"),
]


def stove_svg(burners: int, glass: bool) -> str:
    top = "#1f2937" if glass else "#cbd5e1"
    rim = "#0f172a" if glass else "#94a3b8"
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">',
             '<ellipse cx="200" cy="350" rx="165" ry="12" fill="#e2e8f0"/>',
             f'<path d="M45 200 L355 200 L372 320 L28 320 Z" fill="{top}" stroke="{rim}" stroke-width="5"/>',
             f'<rect x="28" y="318" width="344" height="22" rx="6" fill="{rim}"/>']
    xs = {2: [130, 270], 3: [105, 200, 295], 4: [120, 280, 120, 280]}[burners]
    for i, x in enumerate(xs):
        y = 240 if burners < 4 or i < 2 else 285
        if burners == 4 and i < 2:
            y = 240
        parts.append(f'<circle cx="{x}" cy="{y}" r="26" fill="#475569" stroke="#e2e8f0" stroke-width="4"/>'
                     f'<circle cx="{x}" cy="{y}" r="11" fill="#f59e0b"/>')
        parts.append(f'<circle cx="{x}" cy="{y}" r="4" fill="#fff"/>')
    for i in range(burners):
        x = 85 + i * (230 / max(burners - 1, 1))
        parts.append(f'<circle cx="{x:.0f}" cy="330" r="9" fill="#e5e7eb" stroke="#475569" stroke-width="3"/>')
    parts.append("</svg>")
    return "\n".join(parts)


def main(work: Path) -> None:
    src = ROOT / "packs"
    dst = work / "packs"
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)
    vert = dst / "vertical" / "home-appliances"

    have = json.loads((vert / "catalog.json").read_text(encoding="utf-8"))["items"]
    if not any(it["id"] == STOVES[0][0] for it in have):  # the repo's pack has stoves of its own now
        PICS.mkdir(parents=True, exist_ok=True)
        cat_path = vert / "catalog.json"
        cat = json.loads(cat_path.read_text(encoding="utf-8"))
        items = cat["items"]
        at = next(i for i, it in enumerate(items) if it["id"].startswith("fridge"))  # the stoves go after the mixers
        new = []
        for sid, label, price, burners, top, ign, warranty, good_for, extra in STOVES:
            (PICS / f"{sid}.svg").write_text(stove_svg(burners, "glass" in top), encoding="utf-8")
            new.append({
                "id": sid, "label": label, "price": price,
                "attrs": {
                    "kind": "appliance", "category": "stove", "brand": label.split()[0],
                    "summary": f"{burners} burners · {top}" + (" · auto ignition" if ign == "auto" else ""),
                    "warranty_years": warranty, "stock": True, "burners": burners, "ignition": ign,
                    "picture": f"/products/kitchen-promo/{sid}.svg", "good_for": good_for,
                    "points": f"{burners} burners | {extra} | {warranty}-year warranty",
                    "description": f"A {burners} burner gas stove from {label.split()[0]} with a {top}, {ign} ignition.",
                },
            })
        items[at:at] = new
        items.append({"id": "addon_hose", "label": "Gas hose and lighter set", "price": 399, "attrs": {"kind": "addon"}})
        cat_path.write_text(json.dumps(cat, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        slots_path = vert / "slots.json"
        slots = json.loads(slots_path.read_text(encoding="utf-8"))
        vals = slots["slots"]["category"]["values"]
        vals.insert(2, {
            "id": "stove", "label": "Gas stove",
            "names": {"hi": "गैस स्टोव", "hinglish": "Gas stove", "ta": "கேஸ் அட்டுல்", "thanglish": "Gas stove"},
            "aliases": ["stove", "stoves", "gas stove", "gas stoves", "cooktop", "cook top", "hob", "burner", "burners", "gas burner",
                        "गैस स्टोव", "स्टोव", "கேஸ் அட்டுல்"],
        })
        slots_path.write_text(json.dumps(slots, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        up_path = vert / "upsell.json"
        up = json.loads(up_path.read_text(encoding="utf-8"))
        up["offers"].append({"item": "addon_hose", "perUnit": False, "when": {"chosen": [s[0] for s in STOVES]}})
        up_path.write_text(json.dumps(up, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        pk_path = vert / "pack.json"
        pk = json.loads(pk_path.read_text(encoding="utf-8"))
        pk["place"] = pk["place"].replace("mixer grinders,", "mixer grinders, gas stoves,")
        pk_path.write_text(json.dumps(pk, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    tc = json.loads((ROOT / "tenant.config.json").read_text(encoding="utf-8"))
    tc["activePack"] = "home-appliances"
    tc["livePack"] = "home-appliances"
    tc["languages"] = ["en", "hinglish", "hi"]
    tc["handsFree"] = False
    tc["saveConversations"] = False
    (work / "tenant.config.json").write_text(json.dumps(tc, indent=2) + "\n", encoding="utf-8")
    (work / "data").mkdir(exist_ok=True)
    print("packs copy:", dst)
    print("stove pictures:", PICS)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
