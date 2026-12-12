"""What the calibration log says: how often the judge was right (by the labels you gave in the kiosk's judge view), where it was wrong, and which voice and
loudness limits would have been best on those sentences.   python tools/calibrate.py [folder=data/calibration]

The kiosk's buttons say who it really was ("me" / "not me"). Older labels said "right" / "wrong" about the judge: a sentence then was the customer's when the judge acted and you said right, or ignored it and you said wrong. Only labelled sentences count."""
import glob
import json
import os
import sys


def load(folder: str) -> list[dict]:
    sentences: dict[tuple, dict] = {}
    labels: dict[tuple, bool] = {}
    for path in sorted(glob.glob(os.path.join(folder, "*.jsonl"))):
        for line in open(path, encoding="utf-8"):
            try:
                r = json.loads(line)
            except ValueError:
                continue
            key = (r.get("session"), r.get("n"))
            if r.get("type") == "sentence":
                sentences[key] = r
            elif r.get("type") == "label":
                labels[key] = ("customer", bool(r["customer"])) if "customer" in r else ("ok", bool(r.get("ok")))
    out = []
    for key, r in sentences.items():
        if key in labels:
            acted = r["action"] in ("acted", "new_customer")
            kind, value = labels[key]
            if kind == "customer":  # who it really was
                r["was_customer"], r["right"] = value, value == acted
            else:  # "the judge was right / wrong"
                r["was_customer"], r["right"] = (acted if value else not acted), value
            out.append(r)
    return out


def best_cut(rows: list[dict], key: str) -> tuple[float, int] | None:
    """The limit on `key` that classes the most sentences correctly (at or above it = the customer's)."""
    values = sorted({round(r[key], 3) for r in rows if isinstance(r.get(key), (int, float))})
    if len(values) < 2:
        return None
    pool = [r for r in rows if isinstance(r.get(key), (int, float))]
    best = (0.0, -1)
    for lo, hi in zip(values, values[1:]):
        cut = round((lo + hi) / 2, 3)
        ok = sum((r[key] >= cut) == r["was_customer"] for r in pool)
        if ok > best[1]:
            best = (cut, ok)
    return best


def main() -> None:
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "data", "calibration")
    rows = load(folder)
    if not rows:
        sys.exit(f"no labelled sentences in {folder}: use the kiosk with ?camera=1&judge=1 and press right / wrong under each decision")
    right = sum(r["right"] for r in rows)
    print(f"{len(rows)} labelled sentences: the judge was right {right} times ({100 * right // len(rows)} %)\n")
    for action in ("acted", "ignored", "repeat", "confirm", "new_customer"):
        part = [r for r in rows if r["action"] == action]
        if part:
            print(f"  {action:13} {sum(r['right'] for r in part):3}/{len(part):3} right")
    wrong = [r for r in rows if not r["right"]]
    if wrong:
        print("\nWrong decisions (the numbers it decided on):")
        for r in wrong:
            people = ", ".join(f"{p['id']}{'*' if p['talking'] else ''}{'^' if p['facing'] else ''}(moves {p['moves']})" for p in r.get("people", []))
            ratio = "" if not (r.get("level") and r.get("orderer_level")) else f" level x{r['level'] / r['orderer_level']:.2f}"
            print(f"  [{r['action']}] {r['why']} | voice {r.get('voice')} best {r.get('best_score')} rival {r.get('rival')}{ratio} frames {r.get('frames')} | {people} | {r.get('words', '')!r}")
        print("  (* lips moving, ^ facing the screen)")
    for r in rows:
        r["level_ratio"] = (r["level"] / r["orderer_level"]) if r.get("level") and r.get("orderer_level") else None
    print("\nBest limits on these sentences (at or above = the customer's):")
    for key, label in (("voice", "voice score against the orderer"), ("level_ratio", "loudness against the orderer's usual")):
        cut = best_cut(rows, key)
        if cut:
            n = sum(isinstance(r.get(key), (int, float)) for r in rows)
            print(f"  {label}: {cut[0]} ({cut[1]}/{n} classed correctly)")
    print("\nCompare with speaker.py: MATCH 0.5, MIXED_MATCH 0.33, STILL_ROUGH 0.45, LEVEL_RATIO 0.45. Change them only when 30 or more labelled sentences agree.")


main()
