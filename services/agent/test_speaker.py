"""Plain-Python checks for speaker.py (who is talking): run with `python test_speaker.py`, or with pytest."""
import json

import speaker as speaker_module
from speaker import MATCH, MIN_SPEECH_S, Person, Presence, Speaker, Voiceprints, cosine, parse_presence

A = [1.0, 0.0, 0.0]  # the orderer's voice
A2 = [0.95, 0.2, 0.0]  # the same person on another sentence
B = [0.0, 1.0, 0.0]  # somebody else
C = [0.0, 0.0, 1.0]  # somebody else, nothing like the orderer at all

speaker_module.GROUP_VISIT = False  # these checks are of the stricter counter; the group visit has its own checks at the end


class Clock:
    def __init__(self) -> None:
        self.t = 100.0

    def __call__(self) -> float:
        return self.t


def room(*people: Person, camera: str = "on"):
    """A presence with one camera message that has just arrived, and the speaker over it."""
    clock = Clock()
    presence = Presence(clock=clock)
    presence.update({"camera": camera, "people": [p.__dict__ for p in people]})
    return Speaker(presence), clock


def say(speaker: Speaker, clock: Clock, people: list[Person], voice=None, seconds=2.0, money=False):
    """One spoken sentence: three camera frames while it is spoken, then the decision."""
    clock.t += 3  # people take turns: the last sentence is over
    start = clock.t
    for _ in range(3):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p.__dict__ for p in people]})
    return speaker.judge(start, clock.t, voice, seconds, money)


def p(id="p1", talking=True, facing=True, near=0.8, side="centre"):
    return Person(id, near, facing, talking, side)


# --- the camera's message -------------------------------------------------------------------------------------------------------------------


def test_reads_the_message_the_kiosk_sends_and_ignores_a_bad_one():
    raw = json.dumps({"camera": "on", "people": [{"id": "p1", "near": 0.8, "facing": True, "talking": False, "side": "left"}]})
    assert parse_presence(raw) == ("on", [Person("p1", 0.8, True, False, "left")])
    assert parse_presence('{"camera":"off","people":[]}') == ("off", [])
    for bad in ("not json", "[]", '{"people":[{"near":1}]}', '{"camera":"on","people":[{"id":"a","near":"far"}]}'):
        assert parse_presence(bad) is None
    presence = Presence()
    assert presence.update("not json") is False and not presence.watching()


def test_a_number_out_of_range_is_clamped_and_a_crowd_is_capped():
    _, people = parse_presence({"camera": "on", "people": [{"id": str(i), "near": 7} for i in range(20)]})
    assert len(people) == 8 and all(x.near == 1.0 for x in people)


def test_the_camera_counts_only_while_it_keeps_talking():
    clock = Clock()
    presence = Presence(clock=clock)
    assert not presence.watching()
    presence.update({"camera": "on", "people": []})
    assert presence.watching()
    clock.t += 16
    assert not presence.watching()  # no message for 15 s: the camera has failed or the page is asleep
    presence.update({"camera": "off", "people": []})
    assert not presence.watching()  # a camera that says it is off


def test_who_spoke_just_before_is_not_talking_now():
    clock = Clock()
    presence = Presence(clock=clock)
    # p1 spoke, and the kiosk holds "talking" for two seconds after the lips stop: p1 still shows it when p2's sentence starts, then it clears
    frames = [(True, False), (True, False), (False, True), (False, True), (False, True)]
    start = clock.t + 0.2
    for p1, p2 in frames:
        clock.t += 0.2
        presence.update({"camera": "on", "people": [{"id": "p1", "facing": True, "talking": p1}, {"id": "p2", "facing": True, "talking": p2}]})
    talking = {x.id for x in presence.window(start, clock.t) if x.talking}
    assert talking == {"p2"}


def test_lips_must_be_seen_in_more_than_one_frame():
    clock = Clock()
    presence = Presence(clock=clock)
    for talking in (False, True, False, False):
        clock.t += 0.2
        presence.update({"camera": "on", "people": [{"id": "p1", "facing": True, "talking": talking}]})
    assert presence.window(100, clock.t)[0].talking is False  # one frame is a flicker
    for _ in range(2):
        clock.t += 0.2
        presence.update({"camera": "on", "people": [{"id": "p1", "facing": True, "talking": True}]})
    assert presence.window(100, clock.t)[0].talking is True


# --- the rules of the plan's table ----------------------------------------------------------------------------------------------------------


def test_no_camera_behaves_as_before():
    clock = Clock()
    speaker = Speaker(Presence(clock=clock))
    v = speaker.judge(0, 1, A, 2.0)
    assert (v.action, v.why) == ("acted", "no camera")
    speaker, clock = room(p(), camera="off")
    assert say(speaker, clock, [p()]).action == "acted"


def test_the_first_person_to_speak_is_the_orderer_and_their_voice_is_remembered():
    speaker, clock = room()
    v = say(speaker, clock, [p("p1"), p("p2", talking=False)], A)
    assert (v.action, v.role, v.who) == ("acted", "orderer", "p1")
    assert speaker.orderer == "p1" and "p1" in speaker.prints.prints


def test_the_orderers_lips_and_voice_agree():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("p1")], A2)
    assert (v.action, v.role, v.why) == ("acted", "orderer", "lips and voice agree")
    assert v.voice is not None and v.voice >= MATCH


def test_a_sentence_too_short_to_judge_is_taken_on_the_lips():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("p1")], B, seconds=MIN_SPEECH_S - 0.2)  # "yes": the voice would not match, but it is too short to tell
    assert v.action == "acted" and "too short" in v.why


def test_a_companion_is_an_addition_and_the_orderer_confirms_money():
    speaker, clock = room()
    say(speaker, clock, [p("p1"), p("p2", talking=False)], A)
    v = say(speaker, clock, [p("p1", talking=False), p("p2")], B)
    assert (v.action, v.role, v.who) == ("acted", "companion", "p2")
    v = say(speaker, clock, [p("p1", talking=False), p("p2")], B, money=True)
    assert (v.action, v.role) == ("confirm", "companion")


def test_the_orderer_turned_away_is_still_the_orderer_by_voice():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("p1", talking=False, facing=False)], A2)
    assert (v.action, v.role) == ("acted", "orderer") and "voice matches" in v.why


def test_the_orderer_out_of_view_is_still_the_orderer_by_voice_but_a_stranger_is_ignored():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    assert say(speaker, clock, [], A2).action == "acted"
    v = say(speaker, clock, [], B)
    assert (v.action, v.why) == ("ignored", "nobody in view is speaking")


def test_a_customer_the_camera_cannot_see_is_still_answered():
    speaker, clock = room()
    v = say(speaker, clock, [], A)  # the camera is on but finds no face, and nobody has spoken yet
    assert (v.action, v.role) == ("acted", "unknown") and "not judged" in v.why
    assert speaker.orderer is None  # nobody was made the orderer on no evidence
    v = say(speaker, clock, [], B)  # still no face and no orderer: still answered, whoever it is
    assert v.action == "acted"


def test_a_voice_nobody_in_view_is_making_is_ignored():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)  # their voice is now known to be theirs
    v = say(speaker, clock, [p("p1", talking=False)], B)  # a passer-by, off camera: nobody's lips move and the voice is not the orderer's
    assert (v.action, v.why) == ("ignored", "a voice nobody in view is making")


def test_two_people_talking_at_once_ask_to_repeat_unless_the_voice_settles_it():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    both = [p("p1"), p("p2")]
    assert say(speaker, clock, both, B).action == "repeat"
    speaker.asked = 0
    v = say(speaker, clock, both, A2)
    assert v.action == "acted" and v.role == "orderer"


def test_lips_and_voice_that_disagree_ask_to_repeat():
    speaker, clock = room()
    say(speaker, clock, [p("p1"), p("p2", talking=False)], A)
    # the companion's lips move but it is the orderer's voice, or the orderer's lips move with a voice that is somebody else's
    assert say(speaker, clock, [p("p1", talking=False), p("p2")], A2).action == "repeat"
    speaker.asked = 0
    assert say(speaker, clock, [p("p1"), p("p2", talking=False)], B).action == "repeat"


def test_asks_once_and_never_twice_in_a_row():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    both = [p("p1"), p("p2")]
    assert say(speaker, clock, both, B).action == "repeat"
    v = say(speaker, clock, both, B)
    assert v.action == "acted" and "choices" in v.why  # the second try is not asked again: the screen shows choices to tap
    say(speaker, clock, [p("p1")], A2)  # a clear sentence in between starts the count again
    assert say(speaker, clock, both, B).action == "repeat"


def test_one_person_whose_lips_were_missed_is_not_ignored():
    speaker, clock = room()
    v = say(speaker, clock, [p("p1", talking=False)], A)
    assert (v.action, v.role) == ("acted", "orderer") and speaker.orderer == "p1"


def test_nobody_facing_the_screen_is_ignored_and_a_crowd_with_no_lips_is_asked_to_repeat():
    speaker, clock = room()
    assert say(speaker, clock, [p("p1", talking=False, facing=False)]).action == "ignored"
    assert say(speaker, clock, [p("p1", talking=False), p("p2", talking=False)]).action == "repeat"


def test_the_camera_losing_the_orderer_and_finding_them_again_under_a_new_id_is_not_a_companion():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("p4")], A2)  # p1 is gone, p4 talks with p1's voice
    assert (v.action, v.role, v.who) == ("acted", "orderer", "p4")
    assert speaker.orderer == "p4" and "p4" in speaker.prints.prints and "p1" not in speaker.prints.prints


def test_the_orderers_short_yes_under_a_new_camera_id_is_still_theirs():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    clock.t += 20  # they looked away; the camera forgot p1
    v = say(speaker, clock, [p("p2")], None, seconds=0.4, money=True)  # "yes": too short for a voice
    assert (v.action, v.role, v.who) == ("acted", "orderer", "p2") and speaker.orderer == "p2"


def test_the_same_when_their_lips_were_missed():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    clock.t += 20
    v = say(speaker, clock, [p("p2", talking=False)], None, seconds=0.4, money=True)
    assert (v.action, v.role) == ("acted", "orderer")


def test_a_companion_seen_beside_the_orderer_is_not_mistaken_for_them_when_the_orderer_steps_out():
    speaker, clock = room()
    say(speaker, clock, [p("p1"), p("p2", talking=False)], A)  # the two are seen together
    v = say(speaker, clock, [p("p2")], None, seconds=0.4, money=True)
    assert (v.action, v.role) == ("confirm", "companion") and speaker.orderer == "p1"


def test_a_customer_the_camera_loses_is_not_ignored_when_there_is_no_voice_to_compare():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    assert say(speaker, clock, [], None, seconds=0.4).action == "acted"  # "two"
    speaker, clock = room()
    say(speaker, clock, [p("p1")])  # no voice model: nobody has a voiceprint
    assert say(speaker, clock, [], None).action == "acted"
    assert say(speaker, clock, [], B).action == "acted"  # a voice, but nothing of the orderer's to compare it with


def test_the_orderer_with_no_voiceprint_yet_is_not_treated_as_a_new_voice():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A, seconds=0.4)  # "hi": too short to remember the voice
    say(speaker, clock, [p("p1", talking=False), p("p2")], B)  # a companion's voice is remembered
    v = say(speaker, clock, [p("p1"), p("p2", talking=False)], A)
    assert (v.action, v.role) == ("acted", "orderer") and "p1" in speaker.prints.prints
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A, seconds=0.4)
    say(speaker, clock, [p("p1", talking=False), p("p2")], B)
    v = say(speaker, clock, [p("p1", talking=False), p("p2", talking=False)], A)  # lips missed
    assert v.action != "ignored"


def test_a_bad_first_sample_never_turns_a_lone_customer_into_a_stranger_or_a_companion():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], B)  # the first "sentence" was not them: an echo, a television
    v = say(speaker, clock, [p("p1", talking=False)], A, money=True)  # their lips are missed and their voice is "new"
    assert (v.action, v.role, v.why) == ("acted", "orderer", "the only person here")
    v = say(speaker, clock, [p("p4")], A, money=True)  # and the camera has given them a new number
    assert (v.action, v.role, v.who) == ("acted", "orderer", "p4")
    v = say(speaker, clock, [p("p4")], A2)  # the lips taught her the right voice
    assert (v.action, v.why) == ("acted", "lips and voice agree") and speaker.sure
    assert say(speaker, clock, [], None, seconds=0.4).action == "acted"
    speaker, clock = room()
    say(speaker, clock, [p("p1")], B)
    assert say(speaker, clock, [], A).action == "acted"  # not seen for one sentence: an unproven sample ignores nobody


def test_a_lone_customer_under_a_new_number_is_never_a_companion_even_when_the_voice_differs():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)
    v = say(speaker, clock, [p("p3")], C, money=True)  # a different voice after the sure one has gone from view: the next person in line, a new customer
    assert (v.action, v.role, v.who) == ("new_customer", "orderer", "p3")


def test_face_labels_are_ids_like_any_other():
    # the kiosk calls a face p1 until it has been looked at, then by its label: the orderer and their voice move with them
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("A")], A2)
    assert (v.role, v.who) == ("orderer", "A") and list(speaker.prints.prints) == ["A"]
    # a second person keeps their own voice under their label, and still has it after stepping out and back
    say(speaker, clock, [p("A", talking=False), p("B")], B)
    say(speaker, clock, [p("A")], A)
    v = say(speaker, clock, [p("A", talking=False), p("B")], B, money=True)
    assert (v.action, v.role, v.who) == ("confirm", "companion", "B") and sorted(speaker.prints.prints) == ["A", "B"]


def test_the_orderer_looking_away_is_still_answered():
    speaker, clock = room()
    say(speaker, clock, [p("A")], A)
    v = say(speaker, clock, [p("A", talking=False, facing=False)], None, seconds=0.7)  # "four tickets", head turned to the choices
    assert (v.action, v.role, v.who) == ("acted", "orderer", "A")
    # someone who has said nothing yet and is not facing the screen is still left alone
    speaker, clock = room()
    assert say(speaker, clock, [p("B", talking=False, facing=False)], None, seconds=0.7).action == "ignored"


def test_a_lone_orderer_whose_voice_comes_out_a_little_different_is_not_asked_to_repeat():
    close = [0.3, 0.95, 0.0]  # alike enough to be the same person on a poor sentence, not enough for a stranger's rules
    speaker, clock = room()
    say(speaker, clock, [p("A")], A)
    say(speaker, clock, [p("A")], A2)  # their voice has agreed once, so the sample is trusted
    v = say(speaker, clock, [p("A")], close)
    assert 0.35 < v.voice < MATCH and v.action == "acted" and "lips" in v.why
    assert say(speaker, clock, [p("A")], C).action == "repeat"  # clearly another voice


def test_a_new_customer_starts_clean():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    speaker.reset()
    assert speaker.orderer is None and not speaker.prints.prints and speaker.asked == 0 and not speaker.sure and speaker.presence.crowded == 0


def test_the_message_for_the_kiosk_has_the_agreed_shape():
    speaker, clock = room()
    v = say(speaker, clock, [p("p1")], A)
    assert v.message() == {"from": "p1", "role": "orderer", "action": "acted", "why": "first to speak, facing the screen", "voice": None}
    v = say(speaker, clock, [p("p1")], A2)
    assert set(v.message()) == {"from", "role", "action", "why", "voice"} and isinstance(v.message()["voice"], float)


def test_voiceprints_move_towards_a_new_sentence_slowly():
    prints = Voiceprints()
    prints.learn("p1", A)
    prints.learn("p1", B)
    assert prints.prints["p1"] == [0.8, 0.2, 0.0]
    assert cosine(A, A) == 1.0 and cosine(A, B) == 0.0 and cosine([0, 0, 0], A) == 0.0
    assert prints.best(A) == ("p1", 1.0)  # the sentence kept as it was heard is the closest
    assert Voiceprints().best(A) == (None, 0.0)


# --- somebody new takes the place, and the background does not interrupt --------------------------------------------------------------------


def test_a_different_person_after_the_orderer_has_left_is_a_new_customer():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)  # their voice has agreed with itself
    clock.t += 10  # p1 walks away
    v = say(speaker, clock, [p("p2")], C)  # p2 steps up and speaks first, in another voice
    assert v.action == "new_customer" and speaker.orderer == "p2"
    assert "p1" not in speaker.prints.prints and "p2" in speaker.prints.prints


def test_a_doubtful_voice_after_the_customer_left_is_asked_once_then_taken_as_new():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)
    clock.t += 10
    middling = [0.3, 0.95, 0.0]  # like the orderer a little (a brother, a sister), not enough
    assert say(speaker, clock, [p("p2")], middling).action == "repeat"
    v = say(speaker, clock, [p("p2")], middling)
    assert v.action == "new_customer" and speaker.orderer == "p2"


def test_lips_still_and_a_voice_that_is_not_the_orderers_is_ignored_but_either_alone_is_not():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)  # proved
    def long_still(voice):
        start = clock.t + 3
        clock.t = start
        for _ in range(8):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
        return speaker.judge(start, clock.t, voice, 2.0)
    assert long_still(C).action == "ignored"  # a mouth that never moved and a voice that is nothing like theirs
    assert long_still(A2).action == "acted"  # a still mouth but their own voice: the camera missed the lips


def test_a_voice_that_fits_the_orderer_better_than_the_companion_is_the_orderers():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1"), p("p2", talking=False)], A2)
    say(speaker, clock, [p("p1", talking=False), p("p2")], [0.2, 0.95, 0.0])  # the companion, whose voice is a little like the orderer's
    v = say(speaker, clock, [p("p1"), p("p2", talking=False)], [0.62, 0.45, 0.0], money=True)  # the orderer on a poor sentence: nearer them than the companion
    assert (v.action, v.role) == ("acted", "orderer")


def test_the_same_person_coming_back_carries_on():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    clock.t += 10
    v = say(speaker, clock, [p("p7")], A2)  # a new camera id, the same voice
    assert (v.action, v.role) == ("acted", "orderer") and speaker.orderer == "p7"


def test_a_new_face_beside_the_orderer_is_a_companion_not_a_new_customer():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    v = say(speaker, clock, [p("p1", talking=False), p("p2")], B)  # p1 is still there
    assert v.action != "new_customer" and v.role == "companion"


def test_a_voice_from_behind_while_the_only_person_keeps_still_is_ignored_only_when_asked_for(monkeypatch=None):
    import speaker as speaker_module

    speaker, clock = room()
    start = clock.t + 3
    clock.t = start
    for _ in range(8):  # a long sentence, the person facing the screen with their lips still the whole time
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
    assert speaker.judge(start, clock.t, B, 2.0).action == "acted"  # by default a still mouth alone throws nothing away
    speaker_module.STRICT_LIPS = True
    try:
        speaker.reset()
        assert speaker.judge(start, clock.t, B, 2.0).action == "ignored"
    finally:
        speaker_module.STRICT_LIPS = False


def test_sound_only_interrupts_her_when_somebody_facing_is_speaking():
    speaker, clock = room(p("p1", talking=False))
    assert not speaker.presence.may_interrupt()  # a voice behind them
    speaker.presence.update({"camera": "on", "people": [p("p1", talking=True).__dict__]})
    assert speaker.presence.may_interrupt()
    speaker.presence.update({"camera": "on", "people": [p("p1", talking=True, facing=False).__dict__]})
    assert not speaker.presence.may_interrupt()
    clock.t += 60  # the camera went quiet: as before, anything may interrupt
    assert speaker.presence.may_interrupt()


# --- one group, one visit -------------------------------------------------------------------------------------------------------------------


def test_in_a_group_visit_nobody_new_restarts_it_and_a_member_may_confirm_money():
    speaker_module.GROUP_VISIT = True
    try:
        speaker, clock = room()
        say(speaker, clock, [p("p1")], A)
        say(speaker, clock, [p("p1")], A2)
        clock.t += 10  # the first one steps away
        v = say(speaker, clock, [p("p2")], C, money=True)  # somebody else, speaking in a very different voice, at the paying step
        assert v.action == "acted" and v.action != "new_customer" and speaker.orderer == "p1"  # the visit goes on, and nothing asks for "the orderer"
        speaker, clock = room()
        say(speaker, clock, [p("p1")], A)
        v = say(speaker, clock, [p("p1", talking=False), p("p2")], B, money=True)
        assert (v.action, v.role) == ("acted", "companion")
        # a voice nobody in view is making is still not answered
        assert say(speaker, clock, [p("p1", talking=False), p("p2", talking=False)], C).action in ("ignored", "repeat")
    finally:
        speaker_module.GROUP_VISIT = False


def test_a_relatives_voice_that_only_just_matches_is_not_taken_for_the_orderer_when_the_lips_say_otherwise():
    relative = [0.58, 0.0, 0.815]  # about 0.58 against each of the orderer's sentences: above MATCH, below STRONG
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)
    say(speaker, clock, [p("p1")], A2)
    # another person's lips move, the voice roughly matches the orderer's: a companion, not "say it again"
    v = say(speaker, clock, [p("p1", talking=False), p("p2")], relative)
    assert (v.action, v.role) == ("acted", "companion")
    # nobody's lips move for a long sentence while the orderer faces the screen: the same voice is not the orderer's
    start = clock.t + 3
    clock.t = start
    for _ in range(9):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
    assert speaker.judge(start, clock.t, [0.4, 0.0, 0.917], 2.0).action == "ignored"  # 0.4: like them, but only roughly


def test_even_before_the_first_voice_is_proved_a_still_mouth_and_a_different_voice_is_ignored():
    speaker, clock = room()
    say(speaker, clock, [p("p1")], A)  # one sentence only: the voiceprint has not agreed with anything yet
    start = clock.t + 3
    clock.t = start
    for _ in range(9):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
    assert speaker.judge(start, clock.t, [0.45, 0.0, 0.89], 2.0).action == "ignored"  # 0.45 like them: a relative speaking behind


def test_a_sentence_much_quieter_than_the_orderer_with_nobody_speaking_is_somebody_further_away():
    speaker, clock = room()
    for _ in range(3):  # the orderer's own sentences, lips and voice agree
        start = clock.t + 3
        clock.t = start
        for _ in range(6):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=True).__dict__]})
        assert speaker.judge(start, clock.t, A, 2.0, level=0.10).action == "acted"
    start = clock.t + 3
    clock.t = start
    for _ in range(9):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
    assert speaker.judge(start, clock.t, [0.5, 0.0, 0.87], 2.0, level=0.03).action == "ignored"


def test_two_models_signatures_joined_have_the_average_cosine_of_the_models():
    import numpy as np
    from voiceprint import RATE, Ears

    class Model:
        def __init__(self, vec):
            self.vec = vec

        def create_stream(self):
            return self

        def accept_waveform(self, **_):
            pass

        def input_finished(self):
            pass

        def is_ready(self, _):
            return True

        def compute(self, _):
            return self.vec

    one = Ears([Model([3.0, 4.0]), Model([0.0, 5.0, 0.0])])
    two = Ears([Model([4.0, 3.0]), Model([5.0, 0.0, 0.0])])
    x = np.zeros(RATE, dtype=np.float32)
    # cosines: model 1 = 24/25 = 0.96, model 2 = 0.0 -> the average is 0.48
    assert abs(speaker_module.cosine(one.embed(x), two.embed(x)) - 0.48) < 1e-6


def test_the_camera_knows_when_the_customers_lips_last_moved():
    speaker, clock = room()
    assert speaker.presence.lips_last_moved() is None
    clock.t += 1
    speaker.presence.update({"camera": "on", "people": [p("p1", talking=True).__dict__]})
    moved = clock.t
    for _ in range(5):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
    assert speaker.presence.lips_last_moved() == moved


def test_two_voices_at_once_where_the_loud_one_is_the_orderer_is_still_the_orderer():
    speaker, clock = room()
    for _ in range(3):
        start = clock.t + 3
        clock.t = start
        for _ in range(6):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=True).__dict__]})
        assert speaker.judge(start, clock.t, A, 2.0, level=0.10).action == "acted"

    def quiet_sentence(vec, level):
        start = clock.t + 3
        clock.t = start
        for _ in range(9):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
        return speaker.judge(start, clock.t, vec, 2.0, level=level)

    blend = [0.4, 0.0, 0.917]  # the orderer with another voice over: 0.4 against them
    assert quiet_sentence(blend, 0.095).action == "acted"  # as loud as they usually are
    assert quiet_sentence(blend, 0.03).action == "ignored"  # much quieter: somebody further away


def test_a_stretch_inside_the_sentence_that_is_clearly_the_orderer_is_enough_even_over_a_voice_behind_them():
    speaker, clock = room()
    for _ in range(3):
        start = clock.t + 3
        clock.t = start
        for _ in range(6):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=True).__dict__]})
        assert speaker.judge(start, clock.t, A, 2.0, level=0.10).action == "acted"

    def sentence(vec, parts):  # their lips were not seen; the whole sentence only roughly matches (somebody talking at the same time), and it is not louder than usual
        start = clock.t + 3
        clock.t = start
        for _ in range(9):
            clock.t += 0.2
            speaker.presence.update({"camera": "on", "people": [p("p1", talking=False).__dict__]})
        return speaker.judge(start, clock.t, vec, 2.5, level=0.06, parts=parts)

    blend = [0.3, 0.0, 0.954]  # 0.30 against the orderer
    assert sentence(blend, None).action == "ignored"  # nothing more to go on
    assert sentence(blend, [[0.2, 0.0, 0.98], [0.62, 0.0, 0.78]]).action == "acted"  # one stretch is clearly them
    assert sentence(blend, [[0.2, 0.0, 0.98], [0.3, 0.0, 0.954]]).action == "ignored"  # the other voice alone never reaches that


def test_the_span_where_the_lips_moved_is_known():
    speaker, clock = room()
    assert speaker.presence.lips_span(0, 100) is None
    clock.t += 1
    first = clock.t
    for talking in (False, True, True, False, False):
        clock.t += 0.2
        speaker.presence.update({"camera": "on", "people": [p("p1", talking=talking).__dict__]})
        if talking:
            last = clock.t
    span = speaker.presence.lips_span(first, clock.t)
    assert span is not None and abs(span[1] - last) < 1e-9 and span[0] < span[1]
    assert speaker.presence.lips_span(first, clock.t, "p2") is None  # nobody else's lips moved


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
