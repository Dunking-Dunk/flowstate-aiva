"""Drive the REAL kiosk (a copy of the app run by run_kiosk.ps1 / the commands in README.md) and save 1920x1080 screenshots of every screen.

    python capture.py WORK_DIR [http://localhost:3011]

The 3D showroom assistant, the app's own reply bubble and the developer banners are hidden in each shot: compose.py puts the presenter card
and the spoken-line caption in their place. Nothing on the right-hand side (the part the customer works with) is touched.
"""
import io
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HIDE = """
() => {
  const hide = (el) => { if (el) el.style.setProperty('visibility', 'hidden', 'important'); };
  document.querySelectorAll('canvas').forEach((c) => hide(c));
  document.querySelectorAll('figcaption').forEach(hide);                 // the app's own reply bubble
  document.querySelectorAll('nextjs-portal').forEach((e) => e.style.setProperty('display', 'none', 'important'));
  for (const e of document.querySelectorAll('div, p, section')) {        // setup banner and privacy bar on the welcome screen
    const t = (e.innerText || '');
    if (e.querySelector('input, button, canvas')) continue;               // never hide a wrapper that holds the input box
    if (t.length < 400 && (t.startsWith('Tier 0') || t.startsWith('Your details are cleared')) && e.getBoundingClientRect().top > 800) hide(e);
  }
}
"""

HIDE_SAID = """
() => document.querySelectorAll('span').forEach((e) => { if ((e.innerText || '').startsWith('You said')) e.style.setProperty('visibility', 'hidden', 'important'); })
"""

UNHIDE = """
() => {
  document.querySelectorAll('[style*="visibility"]').forEach((e) => e.style.removeProperty('visibility'));
  document.querySelectorAll('nextjs-portal').forEach((e) => e.style.removeProperty('display'));
}
"""

# (shot name, action, argument): "type" fills the box and shoots BEFORE sending; "send" presses Enter; "tap" clicks a button by its name.
STEPS = [
    ("k0_welcome", "shot", None),
    ("k1_pre", "type", "I need a mixer grinder under 7000"),
    ("k1", "send", None),
    ("k2_pre", "type", "compare the first two"),
    ("k2", "send", None),
    ("k3", "tap", "Choose Zest 750 W mixer grinder"),
    ("k4", "tap", "Add +₹599"),
    ("k5a", "tap", "Add more"),
    ("k5_pre", "type", "a gas stove"),
    ("k5", "send", None),
    ("k6_pre", "type", "compare the first two"),
    ("k6", "send", None),
    ("k7", "tap", "Choose Hearth 3 burner glass top stove"),
    ("k8", "tap", "Add +₹399"),
    ("k9", "tap", "Yes, pay ₹10,478"),
    ("k10", "text", "Simulate payment success"),
    ("k11", "tap", "Call staff"),
]
BOX = "Type here, it works without a microphone"


def main(work: Path, base: str) -> None:
    shots = work / "shots"
    shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True)
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        pg.goto(base, wait_until="networkidle")
        pg.wait_for_timeout(1200)
        pg.get_by_role("button", name="Continue to the kiosk").click()
        pg.wait_for_timeout(1500)
        for name, act, arg in STEPS:
            if act == "type":
                box = pg.get_by_placeholder(BOX)
                box.fill(arg)
                pg.wait_for_timeout(500)
            elif act == "send":
                pg.get_by_placeholder(BOX).press("Enter")
                pg.wait_for_timeout(2800)
            elif act == "tap":
                pg.get_by_role("button", name=arg).first.click()
                pg.wait_for_timeout(2800)
            elif act == "text":
                pg.get_by_text(arg).first.click()
                pg.wait_for_timeout(3200)
            if name.endswith("5a"):
                continue  # only a step on the way, not a screen of the video
            pg.evaluate(HIDE)
            if act in ("tap", "text"):
                pg.evaluate(HIDE_SAID)  # a tap says nothing: the chip would still show the last typed sentence
            pg.wait_for_timeout(250)
            pg.screenshot(path=str(shots / f"{name}.png"))
            pg.evaluate(UNHIDE)  # React reuses nodes: a node hidden now can be the input row on the next screen
            print("saved", name)
        b.close()


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    main(Path(sys.argv[1]).resolve(), sys.argv[2] if len(sys.argv) > 2 else "http://localhost:3011")
