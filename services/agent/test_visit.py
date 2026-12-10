"""Plain-Python checks for visit.py (what is remembered about one visit): run with `python test_visit.py`, or with pytest."""
from visit import SCREEN, TURNS_SHOWN, Visit, who_label


def test_people_are_named_by_their_face_label_and_never_by_the_camera_number():
    assert who_label("A", "orderer") == "A (ordering)" and who_label("B", "companion") == "B (with them)"
    assert who_label("p1", "orderer") == "the one ordering" and who_label("p2", "companion") == "someone with them"
    assert who_label(None) == "customer" and who_label("p3") == "customer"


def test_nothing_is_given_to_the_model_before_anything_happened():
    assert Visit().for_model("A") == {}


def test_who_said_what_is_kept_and_only_the_last_exchanges_are_shown():
    visit = Visit()
    for n in range(20):
        visit.heard("A" if n % 2 else "B", f"sentence {n}", f"answer {n}")
    block = visit.for_model("B")
    assert block["speaking_now"] == "B" and len(block["earlier"]) == TURNS_SHOWN
    assert block["earlier"][-1] == {"who": "A", "said": "sentence 19", "you_answered": "answer 19"}


def test_a_personal_sentence_is_never_kept():
    visit = Visit()
    visit.heard("A", "my number is 9876543210", "Thank you.", personal=True)
    assert visit.for_model() == {}


def test_notes_are_kept_per_person_without_repeats_and_a_late_one_is_dropped():
    visit = Visit()
    visit.note("A", ["family of five", "Family of five", "  "])
    visit.note("B", ["does not want  front-load"])
    assert visit.for_model()["what_you_know"] == ["A: family of five", "B: does not want front-load"]
    number = visit.number
    visit.reset()
    visit.note("A", ["small kitchen"], number)  # the model answered after that customer had gone
    assert visit.for_model() == {}


def test_products_looked_at_closely_are_remembered_but_not_a_whole_list():
    visit = Visit()
    cards = [{"id": str(i), "title": f"TV {i}"} for i in range(12)]
    visit.screen({"state": "BROWSE", "cards": cards})
    visit.screen({"state": "BROWSE", "cards": cards[:1]})
    visit.screen({"state": "COMPARE", "cards": cards[1:3]})
    visit.screen({"state": "BROWSE", "cards": cards[:1]})
    assert visit.looked_at == ["TV 1", "TV 2", "TV 0"]


def test_an_offer_not_taken_is_remembered_and_forgotten_if_they_change_their_mind():
    offer = {"state": "UPSELL", "cards": [{"id": "mount", "title": "Wall mount"}], "cart": [{"label": "Nova 55"}]}
    visit = Visit()
    visit.screen(offer)
    visit.screen({"state": "CONFIRM", "cards": [], "cart": [{"label": "Nova 55"}]})
    assert visit.for_model()["declined_offers"] == ["Wall mount"]
    visit.screen({"state": "CONFIRM", "cards": [], "cart": [{"label": "Nova 55"}, {"label": "Wall mount"}]})
    assert "declined_offers" not in visit.for_model()
    taken = Visit()
    taken.screen(offer)
    taken.screen({"state": "CONFIRM", "cart": [{"label": "Nova 55"}, {"label": "Wall mount"}]})
    assert taken.declined == []
    emptied = Visit()
    emptied.screen(offer)
    emptied.screen({"state": "DISCOVER", "cart": []})  # the order was given up, which says nothing about the extra
    assert emptied.declined == []


def test_a_tap_is_remembered_by_the_words_on_the_screen():
    visit = Visit()
    visit.screen({"state": "BROWSE", "cards": [{"id": "nova55", "title": "Nova 55"}], "options": [{"id": "yes", "label": "Yes, go ahead"}]})
    assert (visit.tapped("nova55"), visit.tapped("yes"), visit.tapped("addon_no")) == ("Nova 55", "Yes, go ahead", "addon no")
    assert SCREEN.startswith("customer")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
