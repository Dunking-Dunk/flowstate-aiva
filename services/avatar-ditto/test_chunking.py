"""Where a reply's voice is cut for the face (chunking.py). Run with `python test_chunking.py` or pytest; numpy only."""
import numpy as np

import chunking

RATE = 24000


def speech(seconds: float) -> np.ndarray:
    t = np.arange(int(seconds * RATE)) / RATE
    return (0.25 * np.sin(2 * np.pi * 180 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 3 * t)) * 32767).astype(np.int16)


def quiet(seconds: float) -> np.ndarray:
    return np.zeros(int(seconds * RATE), dtype=np.int16)


def test_too_little_voice_waits():
    assert chunking.find_cut(speech(1.0), RATE, first=True) is None
    assert chunking.find_cut(np.zeros(0, dtype=np.int16), RATE, first=True) is None


def test_the_first_piece_is_cut_in_the_first_pause_after_its_shortest_length():
    audio = np.concatenate([speech(0.6), quiet(0.3), speech(1.5), quiet(0.3), speech(2.0)])
    at = chunking.find_cut(audio, RATE, first=True)
    assert at is not None
    assert (0.6 + 0.3 + 1.5) * RATE < at < (0.6 + 0.3 + 1.5 + 0.3) * RATE  # the second pause: the first one is before the shortest first piece
    assert np.abs(audio[at - 100 : at + 100]).max() < 400  # in quiet, not in a word


def test_a_later_piece_is_longer():
    audio = np.concatenate([speech(1.5), quiet(0.3), speech(2.0), quiet(0.3), speech(1.0)])
    assert chunking.find_cut(audio, RATE, first=True) < 1.9 * RATE
    assert chunking.find_cut(audio, RATE, first=False) > 3.8 * RATE


def test_no_pause_means_waiting_then_cutting_at_the_longest_piece():
    assert chunking.find_cut(speech(4.0), RATE, first=False) is None
    at = chunking.find_cut(speech(5.0), RATE, first=False)
    assert at is not None and at <= chunking.MAX_S * RATE


def test_the_end_of_a_reply_is_left_whole_unless_it_is_long():
    assert chunking.find_cut(np.concatenate([speech(1.5), quiet(0.3), speech(1.5)]), RATE, first=True, final=True) is None
    long = np.concatenate([speech(3.0), quiet(0.3), speech(3.0)])
    assert chunking.find_cut(long, RATE, first=True, final=True) is not None


def test_the_voice_arriving_in_small_pieces_is_cut_into_pieces_that_make_the_whole_again():
    reply = np.concatenate([speech(1.6), quiet(0.3), speech(2.8), quiet(0.25), speech(2.4), quiet(0.3), speech(1.1)])
    pending, pieces, first = np.zeros(0, dtype=np.int16), [], True
    for i in range(0, len(reply), RATE // 2):  # half a second at a time
        pending = np.concatenate([pending, reply[i : i + RATE // 2]])
        while (at := chunking.find_cut(pending, RATE, first=first)) is not None:
            pieces.append(pending[:at])
            pending, first = pending[at:], False
    while (at := chunking.find_cut(pending, RATE, first=first, final=True)) is not None:
        pieces.append(pending[:at])
        pending, first = pending[at:], False
    pieces.append(pending)
    assert np.array_equal(np.concatenate(pieces), reply)  # nothing lost, nothing repeated
    assert len(pieces) >= 3
    assert len(pieces[0]) / RATE < 2.2  # the face can start after about the first second and a half of voice, not after all 8 s
    assert all(len(p) / RATE <= chunking.MAX_S + 0.05 for p in pieces)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
