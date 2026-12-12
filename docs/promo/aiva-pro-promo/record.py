"""Play real kiosk sessions in Chrome and record them as video, noting when every step happened and what AIVA answered.

The sessions are voice only: the customer's words go in through the app's own speech recognition (the browser's recogniser is replaced by one the
script speaks into), so the app shows its real "Listening" screen and live words. Nothing is typed and the text box is hidden.

The kiosk is shown with its photo face: the app is told the photo-real face is on and given WORK_DIR/face.png as its still, so it draws its own
rounded window with her in it. Where that window is goes into the events file, and edit.py plays the lip-synced clip inside it.

    python record.py WORK_DIR PASS            # PASS = 1 (default timings, learn the replies) or 2 (timings from voices.json)

Needs the two kiosks running (see README.md): cinema on :3012 and home appliances on :3011.
Writes WORK_DIR/rec/<scene>/<epoch>.jpg (every frame Chrome's screencast delivered, named by its exact time) and WORK_DIR/rec/<scene>.json
(the events, in seconds since t0_epoch). Chrome's own video recording drifts on a busy computer; the screencast frames carry true timestamps.
"""
import io
import base64
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

MIC = "Tap to speak|Bolne ke liye tap karein"   # the microphone button, English and Hinglish screens
CHROME_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"]

# Hide developer furniture (the Next.js badge, the setup banner, the privacy bar). The live words the kiosk hears stay.
INIT = """
window.__mk = () => {   // a 10 px magenta square in the corner for 0.45 s: edit.py finds it in the video to sync actions to frames
  let d = document.getElementById('__mk');
  if (!d) { d = document.createElement('div'); d.id = '__mk'; d.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;background:#ff00ff;z-index:2147483647'; document.body.appendChild(d); }
  d.style.display = 'block'; setTimeout(() => { d.style.display = 'none'; }, 450);
};
// The browser's own voice is not played in a recording. Fake it: the app sees AIVA "speaking" for exactly window.__speakMs,
// so the Speaking chip, the mouth and the disabled input all last as long as the real voice line the edit will use.
try {
  const synth = window.speechSynthesis;
  synth.speak = (u) => {
    const fire = (n) => { try { const e = new Event(n); u.dispatchEvent(e); const h = u['on' + n]; if (h) h.call(u, e); } catch (x) {} };
    setTimeout(() => fire('start'), 30);
    setTimeout(() => fire('end'), window.__speakMs || 2500);
  };
  synth.cancel = () => {};
} catch (e) {}
// The recogniser the app listens with: the script decides what it "hears", word by word, for as long as the voice line lasts.
window.__rec = null;
class ScriptedRecognition {
  start() { this.open = true; window.__rec = this; setTimeout(() => this.onstart && this.onstart(), 20); }
  stop() { this.close(); }
  abort() { this.close(); }
  close() { if (!this.open) return; this.open = false; if (window.__rec === this) window.__rec = null; setTimeout(() => this.onend && this.onend(), 10); }
  hear(text, final) {
    const r = [{ transcript: text, confidence: 0.94 }]; r.isFinal = final;
    if (this.open && this.onresult) this.onresult({ resultIndex: 0, results: [r] });
  }
}
window.SpeechRecognition = window.webkitSpeechRecognition = ScriptedRecognition;
window.__say = (text, ms) => new Promise((done) => {
  const rec = window.__rec, words = text.split(' ');
  if (!rec) return done(false);
  words.forEach((_, i) => setTimeout(() => rec.hear(words.slice(0, i + 1).join(' '), false), (ms * i) / words.length));
  setTimeout(() => { rec.hear(text, true); rec.close(); done(true); }, ms + 250);
});
(() => {
  // voice only: no text box and no send button on screen (the "You said" line above them stays)
  const css = () => {
    const st = document.createElement('style');
    // also hidden: the amber "running without keys" note, and her reply bubble (the video's own caption says the same words)
    st.textContent = 'form input, form button[type=submit], footer:not(:has(button)), p[role="status"], figcaption span.font-medium { visibility: hidden !important; }';
    document.head.appendChild(st);
  };
  if (document.head) css(); else addEventListener('DOMContentLoaded', css);
  const hide = () => {
    for (const s of document.querySelectorAll('form label > span')) s.style.visibility = s.innerText.includes('\u201c') ? '' : 'hidden';
    document.querySelectorAll('nextjs-portal').forEach((e) => e.style.setProperty('display', 'none', 'important'));
    for (const e of document.querySelectorAll('div, p, section')) {
      // the app re-uses elements: one hidden as a banner can come back holding the voice controls, so show it again
      if (e.querySelector('input, button, canvas')) { if (e.style.visibility) e.style.removeProperty('visibility'); continue; }
      const t = (e.innerText || '');
      if (t.length < 400 && (t.startsWith('Tier 0') || t.startsWith('Your details are cleared')) && e.getBoundingClientRect().top > 800)
        e.style.setProperty('visibility', 'hidden', 'important');
      else if (e.style.visibility === 'hidden' && !(t.startsWith('Tier 0') || t.startsWith('Your details are cleared')))
        e.style.removeProperty('visibility');
    }
  };
  setInterval(hide, 250);
  new MutationObserver(hide).observe(document, { childList: true, subtree: true });
})();
"""

THOUGHT = """() => ![...document.querySelectorAll('span,div')].some((e) => e.children.length === 0 && /^(Thinking|Soch rahe hain)$/.test((e.innerText || '').trim()))"""

# seconds to stay on a step when no line is spoken on it (pass 2)
HOLD = {"c_welcome": 3.2, "k_welcome": 3.2, "c_done": 3.4, "k_done": 2.6, "k_staff": 4.2, "h_lang": 1.3, "t_lang": 1.3, "t_ask": 9.0}

# Where the app drew the face window, and its corner radius: edit.py paints the moving face there.
FACE = """() => { const i = document.querySelector('figure img[src="/api/avatar/poster"]'); if (!i) return null;
  const r = i.parentElement.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }"""


def photo_face(route):
    res = route.fetch()
    route.fulfill(response=res, json={**res.json(), "faceStill": True, "avatar": "photoreal"})


# step = (id, kind, argument).  voice = the customer says it.  tap = press a button by name ("~" = regex).  text = click some text.
SCENES = {
    "cinema": {
        "base": "http://localhost:3012",
        "steps": [
            ("c_welcome", "idle", ""),
            ("c_ask", "voice", "two tickets for Marina Nights"),
            ("c_seats", "voice", "yes"),
            ("c_yes", "voice", "yes"),
            ("c_pay", "voice", "yes"),
            ("c_done", "text", "Simulate payment success"),
        ],
    },
    "kitchen": {
        "base": "http://localhost:3011",
        "steps": [
            ("k_welcome", "idle", ""),
            ("k_ask", "voice", "I need a mixer grinder under 7000"),
            ("k_compare", "voice", "compare the first two"),
            ("k_choose", "voice", "the second one"),
            ("k_addon", "voice", "yes"),
            ("k_stove", "voice", "and a gas stove"),
            ("k_stove_pick", "voice", "the second one"),
            ("k_hose", "voice", "yes"),
            ("k_pay", "voice", "yes"),
            ("k_done", "text", "Simulate payment success"),
            ("k_staff", "voice", "call a staff member please"),
        ],
    },
    "hinglish": {
        "base": "http://localhost:3012",
        "steps": [
            ("h_lang", "tap", "Hinglish"),
            ("h_ask", "voice", "do ticket chahiye Marina Nights"),
        ],
    },
    "tamil": {
        "base": "http://localhost:3012",
        "steps": [
            ("t_lang", "tap", "தமிழ்"),
            ("t_ask", "voice", "Marina Nights ரெண்டு டிக்கெட் வேணும்"),
        ],
    },
}


def run(work: Path, scene: str, pass_no: int) -> None:
    import re
    spec = SCENES[scene]
    voices = {}
    vf = work / "voices.json"
    if pass_no == 2 and vf.exists():
        voices = json.loads(vf.read_text(encoding="utf-8"))
    rec = work / "rec"
    rec.mkdir(parents=True, exist_ok=True)

    events = []
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True, args=CHROME_ARGS)
        ctx = b.new_context(viewport={"width": 1920, "height": 1080})
        ctx.add_init_script(INIT)
        # In this browser-speech mode the kiosk also asks for a guess while the customer is still talking, which wipes the live words and can
        # blank the order panel for a moment. The live voice agent does not do that, so those guesses are not sent.
        ctx.route("**/api/**", lambda r: r.abort() if '"partial":true' in (r.request.post_data or "") else r.continue_())
        ctx.route("**/api/config*", photo_face)
        ctx.route("**/api/avatar/poster", lambda r: r.fulfill(path=work / "face.png", content_type="image/png"))
        pg = ctx.new_page()
        fdir = rec / scene
        if fdir.exists():
            for old in fdir.glob("*.jpg"):
                old.unlink()
        fdir.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        now = lambda: round(time.time() - t0, 3)
        marks = []

        def mark(label):
            pg.evaluate("window.__mk && window.__mk()")
            marks.append({"label": label, "t": now()})
        pg.goto(spec["base"], wait_until="networkidle")
        pg.get_by_role("button", name="Continue to the kiosk").click(timeout=60000)
        pg.wait_for_function(FACE, timeout=60000)
        pg.wait_for_timeout(2500)
        cdp = ctx.new_cdp_session(pg)

        def on_frame(params):
            ts = params["metadata"]["timestamp"]
            (fdir / f"{ts:.3f}.jpg").write_bytes(base64.b64decode(params["data"]))
            cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})

        cdp.on("Page.screencastFrame", on_frame)
        t0 = time.time()  # event times count from here; frames carry epoch times
        cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 88, "everyNthFrame": 1})
        pg.wait_for_timeout(600)
        for sid, kind, arg in spec["steps"]:
            v = voices.get(sid, {})
            ev = {"id": sid, "kind": kind, "arg": arg, "t_start": now()}
            pg.evaluate(f"window.__speakMs = {int(1000 * v.get('aiva_dur', 1.2))}")
            if kind == "voice":
                for _ in range(10):  # after the first tap the app re-opens the microphone by itself; give it time, then tap
                    try:
                        pg.wait_for_function("!!window.__rec", timeout=2500)
                        break
                    except Exception:
                        mic = pg.get_by_role("button", name=re.compile(MIC))
                        if mic.count():
                            mic.first.click(timeout=2000)
                pg.wait_for_timeout(350)
                cust = v.get("customer_dur", 0.7)
                mark(sid + ":type")
                ev["t_type"] = now()
                assert pg.evaluate("([t, ms]) => window.__say(t, ms)", [arg, int(1000 * cust)]), f"{sid}: the microphone was not open"
                mark(sid + ":send")
                ev["t_send"] = now()
                pg.wait_for_timeout(300)
                pg.wait_for_function(THOUGHT, timeout=60000)  # a cold server can think for many seconds; never move on without the answer
            elif kind == "tap":
                mark(sid + ":tap")
                ev["t_tap"] = now()
                pg.get_by_role("button", name=re.compile(arg[1:]) if arg.startswith("~") else arg).first.click()
            elif kind == "text":
                mark(sid + ":tap")
                ev["t_tap"] = now()
                pg.get_by_text(arg).first.click()
            pg.wait_for_timeout(1500)
            try:
                ev["reply"] = pg.evaluate("() => { const f = document.querySelector('figcaption'); return f ? f.textContent.trim() : ''; }")
            except Exception:
                ev["reply"] = ""
            hold = (HOLD[sid] if sid in HOLD else (v["aiva_dur"] + v["tail"] if "aiva_dur" in v else 1.7)) if pass_no == 2 else 3.2
            pg.wait_for_timeout(int(max(0.0, hold - 1.5) * 1000))
            ev["face"] = pg.evaluate(FACE)
            ev["t_end"] = now()
            events.append(ev)
            print(sid, ev["t_start"], "->", ev["t_end"], ev["face"], "|", ev["reply"][:90], flush=True)
        cdp.send("Page.stopScreencast")
        ctx.close()
        b.close()
    (rec / f"{scene}.json").write_text(json.dumps({"t0_epoch": t0, "events": events, "marks": marks}, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    work = Path(sys.argv[1]).resolve()
    pass_no = int(sys.argv[2]) if len(sys.argv) > 2 else 1
    only = sys.argv[3:] or list(SCENES)
    for name in only:
        run(work, name, pass_no)
