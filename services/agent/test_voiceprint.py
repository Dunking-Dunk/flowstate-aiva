"""Plain-Python checks for voiceprint.py: run with `python test_voiceprint.py`, or with pytest. The speaker model itself is checked by tools/voice_check.py (it needs the model file)."""
import os

import numpy as np

from voiceprint import RATE, AudioTail, Ears


def piece(seconds: float, value: int = 1000) -> np.ndarray:
    return np.full(int(RATE * seconds), value, dtype=np.int16)


def test_cuts_one_sentence_out_of_the_microphone():
    tail = AudioTail(keep=25)
    for i in range(10):  # ten pieces of one second, arriving at t = 1 .. 10
        tail.push(piece(1.0, value=(i + 1) * 1000), at=float(i + 1))
    audio, seconds = tail.take(3.0, 6.0)  # a piece belongs to the sentence by its middle: those at 3.5 .. 5.5 are 4, 5, 6 -> values 4000..6000
    assert seconds == 3.0
    assert set(np.unique(np.round(audio * 32768)).astype(int)) == {4000, 5000, 6000}
    assert audio.dtype == np.float32 and abs(audio).max() <= 1.0


def test_nothing_heard_in_that_time_is_empty_not_an_error():
    tail = AudioTail()
    audio, seconds = tail.take(0, 5)
    assert len(audio) == 0 and seconds == 0.0
    tail.push(piece(1.0), at=100.0)
    assert tail.take(0, 5)[1] == 0.0


def test_old_audio_is_forgotten():
    tail = AudioTail(keep=5)
    for t in range(1, 20):
        tail.push(piece(0.5), at=float(t))
    assert len(tail.pieces) <= 6
    assert tail.take(0, 10)[1] == 0.0


def test_without_the_model_there_are_no_ears_and_no_crash():
    assert Ears.load(path="/no/such/model.onnx") is None
    os.environ["AIVA_VOICE_ID"] = "off"
    try:
        assert Ears.load() is None  # switched off by the setting, even when the file is there
    finally:
        del os.environ["AIVA_VOICE_ID"]


def test_a_scrap_of_sound_is_not_read():
    class Fake:  # an extractor that must never be called for half a second of nothing
        def create_stream(self):
            raise AssertionError("should not be asked")

    assert Ears(Fake()).embed(np.zeros(RATE // 4, dtype=np.float32)) is None


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
