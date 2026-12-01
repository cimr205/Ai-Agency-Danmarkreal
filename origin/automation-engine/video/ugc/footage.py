"""Real footage of the public website. No login, no customer data. Page text is never changed;
only floating widgets (chat button, call pop-up) are hidden, because they cover the text. The page header stays.
usage: footage.py facts job.json            -> fails unless every claim's source text and every anchor is visible on the live page
       footage.py shoot job.json shots.json -> shots: [{"anchor", "frames", "dir"}], one JPEG per video frame"""
import json, math, pathlib, re, sys, time
from playwright.sync_api import sync_playwright

job = json.load(open(sys.argv[2]))
flat = lambda s: re.sub(r"\s+", " ", s).strip().lower()

def open_page(p):
    b = p.chromium.launch(args=["--disable-dev-shm-usage"])
    page = b.new_page(viewport={"width": 432, "height": 768}, device_scale_factor=2.5, locale="da-DK")
    page.goto(job["site"], wait_until="networkidle", timeout=60000)
    for name in ("afvis", "kun nødvendige", "reject", "decline"):      # cookie banner: most private choice
        btn = page.get_by_role("button", name=re.compile(name, re.I)).first
        if btn.is_visible():
            btn.click(); break
    page.add_style_tag(content="html,body{scroll-behavior:auto!important}")
    h = page.evaluate("document.documentElement.scrollHeight")
    for y in range(0, h, 300):                                         # let lazy content and reveal animations finish
        page.evaluate("y => scrollTo(0, y)", y); page.wait_for_timeout(120)
    page.evaluate("scrollTo(0, 0)"); page.wait_for_timeout(500)
    return b, page

# Runs before every frame: the call pop-up appears on a timer, so hiding once is not enough.
FRAME = """y => new Promise(done => {
  scrollTo(0, y)
  for (const e of document.querySelectorAll('body *')) {
    if (getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().top > 250) e.style.setProperty('display', 'none', 'important')
  }
  requestAnimationFrame(() => requestAnimationFrame(done))
})"""

def anchor_y(page, text):
    loc = page.get_by_text(text, exact=True)
    for i in range(loc.count()):
        box = loc.nth(i).bounding_box()
        if loc.nth(i).is_visible() and box: return box["y"] + page.evaluate("scrollY")
    return None

with sync_playwright() as p:
    b, page = open_page(p)
    if sys.argv[1] == "facts":
        text = flat(page.evaluate("document.body.innerText"))
        bad = [c["claim"] for c in job["claims"] if flat(c["fact"]) not in text]
        bad += ["anchor: " + s["anchor"] for s in job["scenes"] if s["kind"] == "site" and anchor_y(page, s["anchor"]) is None]
        print("SITE " + json.dumps({"url": page.url, "checked": len(job["claims"]), "not_found": bad}, ensure_ascii=False), flush=True)
        if bad: raise SystemExit("claims or anchors are not on the live page")
    else:
        for shot in json.load(open(sys.argv[3])):
            d = pathlib.Path(shot["dir"]); d.mkdir(parents=True, exist_ok=True)
            y, n, t = anchor_y(page, shot["anchor"]), shot["frames"], time.time()
            top = page.evaluate("document.documentElement.scrollHeight") - 768
            y0, y1 = (min(max(0, v), top) for v in (y - 330, y - 190))
            for i in range(n):
                k = (1 - math.cos(math.pi * i / max(1, n - 1))) / 2     # ease in and out
                page.evaluate(FRAME, y0 + (y1 - y0) * k)
                page.screenshot(path=str(d / f"{i:05d}.jpg"), type="jpeg", quality=95)
            print("SITE " + json.dumps({"shot": shot["anchor"], "frames": n, "s": round(time.time() - t, 1)}, ensure_ascii=False), flush=True)
    b.close()
