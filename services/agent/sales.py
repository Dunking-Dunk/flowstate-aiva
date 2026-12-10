"""The sales agent's facts. As with the metro guide, everything a customer is told as FACT is built here from the store's catalog (name,
price, size, panel, refresh rate, sound): the language model only picks WHICH TVs suit what the customer said (ids from the in-stock
list) and which details matter to them (from a fixed list), then, afterwards, may say the finished sentences more warmly under the
phrasing guard, which keeps every number and name.
"""
from __future__ import annotations

import re

from role import Role

FOCUS = ("size", "panel", "hz", "sound_w", "os", "brand")  # the details a recommendation may point at: facts only, no claims
DEFAULT_FOCUS = ("size", "panel", "hz")
SELLABLE = ("tv", "appliance")  # the item kinds the screen-driving assistant sells; cafe and cinema items have priced choices (size, milk) it cannot take yet
_NOT_DETAILS = ("kind", "stock", "summary", "picture", "points", "description")  # the long text is fetched for one product at a time (shopper.product_details)

# "{v}" is filled from the catalog. Words only: the numbers and names are the catalog's.
ATTR = {
    "en": {"size": "{v}-inch", "panel": "{v} panel", "hz": "{v} Hz refresh rate", "sound_w": "{v} watt sound", "os": "{v}", "brand": "by {v}"},
    "hi": {"size": "{v} इंच", "panel": "{v} पैनल", "hz": "{v} Hz रिफ्रेश रेट", "sound_w": "{v} वॉट साउंड", "os": "{v}", "brand": "{v} का"},
    "ta": {"size": "{v} இன்ச்", "panel": "{v} பேனல்", "hz": "{v} Hz ரிஃப்ரெஷ் ரேட்", "sound_w": "{v} வாட் ஒலி", "os": "{v}", "brand": "{v} நிறுவனத்தின்"},
}
T = {
    "en": {
        "pick": "For {need}, I would go for the {label}: {details}. It is Rs {price}.",
        "pick_plain": "I would go for the {label}: {details}. It is Rs {price}.",
        "other": "Another good one is the {label}: {details}, at Rs {price}.",
    },
    "hi": {
        "pick": "{need} के लिए मैं {label} लूँगी: {details}। यह Rs {price} का है।",
        "pick_plain": "मैं {label} सुझाऊँगी: {details}। यह Rs {price} का है।",
        "other": "एक और अच्छा विकल्प {label} है: {details}, Rs {price} में।",
    },
    "ta": {
        "pick": "{need}-க்கு நான் {label} பரிந்துரைப்பேன்: {details}. விலை Rs {price}.",
        "pick_plain": "நான் {label} பரிந்துரைப்பேன்: {details}. விலை Rs {price}.",
        "other": "மற்றொரு நல்ல தேர்வு {label}: {details}, Rs {price}.",
    },
}
SAFE_NEED = re.compile(r"[^\w\s.'&-]")


def clean_need(text: str) -> str:
    """The customer's own words for what they need ("a small bedroom", "cricket"), cleaned: letters, digits, spaces, . ' & -."""
    return SAFE_NEED.sub("", str(text or "")).strip()[:40]


def clean_topic(text: str) -> str:
    """The thing to explain, in the customer's words (letters, digits, spaces, a few marks), short."""
    return re.sub(r"[^\w\s.'&/-]", "", str(text or "")).strip()[:60]


class Shop:
    """What may be recommended: in stock, of the given kinds (TVs unless asked for more), never add-ons. Built from the app's catalog, prices included."""

    def __init__(self, role: Role, kinds: tuple[str, ...] = ("tv",)) -> None:
        self.items: dict[str, dict] = {}
        for i in role.items:
            a = i.get("attrs") or {}
            if a.get("kind") in kinds and a.get("stock") is not False and isinstance(i.get("price"), (int, float)):
                self.items[str(i["id"])] = i

    def __bool__(self) -> bool:
        return bool(self.items)

    def for_model(self) -> str:
        """id | name | size | panel | refresh rate | sound | OS | price, one TV per line."""
        out = []
        for iid, i in self.items.items():
            a = i["attrs"]
            out.append(f"{iid} | {i['label']} | {a.get('size')} inch | {a.get('panel')} | {a.get('hz')} Hz | {a.get('sound_w')} W | {a.get('os')} | Rs {int(i['price'])}")
        return "\n".join(out)

    def rows(self) -> str:
        """id | name | price | every detail the catalogue has, one product per line, cheapest first: so "the most expensive" or "a 750 watt one" can be answered."""
        out = []
        for iid, i in sorted(self.items.items(), key=lambda kv: kv[1]["price"]):
            details = ", ".join(f"{k.replace('_', ' ')}: {v}" for k, v in i["attrs"].items() if k not in _NOT_DETAILS and v not in (None, ""))
            out.append(f"{iid} | {i['label']} | Rs {int(i['price'])} | {details}")
        return "\n".join(out)

    def details(self, item_id: str, focus: list[str], lang: str) -> str:
        a = self.items[item_id]["attrs"]
        words = ATTR[lang]
        keys = [k for k in (focus or DEFAULT_FOCUS) if k in FOCUS and a.get(k) not in (None, "")]
        return ", ".join(words[k].format(v=a[k]) for k in keys) or self.items[item_id]["label"]

    def advise(self, item_ids: list[str], focus: list[str], need: str, lang: str) -> str | None:
        """The recommendation: the best pick first, with the reasons that matter to this customer, then (if asked) the second one. None if no TV is valid."""
        lang = {"hinglish": "hi", "thanglish": "ta"}.get(lang, lang)
        if lang not in T:
            lang = "en"
        ids = [i for i in item_ids if i in self.items][:2]
        if not ids:
            return None
        t = T[lang]
        first = self.items[ids[0]]
        parts = [(t["pick"] if need else t["pick_plain"]).format(need=need, label=first["label"], details=self.details(ids[0], focus, lang), price=f"{int(first['price']):,}")]
        if len(ids) > 1:
            second = self.items[ids[1]]
            parts.append(t["other"].format(label=second["label"], details=self.details(ids[1], focus, lang), price=f"{int(second['price']):,}"))
        return " ".join(parts)
