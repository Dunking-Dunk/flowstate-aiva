"""Voice signatures: a short stretch of the customer's speech turned into a list of numbers that is alike for the same person and different for another
(sherpa-onnx with a speaker model). speaker.py compares them. Nothing here is stored: a signature lives in memory for one visit.

Both parts are optional. Without the model file or the sherpa-onnx package `Ears.load()` returns None and the agent decides on the camera alone.
"""
from __future__ import annotations

import logging
import os
import time
from collections import deque
from typing import Callable

import numpy as np

log = logging.getLogger("aiva.voiceprint")

RATE = 16000  # what the speaker model reads
DEFAULT_MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "wespeaker_en_voxceleb_resnet34_LM.onnx")
FRAME = int(RATE * 0.03)
QUIET = 0.006  # loudness (RMS, full scale 1.0) under which a 30 ms frame is never speech


def speech_only(audio: np.ndarray) -> tuple[np.ndarray, float]:
    """The audio from the first loud frame to the last, and how many seconds of it are loud. The silence round a short word must not count as speech:
    a voice signature made mostly of silence matches nobody."""
    n = len(audio) // FRAME
    if n == 0:
        return audio[:0], 0.0
    rms = np.sqrt((audio[: n * FRAME].reshape(n, FRAME) ** 2).mean(axis=1))
    loud = np.flatnonzero(rms >= max(QUIET, 0.15 * float(np.percentile(rms, 95))))
    if not len(loud):
        return audio[:0], 0.0
    return audio[loud[0] * FRAME : (loud[-1] + 1) * FRAME], len(loud) * FRAME / RATE


class AudioTail:
    """The last few seconds of the customer's microphone, each piece stamped with when it arrived, so the audio of one spoken sentence can be cut out afterwards."""

    def __init__(self, keep: float = 25.0, clock: Callable[[], float] = time.monotonic) -> None:
        self.keep = keep
        self.clock = clock
        self.pieces: deque[tuple[float, np.ndarray]] = deque()  # (when its last sample arrived, 16 kHz mono int16)

    def push(self, samples: np.ndarray, at: float | None = None) -> None:
        now = self.clock() if at is None else at
        self.pieces.append((now, samples))
        while self.pieces and now - self.pieces[0][0] > self.keep:
            self.pieces.popleft()

    def take(self, start: float, end: float) -> tuple[np.ndarray, float]:
        """The speech between two moments as floats (-1 to 1), with the silence at both ends cut off, and how many seconds of it are speech."""
        parts = [s for at, s in self.pieces if start <= at - len(s) / RATE * 0.5 <= end]  # a piece belongs to the sentence by its middle
        if not parts:
            return np.zeros(0, dtype=np.float32), 0.0
        return speech_only(np.concatenate(parts).astype(np.float32) / 32768.0)


# Extra models listed after the first one. Three different networks make different mistakes, so a voice has to look alike to all of them: on the test voices
# (clean, short, noisy and far-away copies) the average of their scores made 35-45 % fewer wrong calls than the one model alone. Any that is missing is skipped.
EXTRA_MODELS = ("wespeaker_en_voxceleb_CAM++_LM.onnx", "3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx")


class Ears:
    """The speaker models, loaded once per process. A voice's signature is the models' signatures joined, each scaled to length 1/sqrt(n): the cosine of two such
    signatures is then exactly the average of the models' own cosines, so everything that compares or averages signatures works unchanged."""

    def __init__(self, extractors) -> None:  # noqa: ANN001  (sherpa_onnx.SpeakerEmbeddingExtractor, or a list of them)
        self.extractors = list(extractors) if isinstance(extractors, (list, tuple)) else [extractors]
        self.extractor = self.extractors[0]

    @classmethod
    def load(cls, path: str | None = None, threads: int = 1) -> "Ears | None":
        if os.environ.get("AIVA_VOICE_ID", "").strip().lower() in ("0", "off", "false", "no"):
            return None
        explicit = path or os.environ.get("AIVA_SPEAKER_MODEL", "").strip()
        path = explicit or DEFAULT_MODEL
        if not os.path.exists(path):
            log.info("voice ID is off: no speaker model at %s", path)
            return None
        paths = [path]
        if not explicit and os.environ.get("AIVA_VOICE_ENSEMBLE", "1").strip().lower() not in ("0", "off", "false", "no"):
            paths += [q for q in (os.path.join(os.path.dirname(path), n) for n in EXTRA_MODELS) if os.path.exists(q)]
        try:
            import sherpa_onnx

            extractors = []
            for q in paths:
                config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=q, num_threads=threads, debug=False, provider="cpu")
                if not config.validate():
                    if q == path:
                        log.warning("voice ID is off: the speaker model settings are not valid")
                        return None
                    log.warning("an extra speaker model is not valid and is left out: %s", os.path.basename(q))
                    continue
                extractors.append(sherpa_onnx.SpeakerEmbeddingExtractor(config))
            log.info("voice ID models: %d (%s)", len(extractors), ", ".join(os.path.basename(q) for q in paths[: len(extractors)]))
            return cls(extractors)
        except Exception as e:  # noqa: BLE001 - a missing package or a broken model must never stop the agent
            log.warning("voice ID is off: %s: %s", type(e).__name__, e)
            return None

    def embed(self, audio: np.ndarray) -> list[float] | None:
        """The signature of one stretch of speech, or None when there is nothing to read."""
        if len(audio) < RATE // 2:
            return None
        parts: list[np.ndarray] = []
        for extractor in self.extractors:
            stream = extractor.create_stream()
            stream.accept_waveform(sample_rate=RATE, waveform=audio)
            stream.input_finished()
            if not extractor.is_ready(stream):
                return None
            v = np.asarray(extractor.compute(stream), dtype=np.float32)
            norm = float(np.linalg.norm(v))
            if norm == 0.0:
                return None
            parts.append(v / norm / np.sqrt(len(self.extractors)))
        return np.concatenate(parts).astype(float).tolist()
