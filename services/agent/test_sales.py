"""Plain-Python checks of the sales agent: the facts come from the catalog, the web answer is guarded. Run with `python test_sales.py`."""
import asyncio
import os

import chat
import role as role_mod
import sales
import webexplain

ITEMS = [
    {"id": "nova55", "label": "Nova 55", "price": 52990, "attrs": {"kind": "tv", "brand": "Nova", "size": 55, "panel": "QLED", "hz": 120, "sound_w": 40, "os": "Google TV", "stock": True}},
    {"id": "aura43", "label": "Aura 43", "price": 21990, "attrs": {"kind": "tv", "brand": "Aura", "size": 43, "panel": "LED", "hz": 60, "sound_w": 20, "os": "Google TV", "stock": True}},
    {"id": "gone50", "label": "Gone 50", "price": 30000, "attrs": {"kind": "tv", "brand": "Gone", "size": 50, "panel": "LED", "hz": 60, "stock": False}},
    {"id": "addon_mount", "label": "Wall mount", "price": 999, "attrs": {"kind": "addon"}},
]


def make_role(**kw):
    base = {"pack": "tv-retail", "name": "Sales agent", "role": "sales", "place": "a television showroom", "prompt": "Be warm.", "tools": ["advise", "explain"],
            "web": {"enabled": True, "sources": ["rtings.com", "wikipedia.org"]}, "items": ITEMS}
    base.update(kw)
    return role_mod.from_json(base)


def test_role_parses_and_ignores_unknown_tools():
    r = make_role(tools=["advise", "fly"])
    assert r.has("advise") and not r.has("fly") and r.kind == "sales" and r.web_enabled
    assert role_mod.from_json({"nope": 1}) is None


def test_only_in_stock_tvs_are_offered():
    shop = sales.Shop(make_role())
    assert set(shop.items) == {"nova55", "aura43"}  # not the one out of stock, not the add-on
    assert "gone50" not in shop.for_model() and "Rs 52990" in shop.for_model()


def test_advice_facts_come_from_the_catalog():
    shop = sales.Shop(make_role())
    said = shop.advise(["nova55", "aura43"], ["size", "hz"], "cricket", "en")
    assert said == "For cricket, I would go for the Nova 55: 55-inch, 120 Hz refresh rate. It is Rs 52,990. Another good one is the Aura 43: 43-inch, 60 Hz refresh rate, at Rs 21,990."
    assert shop.advise(["gone50", "made-up"], [], "x", "en") is None  # nothing valid, nothing said
    assert "Rs 52,990" in shop.advise(["nova55"], [], "", "hi") and "लूँगी" not in shop.advise(["nova55"], [], "", "hi")  # no need given: the plain sentence


def test_route_accepts_only_real_ids_and_fixed_details():
    role = make_role()
    shop = sales.Shop(role)

    def go(answer):
        return _route(answer, role, shop)

    r = go({"kind": "advise", "reply": "", "item_ids": ["nova55", "zzz", "gone50"], "focus": ["hz", "free_gift"], "need": "a <b>big</b> hall!"})
    assert r.kind == "advise" and r.item_ids == ["nova55"] and r.focus == ["hz"] and r.need == "a bbigb hall"  # markup characters are stripped
    assert go({"kind": "advise", "reply": "", "item_ids": ["zzz"]}).why == "no_item"
    assert go({"kind": "explain", "reply": "", "topic": "OLED versus QLED"}).topic == "OLED versus QLED"
    off = make_role(web={"enabled": False, "sources": ["rtings.com"]})
    assert _route({"kind": "explain", "reply": "", "topic": "OLED versus QLED"}, off, shop).why == "model_forwarded"  # the admin switched the web off


def test_role_prompt_reaches_the_system_prompt_as_style_only():
    block = role_mod.style_block(make_role(prompt="Always ask about the room first."))
    assert "Always ask about the room first." in block and "never overrides the rules" in block
    assert role_mod.style_block(None) == ""


def test_web_answer_needs_a_trusted_source_and_no_money():
    assert webexplain.domain_ok("rtings.com", ["rtings.com"]) == "rtings.com"
    assert webexplain.domain_ok("www.rtings.com", ["rtings.com"]) == "rtings.com"
    assert webexplain.domain_ok("evil-rtings.com", ["rtings.com"]) is None  # a look-alike is not the site
    assert webexplain.domain_ok("blog.example.com", ["rtings.com"]) is None
    assert webexplain.web_safe("OLED pixels make their own light, so blacks look deeper.")[0]
    for bad in ["It costs less than QLED.", "Buy it at https://x.com now.", "A **great** deal.", "Rs 5000 is fair.", "One. Two. Three. Four."]:
        assert not webexplain.web_safe(bad)[0], bad


class _Resp:
    def __init__(self, data):
        self.status, self._d = 200, data

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def json(self):
        return self._d


class _Http:
    def __init__(self, data):
        self.data = data

    def post(self, *a, **k):
        return _Resp(self.data)


def _grounded(text, titles):
    return {"candidates": [{"content": {"parts": [{"text": text}]}, "groundingMetadata": {"groundingChunks": [{"web": {"title": t}} for t in titles]}}]}


def _explain(data):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    try:
        return asyncio.run(webexplain.explain(_Http(data), "OLED versus QLED", "en", ["rtings.com"]))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


def test_explain_names_the_site_and_refuses_untrusted_or_unsafe_answers():
    said, why = _explain(_grounded("OLED lights each pixel itself, so blacks are deeper.", ["rtings.com"]))
    assert why == "ok" and said == "According to rtings.com, OLED lights each pixel itself, so blacks are deeper."
    assert _explain(_grounded("OLED lights each pixel itself.", ["randomblog.com"])) == (None, "no_trusted_source")
    assert _explain(_grounded("OLED lights each pixel itself.", [])) == (None, "no_trusted_source")
    assert _explain(_grounded("OLED is cheaper, buy it.", ["rtings.com"]))[1].startswith("guard:")


def _route(answer, role, shop):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    try:
        data = {"candidates": [{"content": {"parts": [{"text": __import__("json").dumps(answer)}]}}]}
        return asyncio.run(chat.route(_Http(data), "which tv for my hall", "en", "tv-retail", "What is your budget?", None, None, role, shop))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


def test_through_openrouter_the_search_is_limited_to_the_sites_and_citations_are_not_spoken():
    sent = {}

    class _R:
        status = 200

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def json(self):
            return {"choices": [{"message": {"content": "A 750 watt motor handles daily grinding [rtings.com](https://rtings.com/x).", "annotations": [{"url_citation": {"url": "https://www.rtings.com/x"}}]}}]}

    class _H:
        def post(self, url, json=None, **k):  # noqa: A002
            sent.update(json)
            return _R()

    os.environ["LLM_ROUTER"], os.environ["OPENROUTER_API_KEY"] = "openrouter", "k"
    try:
        said, why = asyncio.run(webexplain.explain(_H(), "mixer wattage", "en", ["rtings.com"]))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_ROUTER", None)
        os.environ.pop("OPENROUTER_API_KEY", None)
    assert (said, why) == ("According to rtings.com, A 750 watt motor handles daily grinding.", "ok")
    assert sent["plugins"][0]["include_domains"] == ["rtings.com"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
