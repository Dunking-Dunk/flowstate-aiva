"""Screenshot the store manager's pages (dev banners removed). Needs the cinema kiosk on :3012 with the sample data seeded.

    python capture_admin.py WORK_DIR
"""
import io, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

CLEAN = """() => {
  document.querySelectorAll('nextjs-portal').forEach((e) => e.remove());
  for (const e of document.querySelectorAll('div, p, header')) {
    const t = (e.innerText || '');
    if (t.length < 300 && (t.startsWith('No ADMIN_PIN') || t.startsWith('Tier 0') || t.includes('Live voice needs LiveKit')) && e.getBoundingClientRect().top < 90 && !e.querySelector('nav, table, main')) e.remove();
  }
}"""

PAGES = [
    ("adm_over", "/admin", [0, 700]),
    ("adm_conv", "/admin/conversations", [0]),
    ("adm_cat", "/admin/catalog", [0]),
]


def main(work: Path, base="http://localhost:3012"):
    out = work / "shots"
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True)
        pg = b.new_page(viewport={"width": 1920, "height": 1080})
        for name, url, scrolls in PAGES:
            pg.goto(base + url, wait_until="networkidle", timeout=120000)
            pg.wait_for_timeout(2500)
            pg.evaluate(CLEAN)
            for i, y in enumerate(scrolls):
                pg.evaluate(f"window.scrollTo(0,{y})")
                pg.wait_for_timeout(500)
                pg.screenshot(path=str(out / f"{name}{i}.png"))
                print("saved", name, i, flush=True)
        b.close()


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    main(Path(sys.argv[1]).resolve())
