"""The words and the screen must agree: asking for the stations is done by a tool, and a reply that says "shown on your screen" without one is refused."""
import shopper
import visit


def test_asking_for_the_stations_is_recognised():
    for text in ["Can you list me all the metro station first?", "show me the other stations", "I want to change the destination", "all stations please", "list all stops"]:
        assert shopper.wants_stations(text), text
    for text in ["two tickets to Egmore", "yes", "how far is Guindy", "what is the fare to Central"]:
        assert not shopper.wants_stations(text), text


def test_a_reply_that_says_the_screen_shows_something_is_caught():
    assert shopper.claims_the_screen_changed("Here are all the open stations across our lines, shown right here on your screen.")
    assert shopper.claims_the_screen_changed("The list is on the screen.")
    assert not shopper.claims_the_screen_changed("Guindy is four stops away, and the fare is thirty rupees.")
    assert not shopper.claims_the_screen_changed("You are right here at Chennai Central.")


def test_what_was_overheard_is_known_but_never_a_turn():
    v = visit.Visit()
    v.overheard("let us go to the beach")
    v.overheard("call me on 9876543210")  # a phone number is never kept
    block = v.for_model("A (ordering)")
    assert block["overheard_not_for_you"] == ["let us go to the beach"] and "earlier" not in block
    v.reset()
    assert v.for_model() == {}


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
