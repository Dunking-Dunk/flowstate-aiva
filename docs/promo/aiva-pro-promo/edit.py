"""Cut the recorded kiosk sessions into the promo: a fast-cut opening of people asking in their own languages, then smooth glides and
cross-fades, captions, title cards, the voices and an original music bed.

    python edit.py WORK_DIR OUT.mp4 [--stills DIR]

WORK_DIR holds what voices.py (voices/), record.py (rec/) and capture_admin.py (shots/) made, plus the AI presenter clip rendered with ../ditto-cloud
(presenter_aiva.mp4) and where each of her lines sits in it (aiva_offsets.json: line id -> [offset s, duration s]), plus a second clip of her for the face
window on the kiosk (kiosk_aiva.mp4 and kiosk_offsets.json; it starts with a few silent seconds, used while she listens), her later lines
(aiva_more.mp4 and aiva_more_offsets.json) and the three people of the opening (young.mp4, man.mp4, elder.mp4, each rendered from the
photo and the line with 0.3 s of silence before it). --stills DIR saves one picture from the middle of every shot instead of rendering the
video, to check the cut quickly. Needs numpy, opencv, Pillow, imageio-ffmpeg and playwright with Chrome (Tamil and Hindi captions).
"""
import argparse
import bisect
import io
import json
import math
import subprocess
import wave
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SR = 1920, 1080, 25, 48000
FONT, FONT_B, FONT_H = "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/seguibl.ttf"
BLUE, AMBER = (84, 148, 255), (255, 190, 80)
METER = 66                     # room for the voice meter in a caption

# Parts of the 1920x1080 kiosk screen the camera can go to: (x, y, width); the height follows 16:9.
WIDE = (0, 0, 1920)
PUSH = (80, 45, 1760)
AIVA = (0, 150, 1420)          # her window, with the start of the order panel
AIVA_IN = (30, 180, 1180)
PANEL = (775, 100, 1145)       # top of the order panel (starts to the right of her window, so her face is never half in the shot)
PANEL_LOW = (775, 436, 1145)   # its buttons

# Where each tapped button is on the recorded screen (read off the recordings).
TAPS = {"c_done": (1377, 981), "k_done": (1377, 981), "h_lang": (1479, 408), "t_lang": (1655, 408)}   # the only presses left: everything else is spoken

# Captions where the written form reads better than the spoken one.
CAPTIONS = {"c_ask_a": "Kept seats C4 and C5 for the 7:15 pm show. Say yes, or pick another time.", "c_seats_a": "Popcorn and cola for ₹260 more. Yes or no?", "c_yes_a": "Two tickets and the combo, ₹600. Shall I book it?",
            "k_ask_c": "I need a mixer grinder under ₹7,000.", "k_compare_a": "The 750 W has double the warranty. The 500 W saves you ₹1,500.",
            "k_choose_a": "Good choice! An extra chutney jar, ₹599 more. Yes or no?", "k_stove_a": "Two stoves fit. The 3 burner has a glass top and auto ignition.",
            "k_stove_pick_a": "Add the gas hose and lighter set for ₹399?", "k_hose_a": "Total ₹10,478. Shall I go ahead?",
            "h_ask_c": "Do ticket chahiye, Marina Nights.", "h_ask_a": "7:15 pm show ke liye C2, C3 rakhi hain. Haan boliye, ya doosri seat chuniye.",
            "t_ask_a": "7:15 pm காட்சிக்கு C4, C5 வைத்துள்ளேன். ஆம் என்று சொல்லுங்கள், அல்லது வேறு இருக்கையைத் தொடுங்கள்."}


def font(size, path=FONT):
    return ImageFont.truetype(path, size)


class Scene:
    """One recorded session: frames named by their time, the events, and when the screen answered each action."""

    def __init__(self, work: Path, name: str):
        d = json.loads((work / "rec" / f"{name}.json").read_text(encoding="utf-8"))
        frames = sorted((float(f.stem) - d["t0_epoch"], str(f)) for f in (work / "rec" / name).glob("*.jpg"))
        self.times, self.files = [t for t, _ in frames], [f for _, f in frames]
        self.ev = {e["id"]: e for e in d["events"]}
        self.face = next((e["face"] for e in d["events"] if e.get("face")), None)   # x, y, width, height of her window

    def at(self, t: float) -> np.ndarray:
        i = max(0, bisect.bisect_right(self.times, t) - 1)
        return load(self.files[i])

    def answered(self, sid: str) -> float:
        """The first moment after the action when the order panel has visibly changed."""
        e = self.ev[sid]
        acted = e.get("t_send", e.get("t_tap", e["t_start"]))
        before = load(self.files[max(0, bisect.bisect_right(self.times, acted) - 1)])[90:1060, 1010:1900:4].astype(np.int16)
        for i in range(bisect.bisect_right(self.times, acted), len(self.times)):
            if self.times[i] > e["t_end"]:
                break
            if np.abs(load(self.files[i])[90:1060, 1010:1900:4].astype(np.int16) - before).mean() > 6:
                return self.times[i] + 0.3  # past the fade-in
        return acted + 0.6


@lru_cache(maxsize=96)
def load(path: str) -> np.ndarray:
    im = cv2.imread(path)
    if im.shape[1] != W or im.shape[0] != H:
        im = cv2.resize(im, (W, H), interpolation=cv2.INTER_CUBIC)
    im[0:14, 0:14] = im[0:14, 20:34]  # the recorder's sync square
    return cv2.cvtColor(im, cv2.COLOR_BGR2RGB)


def ease(p: float) -> float:
    p = min(1.0, max(0.0, p))
    return p * p * (3 - 2 * p)


def camera(img: np.ndarray, a, b, p: float) -> np.ndarray:
    q = ease(p)
    x, y, w = (a[i] + (b[i] - a[i]) * q for i in range(3))
    s = W / w
    m = np.float32([[s, 0, -x * s], [0, s, -y * s]])
    return cv2.warpAffine(img, m, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def blend(base: np.ndarray, over: Image.Image, alpha: float = 1.0, dy: int = 0):
    o = np.asarray(over)
    if dy:
        o = np.roll(o, dy, axis=0)
    ys, xs = np.nonzero(o[:, :, 3])
    if not len(ys):
        return
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    part = o[y0:y1, x0:x1]
    k = part[:, :, 3:4].astype(np.float32) / 255.0 * alpha
    base[y0:y1, x0:x1] = (base[y0:y1, x0:x1] * (1 - k) + part[:, :, :3] * k).astype(np.uint8)


_chrome = []


def shaped_caption(who: str, colour: tuple, text: str, top: bool) -> tuple:
    """The same caption box as below, drawn by Chrome, which puts Tamil and Devanagari vowel signs where they belong."""
    from playwright.sync_api import sync_playwright

    if not _chrome:
        pw = sync_playwright().start()
        browser = pw.chromium.launch(channel="chrome", headless=True)
        _chrome.extend([pw, browser, browser.new_page(viewport={"width": W, "height": H})])
    page = _chrome[2]
    rgb = ",".join(map(str, colour))
    place = "top:40px" if top else "bottom:46px"
    page.set_content(f"""<meta charset="utf-8"><body style="margin:0;width:{W}px;height:{H}px;background:transparent">
<div style="position:absolute;{place};left:0;right:0;display:flex;justify-content:center">
<div style="display:flex;align-items:flex-start;padding:15px 36px 15px 28px;background:rgba(12,16,30,.925);border:2px solid rgba({rgb},.59);
border-radius:24px;font-family:'Segoe UI','Nirmala UI'">
<span style="font:700 26px 'Segoe UI';line-height:56px;color:rgb({rgb})">{who}</span><span id="m" style="width:{METER + 32}px;height:56px"></span>
<span style="font-size:38px;line-height:56px;color:#f6f8fd;max-width:1350px">{text}</span></div></div>""")
    page.evaluate("document.fonts.ready.then(() => 1)")
    box = page.locator("#m").bounding_box()
    ov = Image.open(io.BytesIO(page.screenshot(omit_background=True))).convert("RGBA")
    return ov, (int(box["x"] + 18), int(box["y"] + box["height"] / 2), colour)


@lru_cache(maxsize=64)
def caption(role: str, text: str, top: bool) -> Image.Image:
    who, colour = ("AIVA", BLUE) if role == "aiva" else ("CUSTOMER", AMBER)
    if any("\u0900" <= ch <= "\u0dff" for ch in text):
        return shaped_caption(who, colour, text, top)
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f, tag = font(40), font(26, FONT_B)
    lines, cur = [], ""
    for word in text.split():
        t = f"{cur} {word}".strip()
        if d.textlength(t, font=f) > 1350:
            lines.append(cur)
            cur = word
        else:
            cur = t
    lines.append(cur)
    tagw = d.textlength(who, font=tag)
    wide = int(max(d.textlength(x, font=f) for x in lines) + tagw + METER + 100)
    high = 34 + 52 * len(lines)
    x0, y0 = (W - wide) // 2, 40 if top else H - 46 - high
    d.rounded_rectangle((x0, y0, x0 + wide, y0 + high), 24, fill=(12, 16, 30, 236), outline=colour + (150,), width=2)
    d.text((x0 + 30, y0 + 28), who, font=tag, fill=colour)
    for i, line in enumerate(lines):
        d.text((x0 + 62 + tagw + METER, y0 + 14 + 52 * i), line, font=f, fill=(246, 248, 253))
    return ov, (int(x0 + 48 + tagw), int(y0 + 43), colour)


def meter(frame: np.ndarray, at: tuple, level: float, t: float):
    """Five bars that move with the voice, so it reads as talk and not as subtitles."""
    x, y, colour = at
    for i, weight in enumerate((0.55, 0.85, 1.0, 0.75, 0.5)):
        h = 3 + int(18 * level * weight * (0.65 + 0.35 * math.sin(t * 17 + i * 2.1)))
        frame[y - h : y + h, x + i * 11 : x + i * 11 + 6] = colour


@lru_cache(maxsize=16)
def chip(text: str) -> Image.Image:
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f = font(30, FONT_B)
    wide = int(d.textlength(text, font=f)) + 56
    d.rounded_rectangle((36, 140, 36 + wide, 196), 28, fill=(36, 99, 235, 245))
    d.text((64, 146), text, font=f, fill=(255, 255, 255))
    return ov


def footer() -> Image.Image:
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f = font(20)
    text = "Demo data · AI presenter and AI voices"
    wide = int(d.textlength(text, font=f)) + 24
    d.rounded_rectangle((W - wide - 14, H - 40, W - 14, H - 10), 10, fill=(10, 14, 26, 170))
    d.text((W - wide - 2, H - 39), text, font=f, fill=(225, 230, 240))
    return ov


@lru_cache(maxsize=1)
def backdrop() -> np.ndarray:
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    base = np.zeros((H, W, 3), np.float32)
    base[:] = (9, 13, 28)
    for cx, cy, r, col in ((420, 260, 900, (30, 62, 140)), (1600, 900, 800, (70, 38, 122))):
        k = np.clip(1 - np.hypot(x - cx, y - cy) / r, 0, 1)[..., None] ** 2
        base += k * np.float32(col)
    return np.clip(base, 0, 255).astype(np.uint8)


LOGO = Path(__file__).resolve().parents[2] / "brand" / "aiva-logo-on-dark.png"


@lru_cache(maxsize=8)
def logo_layer(height: int, x: int, y: int) -> Image.Image:
    """The logo on a clear full frame. x < 0 centres it."""
    art = Image.open(LOGO).convert("RGBA")
    art = art.crop(art.getbbox())
    art = art.resize((round(art.width * height / art.height), height), Image.LANCZOS)
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ov.paste(art, ((W - art.width) // 2 if x < 0 else x, y))
    return ov


def end_card(t: float, line: str) -> np.ndarray:
    frame = backdrop().copy()
    p = ease(t / 0.35)
    blend(frame, logo_layer(260, -1, 330), p, int((1 - p) * 46))
    f = font(56, FONT_H)
    x = int((W - f.getlength(line)) / 2)
    q = ease((t - 0.25) / 0.3)
    if q > 0:
        blend(frame, word_layer(line, 56, x, 680, (170, 184, 214)), q, int((1 - q) * 34))
    return frame


@lru_cache(maxsize=64)
def word_layer(text: str, size: int, x: int, y: int, colour: tuple) -> Image.Image:
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(ov).text((x, y), text, font=font(size, FONT_H), fill=colour)
    return ov


def title(lines, t: float) -> np.ndarray:
    """Big words that rise in one after another on the brand backdrop. `lines` is [(text, size, colour)]."""
    frame = backdrop().copy()
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    total = sum(int(s * 1.35) for _, s, _ in lines)
    y, n = (H - total) // 2 - 20, 0
    for text, size, colour in lines:
        f = font(size, FONT_H)
        x = (W - probe.textlength(text, font=f)) / 2
        for word in text.split():
            p = ease((t - 0.07 * n) / 0.28)
            if p > 0:
                blend(frame, word_layer(word, size, int(x), y, colour), p, int((1 - p) * 46))
            x += probe.textlength(word + " ", font=f)
            n += 1
        y += int(size * 1.35)
    bar = int(260 * ease((t - 0.2) / 0.5))
    if bar:
        frame[y + 14 : y + 20, (W - bar) // 2 : (W + bar) // 2] = BLUE
    return frame


class Presenter:
    """The AI woman rendered by Ditto. Frames are read in order almost always, so seek only when they are not."""

    def __init__(self, path: Path):
        self.cap = cv2.VideoCapture(str(path))
        self.n = int(self.cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not self.n:
            raise SystemExit(f"cannot read {path}")
        self.next, self.last = 0, (-1, None)

    def at(self, t: float) -> np.ndarray:
        i = min(self.n - 1, max(0, int(t * 25)))
        if i != self.last[0]:
            if i != self.next:
                self.cap.set(cv2.CAP_PROP_POS_FRAMES, i)
            ok, f = self.cap.read()
            if ok:
                self.last, self.next = (i, cv2.cvtColor(f, cv2.COLOR_BGR2RGB)), i + 1
        return self.last[1]


CARD = (1020, 40, 790, 1000)   # x, y, width, height of the presenter's card


@lru_cache(maxsize=1)
def card_mask() -> np.ndarray:
    m = Image.new("L", CARD[2:], 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, CARD[2] - 1, CARD[3] - 1), 46, fill=255)
    return (np.asarray(m).astype(np.float32) / 255.0)[..., None]


def wrapped(text: str, f, width: int) -> list:
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    lines, cur = [], ""
    for word in text.split():
        t = f"{cur} {word}".strip()
        if cur and probe.textlength(t, font=f) > width:
            lines.append(cur)
            cur = word
        else:
            cur = t
    return lines + [cur]


@lru_cache(maxsize=4)
def window_mask(w: int, h: int) -> np.ndarray:
    m = Image.new("L", (w * 4, h * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), 32 * 4, fill=255)
    return (np.asarray(m.resize((w, h), Image.LANCZOS)).astype(np.float32) / 255.0)[..., None]


class Cut:
    """The list of shots, in order, and everything heard over them."""

    def __init__(self, work: Path):
        self.work, self.shots, self.sounds, self.t = work, [], [], 0.0
        self.scenes = {n: Scene(work, n) for n in ("cinema", "kitchen", "hinglish", "tamil")}
        self.lines = json.loads((Path(__file__).with_name("lines.json")).read_text(encoding="utf-8"))["lines"]
        self.presenter = Presenter(work / "presenter_aiva.mp4")
        self.offsets = json.loads((work / "aiva_offsets.json").read_text(encoding="utf-8"))
        self.kiosk = Presenter(work / "kiosk_aiva.mp4")
        self.kiosk_offsets = json.loads((work / "kiosk_offsets.json").read_text(encoding="utf-8"))
        self.more = Presenter(work / "aiva_more.mp4")
        self.more_offsets = json.loads((work / "aiva_more_offsets.json").read_text(encoding="utf-8"))
        self.idle = [self.kiosk.at(i / FPS).copy() for i in range(5, 90)]

    def clip_of(self, lid: str) -> tuple:
        """(clip, offset, duration) of her line; the newest render wins."""
        if lid in self.more_offsets:
            return (self.more, *self.more_offsets[lid])
        if lid in self.kiosk_offsets:
            return (self.kiosk, *self.kiosk_offsets[lid])
        return (self.presenter, *self.offsets[lid])

    def in_window(self, img: np.ndarray, rect, line, now: float) -> np.ndarray:
        """Her moving face inside the window the app drew. `line` is (line id, when it began) while she is speaking."""
        said = now - line[1] if line else -1.0
        if said >= -0.1:
            src, off, dur = self.clip_of(line[0])
            face = src.at(off + min(max(said, 0.0), dur + 0.3))
        else:  # listening: a slow back and forth through the silent frames
            n = len(self.idle) - 1
            k = int(now * FPS) % (2 * n)
            face = self.idle[k if k <= n else 2 * n - k]
        x, y, w, h = rect
        face = cv2.resize(face, (w, h), interpolation=cv2.INTER_AREA)
        out, k = img.copy(), window_mask(w, h)
        out[y : y + h, x : x + w] = (out[y : y + h, x : x + w] * (1 - k) + face * k).astype(np.uint8)
        return out

    def dur(self, lid: str) -> float:
        with wave.open(str(self.work / "voices" / f"{lid}.wav"), "rb") as w:
            return w.getnframes() / w.getframerate()

    def speak(self, lid: str, at: float):
        self.sounds.append(("voice", at, lid))

    def add(self, length: float, draw, *, say: str | None = None, say_at: float = 0.12, cap: str | None = None, top=False, tag: str | None = None, fade=0.45, sfx=None, scene=None, cam_end=None):
        shot = {"start": self.t, "len": length, "draw": draw, "cap": None, "top": top, "tag": tag, "fade": fade if self.shots else 0.0, "scene": scene, "cam_end": cam_end}
        if say:
            self.speak(say, self.t + say_at)
            cap = cap or say
        if cap:
            line = self.lines[cap]
            shot["cap"] = (line["role"], CAPTIONS.get(cap, line["text"]))
        if sfx:
            self.sounds.append((sfx, self.t, None))
        self.shots.append(shot)
        self.t += length

    def card(self, length: float, lines, **kw):
        self.add(length, lambda t, _l: title(lines, t), sfx="whoosh", **kw)

    def clip(self, scene: str, t0: float, length: float, a, b=None, *, speed=1.0, stop: float | None = None, tap: str | None = None, line=None, **kw):
        sc, b, start = self.scenes[scene], b or a, self.t
        # two shots of the same screen in a row: the camera glides on from where it was instead of jumping
        came = self.shots[-1]["cam_end"] if self.shots and self.shots[-1]["scene"] == scene else None
        glide = min(0.8, length * 0.8)

        def draw(t, total):
            src = t0 + t * speed
            if stop is not None:
                src = min(src, stop)
            img = sc.at(src)
            if sc.face:
                img = self.in_window(img, tuple(sc.face), line, start + t)
            if tap:
                age = src - (sc.ev[tap]["t_tap"] - 0.3)
                if 0 <= age < 0.5 and tap in TAPS:
                    img = img.copy()
                    x, y = TAPS[tap]
                    over = img.copy()
                    cv2.circle(over, (x, y), int(22 + 100 * age), BLUE, 7, cv2.LINE_AA)
                    cv2.circle(over, (x, y), 24, BLUE, -1, cv2.LINE_AA)
                    img = cv2.addWeighted(over, 0.75 * (1 - age), img, 1 - 0.75 * (1 - age), 0)
            q = ease(t / total)
            rect = tuple(a[i] + (b[i] - a[i]) * q for i in range(3))
            if came and t < glide:
                k = ease(t / glide)
                rect = tuple(came[i] + (rect[i] - came[i]) * k for i in range(3))
            draw.rect = rect
            return camera(img, rect, rect, 0.0)

        draw.rect = a
        self.add(length, draw, scene=scene, cam_end=b, fade=0.25 if came else 0.45, **kw)

    def still(self, name: str, length: float, a, b, **kw):
        img = load(str(self.work / "shots" / f"{name}.png"))
        self.add(length, lambda t, total: camera(img, a, b, t / total), **kw)

    def host(self, lid: str, length: float, kicker: str, words: str, *, at: float | None = None, size=92, logo=False, **kw):
        """The presenter says line `lid`; `at` is when that line began, for cutting back to her in the middle of it."""
        began = self.t + 0.12 if at is None else at
        if at is None:
            self.speak(lid, began)
        start = self.t
        src, off, dur = self.clip_of(lid)
        f = font(size, FONT_H)
        rows = wrapped(words, f, 850)
        step = int(size * 1.18)
        top = (H - step * len(rows) - 90) // 2
        x, y, w, h = CARD

        def draw(t, total):
            frame = backdrop().copy()
            said = min(dur + 0.3, max(-0.3, start + t - began))   # outside her line she is in the pause before or after it
            face = src.at(off + said)
            fh, fw = face.shape[:2]
            s = max(w / fw, h / fh) * (1.0 + 0.04 * t / total)
            m = np.float32([[s, 0, w / 2 - fw / 2 * s], [0, s, (h - fh * s) * 0.3]])
            card = cv2.warpAffine(face, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            k = card_mask()
            frame[y : y + h, x : x + w] = (frame[y : y + h, x : x + w] * (1 - k) + card * k).astype(np.uint8)
            if logo:
                blend(frame, logo_layer(116, 110, top - 176), ease(t / 0.3))
            blend(frame, word_layer(kicker, 36, 110, top, BLUE), ease(t / 0.25))
            n = 0
            for r, row in enumerate(rows):
                px = 110.0
                for word in row.split():
                    p = ease((t - 0.08 - 0.06 * n) / 0.26) if at is None else 1.0
                    if p > 0:
                        blend(frame, word_layer(word, size, int(px), top + 74 + step * r, (246, 248, 253)), p, int((1 - p) * 34))
                    px += f.getlength(word + " ")
                    n += 1
            return frame

        self.add(length, draw, **kw)
        return began

    def person(self, name: str, lid: str, language: str):
        """Someone at a counter, asking in their own language: two quick framings, hard cuts."""
        src = Presenter(self.work / f"{name}.mp4")
        total = self.dur(lid) + 0.24
        split = round(total * 0.52 * FPS) / FPS
        for part, (zoom, length) in enumerate(((1.02, split), (1.22, total - split))):
            def draw(t, of, zoom=zoom, skip=0.0 if part == 0 else split):
                face = src.at(0.16 + skip + t)
                if face.shape[1] != W or face.shape[0] != H:
                    face = cv2.resize(face, (W, H), interpolation=cv2.INTER_CUBIC)
                z = zoom + 0.04 * t / of
                m = np.float32([[z, 0, W / 2 * (1 - z)], [0, z, H * 0.36 * (1 - z)]])
                return cv2.warpAffine(face, m, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

            if part == 0:
                self.speak(lid, self.t + 0.14)
            self.add(length, draw, cap=lid, tag=language, fade=0.0, sfx="whoosh" if part == 0 else None)

    def answering(self, lid: str, tag: str):
        """AIVA, the fourth voice of the opening: sharp in the middle, a soft copy of the same picture behind."""
        src, off, dur = self.clip_of(lid)
        total = dur + 0.75
        x, y, w, h = (W - CARD[2]) // 2, CARD[1], CARD[2], CARD[3]

        def draw(t, of):
            face = src.at(off - 0.16 + min(t, dur + 0.45))
            fh, fw = face.shape[:2]
            back = cv2.resize(face, (W // 8, int(fh * W / fw) // 8), interpolation=cv2.INTER_AREA)
            top = max(0, (back.shape[0] - H // 8) // 3)
            back = cv2.GaussianBlur(back[top : top + H // 8], (0, 0), 4)
            frame = (cv2.resize(back, (W, H), interpolation=cv2.INTER_CUBIC) * 0.42).astype(np.uint8)
            z = max(w / fw, h / fh) * (1.0 + 0.06 * t / of)
            m = np.float32([[z, 0, w / 2 - fw / 2 * z], [0, z, (h - fh * z) * 0.3]])
            card = cv2.warpAffine(face, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            k = card_mask()
            frame[y : y + h, x : x + w] = (frame[y : y + h, x : x + w] * (1 - k) + card * k).astype(np.uint8)
            return frame

        self.speak(lid, self.t + 0.16)
        self.add(total, draw, cap=lid, tag=tag, fade=0.0, sfx="whoosh")

    # --- the kinds of step ----------------------------------------------------------------------------------------------------------------

    def spoken(self, scene: str, sid: str, reply: str | None, hear, shots, tag=None, silent=1.6):
        """The customer says it and the kiosk shows the words as they are heard, then the screen answers while AIVA speaks."""
        sc = self.scenes[scene]
        e = sc.ev[sid]
        said = self.dur(f"{sid}_c")
        self.clip(scene, e["t_type"] - 0.15, said + 0.75, *hear, stop=sc.answered(sid) - 0.06, say=f"{sid}_c", say_at=0.15, tag=tag)
        self.answer(scene, sid, reply, shots, tag, silent=silent)

    def answer(self, scene: str, sid: str, reply: str | None, shots, tag=None, tail=0.45, silent=1.6):
        sc = self.scenes[scene]
        e, t0 = sc.ev[sid], sc.answered(sid)
        total = self.dur(reply) + tail if reply else silent
        each, last = total / len(shots), e["t_end"] - 0.05
        line = (reply, self.t + 0.08) if reply else None
        for i, (a, b) in enumerate(shots):
            at = self.t
            self.clip(scene, min(t0 + i * each, last), each, a, b, stop=last, tag=tag, cap=reply, line=line)
            if reply and i == 0:
                self.speak(reply, at + 0.08)

    def tapped(self, scene: str, sid: str, before, shots, *, reply=None, tag=None, silent=1.6):
        """A button is pressed (with a ripple), then the screen answers."""
        e = self.scenes[scene].ev[sid]
        lead = 0.7
        self.clip(scene, e["t_tap"] - lead, lead, *before, stop=e["t_tap"] - 0.02, tag=tag)
        # the ripple is drawn on the last frames before the screen changes
        self.shots[-1]["draw"] = self._ripple(self.shots[-1]["draw"], sid, lead)
        self.sounds.append(("click", self.t - 0.08, None))
        self.answer(scene, sid, reply, shots, tag, silent=silent)

    def _ripple(self, draw, sid, lead):
        def out(t, total):
            frame = draw(t, total)
            age = t - (lead - 0.35)
            if age >= 0 and sid in TAPS:
                x, y, w = draw.rect   # where the camera really is, gliding or not
                px, py = int((TAPS[sid][0] - x) * W / w), int((TAPS[sid][1] - y) * W / w)
                over = frame.copy()
                cv2.circle(over, (px, py), int(30 + 200 * age), BLUE, 9, cv2.LINE_AA)
                cv2.circle(over, (px, py), 30, BLUE, -1, cv2.LINE_AA)
                k = 0.7 * max(0.0, 1 - age * 2)
                frame = cv2.addWeighted(over, k, frame, 1 - k, 0)
            return frame

        return out


HEAR = (WIDE, (0, 135, 1680))       # the whole counter, moving in on the words being heard
HEAR_CLOSE = ((0, 130, 1690), (0, 165, 1620))   # a little closer, the head kept in


def story(c: Cut):
    white, blue = (246, 248, 253), BLUE
    cin, shop, hin, tam = c.scenes["cinema"], c.scenes["kitchen"], c.scenes["hinglish"], c.scenes["tamil"]

    # open: four voices, fast; then the problem in one card, then the presenter
    c.person("young", "o_en_c", "English")
    c.person("man", "o_hi_c", "Hindi")
    c.person("elder", "o_ta_c", "Tamil")
    c.answering("o_aiva", "AIVA")
    c.card(1.8, [("Every customer.", 104, white), ("Every language.", 104, blue)], fade=0.3)
    c.host("meet", c.dur("meet") + 0.45, "YOUR NEW COUNTER ASSISTANT", "Meet AIVA.", size=150, logo=True, sfx="whoosh")
    began = c.host("tag", 2.3, "VOICE FIRST", "Just talk. AIVA takes the order.", size=104)
    rest = max(1.6, c.dur("tag") + 0.35 - 2.3)
    for scene, t0, cam in (("cinema", cin.answered("c_ask") + 1, AIVA), ("kitchen", shop.answered("k_compare") + 1, PANEL)):
        c.clip(scene, t0, rest / 2, cam, (cam[0] + 30, cam[1] + 16, cam[2] - 60), cap="tag", line=("tag", began))

    # cinema: every turn is spoken
    c.host("host_cinema", c.dur("host_cinema") + 0.45, "CINEMA", "Watch me book two tickets, just by talking.", sfx="whoosh")
    c.spoken("cinema", "c_ask", "c_ask_a", HEAR, [(WIDE, PUSH), (PANEL, (800, 130, 1100))], tag="Just say it")
    c.spoken("cinema", "c_seats", "c_seats_a", HEAR_CLOSE, [(AIVA, AIVA_IN), (PANEL_LOW, (800, 450, 1100))], tag="Picks your seats")
    c.spoken("cinema", "c_yes", "c_yes_a", HEAR_CLOSE, [(WIDE, PUSH), (PANEL, (800, 230, 1100))], tag="Upsells, politely")
    c.spoken("cinema", "c_pay", None, HEAR_CLOSE, [((780, 180, 1100), (840, 220, 1000))], tag="Scan and pay", silent=1.0)
    c.tapped("cinema", "c_done", (PANEL_LOW, PANEL_LOW), [(WIDE, PUSH), (AIVA, AIVA_IN)], reply="c_done_a", tag="Booked")

    # shop floor
    c.host("host_shop", c.dur("host_shop") + 0.45, "SHOP FLOOR", "On the shop floor, I know the whole catalogue.", sfx="whoosh")
    c.spoken("kitchen", "k_ask", "k_ask_a", HEAR, [(AIVA, AIVA_IN)], tag="SHOP")
    c.spoken("kitchen", "k_compare", "k_compare_a", HEAR_CLOSE, [(WIDE, PUSH), (PANEL, (800, 110, 1100))], tag="Compares")
    c.spoken("kitchen", "k_choose", "k_choose_a", HEAR_CLOSE, [(AIVA, AIVA_IN), (PANEL_LOW, (800, 450, 1100))], tag="Upsells")
    c.spoken("kitchen", "k_addon", None, HEAR_CLOSE, [(PANEL, (800, 100, 1100))], tag="Added", silent=1.1)
    c.spoken("kitchen", "k_stove", "k_stove_a", HEAR, [(WIDE, PUSH), (PANEL, (800, 250, 1100))], tag="Cross-sells")
    c.spoken("kitchen", "k_stove_pick", "k_stove_pick_a", HEAR_CLOSE, [(AIVA, AIVA_IN), (PANEL, (800, 250, 1100))], tag="Cross-sells")
    c.spoken("kitchen", "k_hose", "k_hose_a", HEAR_CLOSE, [(WIDE, PUSH), (PANEL, (800, 240, 1100))], tag="One order, one total")
    c.spoken("kitchen", "k_pay", None, HEAR_CLOSE, [((780, 180, 1100), (840, 220, 1000))], tag="Pay", silent=0.9)
    c.tapped("kitchen", "k_done", (PANEL_LOW, PANEL_LOW), [(PANEL, (800, 200, 1100))], tag="Receipt", silent=1.2)

    # languages
    c.host("lang", c.dur("lang") + 0.4, "LANGUAGES", "English, Hindi, Tamil, Hinglish.", size=104, sfx="whoosh")
    c.clip("tamil", tam.ev["t_lang"]["t_tap"] - 0.6, 1.6, (790, 220, 1130), (960, 270, 860), tap="t_lang", tag="Speaks Tamil")
    c.spoken("tamil", "t_ask", "t_ask_a", HEAR, [(WIDE, PUSH), (PANEL, (800, 200, 1100))], tag="Speaks Tamil")
    c.clip("hinglish", hin.ev["h_lang"]["t_tap"] - 0.6, 1.6, (790, 220, 1130), (960, 270, 860), tap="h_lang", tag="Speaks Hinglish")
    c.spoken("hinglish", "h_ask", "h_ask_a", HEAR, [(WIDE, PUSH), (PANEL, (800, 200, 1100))], tag="Speaks Hinglish")

    # behind the counter
    began = c.host("admin", 2.2, "BEHIND THE COUNTER", "Your manager stays in charge.", size=96, sfx="whoosh")
    total = max(2.8, c.dur("admin") + 0.6 - 2.2)
    c.still("adm_over0", total * 0.3, (0, 0, 1920), (420, 130, 1360), tag="Sales and drop-offs (sample data)", cap="admin")
    c.still("adm_over1", total * 0.2, (440, 190, 1300), (500, 240, 1180), tag="What shoppers ask for (sample data)", cap="admin")
    c.still("adm_conv0", total * 0.25, (380, 220, 1420), (480, 380, 1200), tag="Every conversation", cap="admin")
    c.still("adm_cat0", total * 0.25, (420, 260, 1440), (500, 380, 1200), tag="Change a price in seconds", cap="admin")

    # a person when needed
    c.spoken("kitchen", "k_staff", "staff", HEAR, [(WIDE, PUSH)], tag="A person, when needed")

    # close
    close = c.dur("close")
    began = c.host("close", close * 0.34, "ONE ENGINE", "Many counters.", size=130, sfx="whoosh")
    part = close * 0.4 / 3
    for scene, t0, cam in (("cinema", cin.answered("c_ask") + 1, WIDE), ("kitchen", shop.answered("k_ask") + 1, WIDE)):
        c.clip(scene, t0, part, PUSH, cam, cap="close", line=("close", began))
    c.card(part, [("Canteens.", 110, white), ("Metro.", 110, blue)], cap="close")
    c.host("close", close * 0.26 + 0.5, "AI PRESENTER", "Meet AIVA.", at=began, size=150, logo=True)
    c.add(3.2, lambda t, _l: end_card(t, "One engine, many counters."), sfx="whoosh", fade=0.6)


# --- sound -----------------------------------------------------------------------------------------------------------------------------------


def music(length: float) -> np.ndarray:
    """An original bed made here (no licence to credit): soft chords, a plucked figure, a light beat. 108 beats a minute."""
    n = int(length * SR)
    out = np.zeros(n, np.float32)
    beat = 60 / 108
    rng = np.random.default_rng(7)
    chords = [(57, 60, 64, 71), (53, 57, 60, 64), (48, 55, 64, 67), (55, 59, 62, 69)]  # Am9, Fmaj7, C, Gadd9

    def hz(m):
        return 440 * 2 ** ((m - 69) / 12)

    def put(sig, at):
        i = int(at * SR)
        if i < n:
            out[i : i + len(sig)] += sig[: n - i]

    def t_of(sec):
        return np.arange(int(sec * SR)) / SR

    bar = beat * 4
    for k in range(int(length / bar) + 1):
        notes, at = chords[k % 4], k * bar
        t = t_of(bar + 0.3)
        env = np.minimum(1, t / 0.5) * np.minimum(1, (bar + 0.3 - t) / 0.5)
        put((sum(np.sin(2 * np.pi * hz(m) * t) + 0.3 * np.sin(2 * np.pi * hz(m) * 2.003 * t) for m in notes) * env * 0.035).astype(np.float32), at)
        tb = t_of(beat * 0.9)
        for b in range(4):
            put((np.sin(2 * np.pi * hz(notes[0] - 12) * tb) * np.exp(-tb * 4) * 0.16).astype(np.float32), at + b * beat)
            tk = t_of(0.18)
            put((np.sin(2 * np.pi * (48 + 70 * np.exp(-tk * 40)) * tk) * np.exp(-tk * 18) * 0.32).astype(np.float32), at + b * beat)
            th = t_of(0.05)
            noise = np.diff(rng.standard_normal(len(th) + 1))
            put((noise * np.exp(-th * 90) * 0.035).astype(np.float32), at + (b + 0.5) * beat)
        tp = t_of(0.35)
        for s, idx in enumerate((0, 2, 1, 3, 2, 3, 1, 2)):
            put((np.sin(2 * np.pi * hz(notes[idx] + 12) * tp) * np.exp(-tp * 11) * 0.055).astype(np.float32), at + s * beat / 2)
    return out


def effect(kind: str) -> np.ndarray:
    rng = np.random.default_rng(3)
    if kind == "whoosh":
        t = np.arange(int(0.45 * SR)) / SR
        noise = np.convolve(rng.standard_normal(len(t)), np.ones(24) / 24, "same")
        return (noise * np.sin(np.pi * t / 0.45) ** 2 * 0.22).astype(np.float32)
    t = np.arange(int(0.08 * SR)) / SR
    f, gain = (1500, 0.16) if kind == "click" else (900, 0.09)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 70) * gain).astype(np.float32)


def voice(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
        sr = w.getframerate()
    a = np.interp(np.arange(int(len(a) * SR / sr)) / SR, np.arange(len(a)) / sr, a).astype(np.float32)
    return a * (0.11 / max(1e-4, float(np.sqrt(np.mean(a[np.abs(a) > 0.01] ** 2)))))  # every line at the same loudness


def schedule(c: Cut) -> tuple:
    """(voice track, effects track, [(line, seconds it had to wait)]). Two people never talk over each other."""
    n = int(c.t * SR)
    speech, fx = np.zeros(n, np.float32), np.zeros(n, np.float32)
    ends, late = 0.0, []
    for kind, at, lid in sorted(c.sounds, key=lambda s: s[1]):
        if kind == "voice":
            if ends - at > 0.04:
                late.append((lid, round(ends - at, 2)))
                at = ends
            sig = voice(c.work / "voices" / f"{lid}.wav")
            ends = at + len(sig) / SR + 0.05
            target = speech
        else:
            sig, target = effect(kind), fx
        i = max(0, int(at * SR))
        target[i : i + len(sig)] += sig[: max(0, n - i)]
    return speech, fx, late


def mix(c: Cut, out: Path):
    n = int(c.t * SR)
    speech, fx, _ = schedule(c)
    busy = np.convolve((np.abs(speech) > 0.02).astype(np.float32), np.ones(SR // 4, np.float32) / (SR // 4), "same") if n < 2**20 else None
    if busy is None:
        win = SR // 4
        cs = np.concatenate([[0.0], np.cumsum((np.abs(speech) > 0.02).astype(np.float64))])
        lo, hi = np.clip(np.arange(n) - win // 2, 0, n), np.clip(np.arange(n) + win // 2, 0, n)
        busy = ((cs[hi] - cs[lo]) / win).astype(np.float32)
    duck = 1 - 0.65 * np.clip(busy * 6, 0, 1)
    bed = music(c.t) * duck * 0.8
    bed[: SR // 2] *= np.linspace(0, 1, SR // 2)
    bed[-int(SR * 1.8) :] *= np.linspace(1, 0, int(SR * 1.8))
    full = speech + fx + bed
    full /= max(1.0, float(np.abs(full).max()) / 0.97)
    with wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((full * 32767).astype(np.int16).tobytes())


# --- picture ---------------------------------------------------------------------------------------------------------------------------------


def frame_of(shots: list, k: int, t: float, foot: Image.Image, levels: np.ndarray) -> np.ndarray:
    shot, before = shots[k], shots[k - 1] if k else None
    fade = shot["fade"]
    frame = shot["draw"](t, shot["len"]).copy()
    if before and t < fade:
        was = before["draw"](before["len"] + t, before["len"])
        frame = cv2.addWeighted(frame, ease(t / fade), was, 1 - ease(t / fade), 0)
    soft = max(fade, 0.3) if before and fade else 0.0   # hard cuts change their labels at once
    rising = ease((t - soft / 2) / (soft / 2)) if soft else 1.0
    leaving = 1 - ease(t / (soft / 2)) if soft else 0.0
    old_tag = before["tag"] if before else None
    if shot["tag"] == old_tag:
        if shot["tag"]:
            blend(frame, chip(shot["tag"]))
    else:
        if old_tag and leaving > 0:
            blend(frame, chip(old_tag), leaving)
        if shot["tag"] and rising > 0:
            blend(frame, chip(shot["tag"]), rising)
    old_cap = before["cap"] if before else None
    if old_cap and old_cap != shot["cap"] and leaving > 0:
        blend(frame, caption(old_cap[0], old_cap[1], before["top"])[0], leaving)
    if shot["cap"]:
        over, at = caption(shot["cap"][0], shot["cap"][1], shot["top"])
        a = 1.0 if shot["cap"] == old_cap else rising
        if a > 0:
            blend(frame, over, a)
            if a > 0.9:
                meter(frame, at, levels[min(len(levels) - 1, int((shot["start"] + t) * FPS))], shot["start"] + t)
    blend(frame, foot)
    return frame


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("work", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--stills", type=Path)
    a = ap.parse_args()
    c = Cut(a.work.resolve())
    story(c)
    foot = footer()
    print(f"{len(c.shots)} shots, {c.t:.1f} s")
    speech, _, late = schedule(c)
    print("voice lines that had to wait:", late or "none")
    step = SR // FPS
    levels = np.array([np.sqrt(np.mean(speech[i : i + step] ** 2)) for i in range(0, len(speech), step)])
    levels = np.clip(levels / 0.16, 0, 1)
    if a.stills:
        a.stills.mkdir(parents=True, exist_ok=True)
        for i, s in enumerate(c.shots):
            Image.fromarray(frame_of(c.shots, i, s["len"] * 0.75, foot, levels)).resize((480, 270)).save(a.stills / f"{i:03d}.jpg")
        return
    import imageio_ffmpeg

    a.out.parent.mkdir(parents=True, exist_ok=True)
    audio = a.work.resolve() / "mix.wav"
    mix(c, audio)
    proc = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                             "-i", str(audio), "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                             "-movflags", "+faststart", "-shortest", str(a.out)], stdin=subprocess.PIPE)
    k = 0
    for f in range(math.ceil(c.t * FPS)):
        now = f / FPS
        while k + 1 < len(c.shots) and now >= c.shots[k + 1]["start"]:
            k += 1
        proc.stdin.write(frame_of(c.shots, k, now - c.shots[k]["start"], foot, levels).tobytes())
    proc.stdin.close()
    if proc.wait():
        raise SystemExit("ffmpeg failed")
    print("wrote", a.out)


if __name__ == "__main__":
    main()
