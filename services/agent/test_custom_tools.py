"""Checks of the shop's own tools (calls to the store's web services) on the agent side: what the model is told, how a call goes through the app, and
that only what the tool returned may be quoted. Run with `python test_custom_tools.py`."""
import asyncio
import os

import role as role_mod
import sales
import shopper
from test_shopper import ITEMS, _Brain, _Model

TOOL = {
    "name": "check_stock",
    "description": "Ask the warehouse how many units of a product are in stock.",
    "params": [{"name": "product", "type": "string", "description": "the product name", "required": True}, {"name": "branch", "type": "string", "values": ["north", "south"]}],
}


def _role(custom=None):
    return role_mod.from_json({"pack": "tv-retail", "role": "sales", "place": "a showroom", "prompt": "", "tools": ["screen", "advise"], "items": ITEMS, "details": {}, "customTools": custom if custom is not None else [TOOL]})


class _BrainWithTools(_Brain):
    def __init__(self, answer):
        super().__init__()
        self.answer, self.tool_calls = answer, []

    async def custom_tool(self, name, args):
        self.tool_calls.append((name, args))
        return self.answer


def _go(model, brain, text="is the Nova 55 in stock?", role=None):
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "m"
    role = role or _role()
    try:
        return asyncio.run(shopper.run_tools(model, brain, role, shopper.SalesTools(sales.Shop(role), role), text, "en", None, "", []))  # type: ignore[arg-type]
    finally:
        os.environ.pop("LLM_API_KEY", None)
        os.environ.pop("LLM_MODEL", None)


def test_the_role_keeps_well_formed_tools_and_drops_the_rest():
    bad = [{"name": "X", "description": "upper case name", "params": []}, {"name": "ok_tool", "description": "fine", "params": [{"name": "Bad Name", "type": "string"}]}, {"description": "no name"}, "text"]
    r = _role([TOOL, *bad, {**TOOL}])  # a duplicate name too
    assert [t["name"] for t in r.custom_tools] == ["check_stock"]
    assert r.custom_tools[0]["params"][1]["values"] == ["north", "south"]
    assert _role([]).custom_tools == [] and role_mod.from_json({"pack": "tv-retail"}).custom_tools == []


def test_the_model_is_offered_the_tool_with_its_parameters_and_told_how_to_use_it():
    tools = shopper.SalesTools(sales.Shop(_role()), _role())
    decl = next(d for d in tools.declarations if d["name"] == "check_stock")
    props = decl["parameters"]["properties"]
    assert props["branch"]["description"].endswith("only if the customer said it)") and "optional" not in props["product"]["description"]
    assert props["product"]["type"] == "STRING" and props["branch"]["enum"] == ["north", "south"] and decl["parameters"]["required"] == ["product"]
    assert "check_stock" in tools.system(_role(), "en", "") and "store_data" in tools.system(_role(), "en", "")
    plain = shopper.SalesTools(sales.Shop(_role([])), _role([]))
    assert all(d["name"] != "check_stock" for d in plain.declarations) and "store_data" not in plain.system(_role([]), "en", "")


def test_a_call_goes_through_the_app_and_the_model_may_quote_what_came_back():
    brain = _BrainWithTools({"ok": True, "facts": {"Units in stock": 4, "Branch": "south"}})
    model = _Model([[{"functionCall": {"name": "check_stock", "args": {"product": "Nova 55", "evil": "x"}}}], [{"text": "We have 4 units of the Nova 55 in stock at the south branch."}]])
    led = _go(model, brain)
    assert brain.tool_calls == [("check_stock", {"product": "Nova 55", "evil": "x"})]  # the app drops what the tool does not take
    answer = model.sent[1]["contents"][-1]["parts"][0]["functionResponse"]["response"]
    assert answer["store_data"] == {"Units in stock": 4, "Branch": "south"} and answer["ok"] is True
    assert led.own_words and led.why == "ok" and "4 units" in led.reply


def test_a_number_the_tool_did_not_return_is_refused():
    brain = _BrainWithTools({"ok": True, "facts": {"Units in stock": 4}})
    model = _Model([[{"functionCall": {"name": "check_stock", "args": {"product": "Nova 55"}}}], [{"text": "We have 9 units in stock."}], [{"text": "We have 9 units in stock."}]])
    led = _go(model, brain)
    assert not led.own_words and "9 units" not in (led.reply or "")


def test_when_the_tool_fails_the_assistant_says_so_and_does_not_guess():
    brain = _BrainWithTools({"ok": False, "reason": "unavailable"})
    model = _Model([[{"functionCall": {"name": "check_stock", "args": {"product": "Nova 55"}}}], [{"text": "Sorry, I cannot check the stock just now. Shall I call a staff member?"}]])
    led = _go(model, brain)
    answer = model.sent[1]["contents"][-1]["parts"][0]["functionResponse"]["response"]
    assert answer["ok"] is False and "store_data" not in answer and "cannot check" in answer["store_says"]
    assert led.own_words and "cannot check" in led.reply


def test_no_answer_from_the_app_is_a_failure_too():
    brain = _BrainWithTools(None)
    model = _Model([[{"functionCall": {"name": "check_stock", "args": {"product": "Nova 55"}}}], [{"text": "I cannot check that right now."}]])
    led = _go(model, brain)
    assert led is not None and led.own_words


def test_a_tool_that_was_not_offered_is_refused():
    brain = _BrainWithTools({"ok": True, "facts": {"x": 1}})
    model = _Model([[{"functionCall": {"name": "check_stock", "args": {"product": "Nova 55"}}}], [{"text": "Sorry."}]])
    _go(model, brain, role=_role([]))
    assert brain.tool_calls == []  # the shop has no such tool: the call never reaches the app




def test_the_model_is_told_never_to_guess_an_optional_detail():
    tools = shopper.SalesTools(sales.Shop(_role()), _role())
    assert "never guess an optional one" in tools.system(_role(), "en", "")



if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
