"""Plain-Python checks of an order of several products as the sales assistant handles it. Run with `python test_order.py`."""
from dataclasses import replace

import role as role_mod
import sales
import shopper
from test_shopper import ROLE, SHOP

names = lambda tools: {d["name"] for d in tools.declarations}  # noqa: E731
EXTRA = {"remove_from_cart", "set_quantity", "checkout"}


def test_the_order_tools_are_offered_only_where_several_products_can_be_bought():
    assert not names(shopper.SalesTools(SHOP, ROLE)) & EXTRA
    several = shopper.SalesTools(SHOP, ROLE, True)
    assert names(several) >= EXTRA
    assert "SEVERAL" in several.system(ROLE, "en", "") and "SEVERAL" not in shopper.SalesTools(SHOP, ROLE).system(ROLE, "en", "")


def test_the_calls_become_order_actions_only_when_they_make_sense():
    a = shopper.SalesTools(SHOP, ROLE, True).action
    assert a("add_to_cart", {"id": "nova55", "quantity": 2}) == {"action": "add", "id": "nova55", "qty": 2}
    assert a("add_to_cart", {"id": "nova55", "quantity": 500}) == {"action": "add", "id": "nova55"}
    assert a("remove_from_cart", {"id": "nova55"}) == {"action": "remove", "id": "nova55"}
    assert a("remove_from_cart", {"id": "ghost"}) is None
    assert a("set_quantity", {"id": "nova55", "quantity": 3.0}) == {"action": "quantity", "id": "nova55", "qty": 3}
    assert a("set_quantity", {"id": "nova55"}) is None
    assert a("checkout", {}) == {"action": "checkout"}
    assert shopper.SalesTools(SHOP, ROLE).action("add_to_cart", {"id": "nova55", "quantity": 2}) == {"action": "add", "id": "nova55"}


def test_the_model_is_told_what_is_in_the_order():
    view = {"state": "CONFIRM", "cards": [], "chips": [], "total": 105980, "cart": [{"id": "nova55", "label": "Nova 55", "unitPrice": 52990, "qty": 2}]}
    screen = shopper.screen_facts({"view": view, "reply": {"text": ""}}, SHOP)["screen"]
    assert screen["cart"] == [{"id": "nova55", "name": "Nova 55", "price": 52990, "quantity": 2}] and screen["order_total"] == 105980


def test_a_sentence_that_changes_the_order_is_told_apart_from_an_answer():
    changes = lambda said: shopper.changes_the_order(said, SHOP)  # noqa: E731
    for said in ("a Kiran too", "add the Nova as well", "remove the TV", "show me the Kiran one", "one more", "make that two"):
        assert changes(said), said
    for said in ("yes", "no", "go ahead", "make it quick", "that is too expensive", "is the Nova any good?"):
        assert not changes(said), said


def test_words_about_the_order_must_be_true():
    claims = shopper.claims_an_add_that_is_not_there
    assert claims("I have selected the Nova 55 for you.", [], [])
    assert not claims("I have added it to your order.", ["Nova 55"], [])
    removed = shopper.claims_a_removal_that_did_not_happen
    assert removed("I have removed the jar.", set()) and not removed("I have removed the jar.", {"remove_from_cart"})
    assert not removed("Would you like me to remove it?", set())


def test_what_the_shop_wrote_is_fetched_for_one_product_and_kept_out_of_the_list():
    story = {"good_for": "A large hall", "points": "40 watt sound | 3-year warranty", "description": "A big bright television.", "picture": "/products/tv-retail/nova55.svg"}
    role = replace(ROLE, items=[{**i, "attrs": {**i["attrs"], **story}} if i["id"] == "nova55" else i for i in ROLE.items])
    shop = sales.Shop(role)
    tools = shopper.SalesTools(shop, role)
    assert "product_details" in names(tools) and "product_details" not in names(shopper.SalesTools(SHOP, ROLE))
    rows = shop.rows()
    assert "good for: A large hall" in rows and "bright television" not in rows and ".svg" not in rows
    told = tools._details({"id": "nova55"}).facts
    assert told["selling_points"] == ["40 watt sound", "3-year warranty"] and told["description"] == "A big bright television."
    assert tools._details({"id": "ghost"}).facts["ok"] is False


def test_a_counter_that_does_not_offer_extras_tells_the_model_so():
    quiet = replace(ROLE, upsell=False)
    for role, told in ((ROLE, False), (quiet, True)):
        tools = shopper.SalesTools(sales.Shop(role), role)
        assert (shopper.NO_OFFER_RULE in tools.system(role, "en", "")) is told
    answer = {"pack": "cafe", "role": "sales", "tools": ["screen"]}
    assert role_mod.from_json(answer).upsell is True and role_mod.from_json({**answer, "upsell": False}).upsell is False


def test_a_question_is_never_a_choice():
    for said in ("which one would you pick for us", "what would you recommend?", "should I take the 750?", "is the 1000 watt one louder", "kaunsa lena chahiye"):
        assert shopper.only_asking(said), said
    for said in ("okay I will take that one", "I'll take the one with 2 years warranty", "add the cheapest one", "can I get the 750 one?", "that one please", "which is the biggest? add it"):
        assert not shopper.only_asking(said), said


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
