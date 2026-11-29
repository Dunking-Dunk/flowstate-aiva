"""Drives the REAL kiosk page in Chromium with a WAV file as the microphone and prints what a customer would see: which room the page
asks for (it must be "auto" in auto-language mode), when the screen switches language, and the replies.

Needs: the stack running (docker compose --profile voice up), Playwright with a Chromium, and a WAV (16 kHz mono, with a few seconds of
quiet after each sentence: the fake microphone loops the file, and a loop with no pause never ends a turn).

  CHROME_EXE="<path to chrome.exe>" python services/agent/tools/kiosk_auto_check.py hindi_with_pauses.wav [http://localhost:3000/]
"""
import json
import os
import sys
import time

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
wav = sys.argv[1]
url = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:3000/"
SC = wav.rsplit("/", 1)[0] if "/" in wav else "."

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True, executable_path=os.environ["CHROME_EXE"],
        args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-audio-capture={wav}",
            "--autoplay-policy=no-user-gesture-required",
            "--enable-unsafe-swiftshader",
        ],
    )
    ctx = browser.new_context(viewport={"width": 1600, "height": 900}, permissions=["microphone"])
    page = ctx.new_page()
    tokens = []
    page.on("request", lambda r: tokens.append(r.post_data) if "/api/livekit-token" in r.url else None)
    errors = []
    page.on("console", lambda m: errors.append(m.type + ": " + m.text[:200]))
    page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)[:300]))
    page.goto(url, wait_until="networkidle")
    time.sleep(1.5)
    pressed = page.eval_on_selector_all("[role=group][aria-label=Language] button", "bs => bs.map(b => b.textContent + ':' + b.getAttribute('aria-pressed'))")
    print("language buttons:", pressed)
    print("headline before:", page.inner_text("h1"))
    page.get_by_role("button", name="Tap to speak").click()
    t0 = time.time()
    last = ""
    for i in range(40):
        time.sleep(1)
        try:
            title = page.inner_text("h1") if page.query_selector("h1") else "(conversation screen)"
        except Exception:
            title = "?"
        picked = page.eval_on_selector_all("[role=group][aria-label=Language] button[aria-pressed=true]", "bs => bs.map(b => b.textContent)")
        cap = page.query_selector("figcaption")
        caption = cap.inner_text()[:80] if cap else ""
        btn = page.eval_on_selector_all("button", "bs => bs.map(b => b.textContent.trim()).filter(x => /speak|listen|Tap|bol/i.test(x)).slice(0,2)")
        state = f"{title[:40]} | picked={picked} | caption={caption!r} | mic={btn}"
        if state != last:
            print(f"+{time.time() - t0:4.1f}s {state}")
            last = state
        if i in (12, 24):
            page.screenshot(path=f"{SC}/kiosk_auto_{i}.png")
    print("token requests:", [json.loads(t) for t in tokens if t])
    print("console + page errors:")
    [print("   ", e) for e in [x for x in errors if not x.startswith(("info:", "log:", "debug:"))][:20]]
    page.screenshot(path=f"{SC}/kiosk_auto_end.png")
    browser.close()
