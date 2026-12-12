"""Where to cut a reply's voice into pieces the face can be drawn from while the earlier pieces are already playing.

Ditto draws a piece faster than the piece takes to say (about 1.6 times), so the face can start on the first piece and stay ahead of the voice for the rest.
A cut goes in a pause between words (the middle of a stretch of quiet), so the small jump of the head at the join falls where nobody is speaking. The first
piece is short, so the face starts early; the later ones are longer, because every piece costs a little set-up time. Numpy only, so it is testable without a GPU.
"""
import numpy as np

FIRST_S = 1.2  # the shortest first piece
NEXT_S = 2.5  # the shortest later piece
MAX_S = 4.5  # no piece is longer than this, pause or not
PAUSE_S = 0.12  # a quiet stretch this long is a pause between words
STEP_S = 0.02  # the unit the voice is looked at in
QUIET = 0.012  # a unit this quiet (RMS, full scale 1.0) is a pause, if it is also quiet next to the loudest part of the piece
QUIET_SHARE = 0.12


def find_cut(pcm: np.ndarray, rate: int, first: bool, final: bool = False) -> int | None:
    """The sample to cut `pcm` (16-bit mono) at, or None to wait for more voice. `first` is whether no piece of this reply has been cut yet. `final` is the end of the
    reply, which is left whole when it is short enough, and cut at its pauses when it is not."""
    step = max(1, int(STEP_S * rate))
    n = len(pcm) // step
    least = int((FIRST_S if first else NEXT_S) * rate)
    most = int(MAX_S * rate)
    if final and len(pcm) <= most:
        return None
    if len(pcm) < least + int(PAUSE_S * rate):
        return None
    x = pcm[: n * step].astype(np.float32).reshape(n, step) / 32768.0
    rms = np.sqrt(np.mean(x * x, axis=1))
    quiet = rms < max(QUIET, QUIET_SHARE * float(rms.max()))
    need = max(1, int(round(PAUSE_S / STEP_S)))
    run = 0
    for i in range(n):
        run = run + 1 if quiet[i] else 0
        if run >= need:
            mid = (i - run // 2) * step  # the middle of the pause so far
            if mid >= least:
                return mid
    if len(pcm) >= most:  # no pause in sight: the quietest moment in the allowed stretch
        lo, hi = least // step, min(n, most // step)
        if hi > lo:
            return (lo + int(np.argmin(rms[lo:hi]))) * step
        return most
    return None
