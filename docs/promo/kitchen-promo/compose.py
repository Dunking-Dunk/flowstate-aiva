"""Build the finished promo video from the pieces. Needs Pillow and ffmpeg (pip install imageio-ffmpeg is enough).

    python compose.py WORK_DIR OUT.mp4 [--presenter WORK_DIR/presenter.mp4]

WORK_DIR holds what capture.py (shots/), make_voice.py (voice_master.wav, timeline.json) and the Kaggle render (presenter.mp4) made.
Without --presenter file the card shows the still photo, which is handy for checking the layout before the render is done.
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, FPS = 1920, 1080, 25
KIOSK_SCALE = 0.89                                   # kiosk screenshot is shown at 89 % inside the dark frame
KW, KH = int(W * KIOSK_SCALE), int(H * KIOSK_SCALE)  # 1708 x 961
KX, KY = (W - KW) // 2, 14
CARD = (272, 170, 752, 780)                          # presenter card, in kiosk (1920x1080) pixels
FONT = "C:/Windows/Fonts/segoeui.ttf"
FONT_B = "C:/Windows/Fonts/segoeuib.ttf"
OUTRO_PIP, OUTRO_PIP_Y = (300, 380), 500          # presenter picture-in-picture on the closing card
LABEL = "AI presenter \u00b7 demo data"


def ffmpeg_exe() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def font(size, bold=False):
    return ImageFont.truetype(FONT_B if bold else FONT, size)


def background() -> Image.Image:
    bg = Image.new("RGB", (W, H))
    px = bg.load()
    for y in range(H):
        for x in range(0, W, 4):
            t = (x / W * 0.45 + y / H * 0.55)
            c = (int(14 + 18 * t), int(20 + 26 * t), int(38 + 40 * t))
            for dx in range(4):
                if x + dx < W:
                    px[x + dx, y] = c
    return bg


def rounded_mask(size, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, fill=255)
    return m


def caption_pill(canvas: Image.Image, text: str):
    d = ImageDraw.Draw(canvas)
    f = font(34)
    tag = font(26, True)
    lines, cur = [], ""
    for w in text.split():
        t = (cur + " " + w).strip()
        if d.textlength(t, font=f) > 1300:
            lines.append(cur)
            cur = w
        else:
            cur = t
    lines.append(cur)
    tw = max(d.textlength(l, font=f) for l in lines)
    h = 30 + 46 * len(lines)
    w = int(tw) + 150
    x0, y0 = (W - w) // 2, H - 30 - h
    ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    od.rounded_rectangle((x0, y0, x0 + w, y0 + h), 22, fill=(14, 18, 32, 232), outline=(255, 255, 255, 40))
    od.text((x0 + 26, y0 + 16), "AIVA", font=tag, fill=(120, 170, 255, 255))
    for i, l in enumerate(lines):
        od.text((x0 + 120, y0 + 14 + 46 * i), l, font=f, fill=(245, 247, 252, 255))
    canvas.paste(Image.alpha_composite(canvas.convert("RGBA"), ov).convert("RGB"))


def label(canvas: Image.Image):
    d = ImageDraw.Draw(canvas)
    d.text((36, H - 52), LABEL, font=font(24), fill=(170, 182, 205))


def card_geometry():
    """Presenter card rect in final-frame pixels."""
    x0, y0, x1, y1 = CARD
    s = KIOSK_SCALE
    return int(KX + x0 * s), int(KY + y0 * s), int((x1 - x0) * s) // 2 * 2, int((y1 - y0) * s) // 2 * 2  # even sizes: video filters need them


def kiosk_frame(shot: Path, caption: str | None, photo: Image.Image, show_card=True) -> Image.Image:
    c = background()
    k = Image.open(shot).convert("RGB").resize((KW, KH), Image.LANCZOS)
    # shadow + rounded kiosk
    sh = Image.new("RGBA", (KW + 80, KH + 80), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((40, 50, KW + 40, KH + 50), 30, fill=(0, 0, 0, 150))
    sh = sh.filter(ImageFilter.GaussianBlur(22))
    c.paste(sh, (KX - 40, KY - 40), sh)
    c.paste(k, (KX, KY), rounded_mask((KW, KH), 26))
    if show_card:
        cx, cy, cw, ch = card_geometry()
        pad = 7
        card = Image.new("RGBA", (cw + 2 * pad + 60, ch + 2 * pad + 60), (0, 0, 0, 0))
        ImageDraw.Draw(card).rounded_rectangle((30, 38, 30 + cw + 2 * pad, 38 + ch + 2 * pad), 30, fill=(0, 0, 0, 120))
        card = card.filter(ImageFilter.GaussianBlur(14))
        c.paste(card, (cx - pad - 30, cy - pad - 30), card)
        ImageDraw.Draw(c).rounded_rectangle((cx - pad, cy - pad, cx + cw + pad, cy + ch + pad), 28, fill=(255, 255, 255))
        ph = photo.resize((cw, ch), Image.LANCZOS)
        c.paste(ph, (cx, cy), rounded_mask((cw, ch), 22))
        d = ImageDraw.Draw(c)
        d.rounded_rectangle((cx + 12, cy + ch - 52, cx + 210, cy + ch - 12), 14, fill=(14, 18, 32))
        d.text((cx + 26, cy + ch - 49), "Kitchen advisor", font=font(22, True), fill=(255, 255, 255))
    if caption:
        caption_pill(c, caption)
    label(c)
    return c


def title_card(text: str, sub: str | None = None) -> Image.Image:
    c = background()
    d = ImageDraw.Draw(c)
    f = font(78, True)
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if d.textlength(t, font=f) > 1500:
            lines.append(cur)
            cur = w
        else:
            cur = t
    lines.append(cur)
    y = H // 2 - 50 * len(lines) - (30 if sub else 0)
    for l in lines:
        d.text(((W - d.textlength(l, font=f)) / 2, y), l, font=f, fill=(246, 248, 253))
        y += 100
    if sub:
        d.text(((W - d.textlength(sub, font=font(36))) / 2, y + 20), sub, font=font(36), fill=(140, 170, 235))
    label(c)
    return c


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--presenter", type=Path)
    a = ap.parse_args()
    work = a.work.resolve()
    tl = json.loads((work / "timeline.json").read_text(encoding="utf-8"))
    script = json.loads((Path(__file__).with_name("script.json")).read_text(encoding="utf-8"))
    lines = {s["id"]: s.get("text") for s in script["scenes"]}
    lines[script["outro"]["id"]] = script["outro"]["text"]
    photo = Image.open(work / "kaggle_in" / "face_card.png").convert("RGB")
    frames = work / "frames"
    frames.mkdir(exist_ok=True)

    parts = []  # (png, seconds)
    intro = frames / "intro.png"
    title_card(script["intro"]["card"], "AIVA \u00b7 voice-first kiosk assistant").save(intro)
    parts.append((intro, script["intro"]["seconds"]))
    for i, s in enumerate(tl["segments"]):
        p = frames / f"seg{i:02d}.png"
        if s["shot"] == "outro":
            c = background()
            # last real screen, smaller, plus the closing message
            k = Image.open(work / "shots" / "k11.png").convert("RGB").resize((1040, 585), Image.LANCZOS)
            c.paste(k, (W - 1040 - 90, 150), rounded_mask(k.size, 22))
            d = ImageDraw.Draw(c)
            d.text((90, 150), "A person is", font=font(84, True), fill=(246, 248, 253))
            d.text((90, 250), "one tap away", font=font(84, True), fill=(120, 170, 255))
            d.text((90, 380), "Your team edits products and prices\nfrom one dashboard.", font=font(36), fill=(190, 200, 222), spacing=10)
            cw, ch = OUTRO_PIP
            ph = photo.resize((cw, ch), Image.LANCZOS)
            c.paste(ph, (90, OUTRO_PIP_Y), rounded_mask((cw, ch), 20))
            caption_pill(c, lines.get("L11"))
            label(c)
            c.save(p)
        else:
            show_card = True
            kiosk_frame(work / "shots" / f"{s['shot']}.png", lines.get(s["line"]) if s["line"] else None, photo, show_card).save(p)
        parts.append((p, s["dur"]))

    # 1. silent slideshow with exact durations
    ff = ffmpeg_exe()
    lst = work / "slides.txt"
    with lst.open("w", encoding="utf-8") as f:
        for png, dur in parts:
            f.write(f"file '{png.as_posix()}'\nduration {dur}\n")
        f.write(f"file '{parts[-1][0].as_posix()}'\n")
    slides = work / "slides.mp4"
    subprocess.run([ff, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-vf", f"fps={FPS},format=yuv420p",
                    "-c:v", "libx264", "-preset", "medium", "-crf", "18", str(slides)], check=True)

    # 2. overlay the presenter clip on the card for the kiosk part (and the outro corner)
    intro_s = script["intro"]["seconds"]
    cx, cy, cw, ch = card_geometry()
    final_in = slides
    cmd = [ff, "-y", "-loglevel", "error", "-i", str(slides)]
    if a.presenter:
        mask = work / "card_mask.png"
        rounded_mask((cw, ch), 22).save(mask)
        o_cw, o_ch = OUTRO_PIP
        omask = work / "outro_mask.png"
        rounded_mask((o_cw, o_ch), 20).save(omask)
        outro_start = intro_s + tl["kiosk_seconds"]
        cmd += ["-i", str(a.presenter), "-loop", "1", "-i", str(mask), "-loop", "1", "-i", str(omask)]
        fc = (
            f"[1:v]fps={FPS},scale={cw}:{ch}:force_original_aspect_ratio=increase,crop={cw}:{ch},setpts=PTS+{intro_s}/TB[p1];"
            f"[2:v]format=gray,scale={cw}:{ch}[m1];[p1][m1]alphamerge[pk];"
            f"[1:v]fps={FPS},scale={o_cw}:{o_ch}:force_original_aspect_ratio=increase,crop={o_cw}:{o_ch},setpts=PTS+{intro_s}/TB[p2];"
            f"[3:v]format=gray,scale={o_cw}:{o_ch}[m2];[p2][m2]alphamerge[po];"
            f"[0:v][pk]overlay={cx}:{cy}:eof_action=pass:enable='between(t,{intro_s},{outro_start})'[v1];"
            f"[v1][po]overlay=90:{OUTRO_PIP_Y}:eof_action=pass:enable='gte(t,{outro_start})'[v]"
        )
    # audio starts when the kiosk appears, after the silent title card
    cmd += ["-itsoffset", str(intro_s), "-i", str(work / "voice_master.wav")]
    aidx = 4 if a.presenter else 1
    if a.presenter:
        cmd += ["-filter_complex", fc, "-map", "[v]"]
    else:
        cmd += ["-map", "0:v"]
    cmd += ["-map", f"{aidx}:a", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k", "-shortest", str(a.out)]
    subprocess.run(cmd, check=True)
    print("wrote", a.out, round(a.out.stat().st_size / 1e6, 1), "MB")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
