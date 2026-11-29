"""Makes the idle loop for the avatar from ONE still photo: a seamless few seconds of subtle breathing and head movement.

Why: the renderer shows the avatar's own frames whenever nobody is speaking, cycling through them. An avatar built from a single
photo has a single frame, so the face freezes into a picture between sentences. With many slightly different frames it stays alive,
and the mouth is blended into each of them while speaking.

    python tools/make_idle_frames.py input/face_square.png input/idle_frames [frames=100]

Then build the avatar from the folder (see README: "Make the face"), passing the folder to --file instead of the photo.
The motion is a few pixels of sway, a fraction of a degree of tilt and about 1% of breathing, all with the same period, so the
loop has no seam. Real video of the person would look more natural still; this is what a single photo allows.
"""
from __future__ import annotations

import math
import os
import sys

from PIL import Image


def frame(img: Image.Image, t: float) -> Image.Image:
    w, h = img.size
    cx, cy = w / 2, h / 2
    tau = 2 * math.pi * t
    dx = 3.0 * math.sin(tau)
    dy = 3.4 * math.sin(tau + 1.1)
    rot = math.radians(0.45 * math.sin(tau + 2.0))
    scale = 1.014 + 0.007 * math.sin(tau + 0.4)  # always above 1, so no empty border ever shows
    cos, sin = math.cos(rot) / scale, math.sin(rot) / scale
    # PIL's affine maps each OUTPUT pixel to the INPUT pixel: rotate and scale about the centre, then shift
    a, b = cos, sin
    d, e = -sin, cos
    c = cx - a * (cx + dx) - b * (cy + dy)
    f = cy - d * (cx + dx) - e * (cy + dy)
    return img.transform((w, h), Image.AFFINE, (a, b, c, d, e, f), resample=Image.BICUBIC)


def main() -> None:
    src, out = sys.argv[1], sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 100
    img = Image.open(src).convert("RGB")
    os.makedirs(out, exist_ok=True)
    for i in range(n):
        frame(img, i / n).save(os.path.join(out, f"{i:08d}.png"))
    print(f"wrote {n} frames ({n / 25:.1f} s at 25 fps) to {out}")


if __name__ == "__main__":
    main()
