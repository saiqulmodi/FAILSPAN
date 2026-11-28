"""The game.js rules that need the page, in headless Chromium (Playwright), desktop and Pixel 7, fresh profile each run:

    python tests/game_browser.test.py

1) a question answered right counts once (same session and after a reload); 2) a wrong answer opens nothing and
lowers nothing; 3) the demo draws only its first 10 live rows, never the same question twice in a row;
4) ?unlock opens every class and saves nothing; 7) starting at Expert Engineer works without errors.
The game is served from this folder on a free local port; service workers are blocked (not what is tested here).
"""
import functools, json, os, shutil, sys, tempfile, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LV = json.load(open(os.path.join(HERE, "data", "levels.json"), encoding="utf-8"))["levels"]
ROWS = {l["l"]: json.load(open(os.path.join(HERE, "data", "q", f"{l['l']}.json"), encoding="utf-8"))["q"] for l in LV}
ANS = {r[1]: r[2][r[3]] for rows in ROWS.values() for r in rows if r}
FIRST10 = {l: [r[1] for r in rows if r][:10] for l, rows in ROWS.items()}
KEY = "failspan-v1"
fails = 0
def check(cond, msg):
    global fails
    if not cond: fails += 1
    print(("ok  " if cond else "FAIL"), msg, flush=True)

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=HERE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/"
TMP = tempfile.mkdtemp(prefix="fsb-")

def browser(pw, dev, n):
    opts = dict(pw.devices["Pixel 7"]) if dev == "pixel7" else {"viewport": {"width": 1280, "height": 800}}
    opts.pop("default_browser_type", None)
    c = pw.chromium.launch_persistent_context(os.path.join(TMP, f"{dev[0]}{n}"), headless=True, channel="chromium",
                                              args=["--mute-audio"], service_workers="block", **opts)
    errs = []
    def watch(p):
        p.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
        p.on("console", lambda m: m.type == "error" and errs.append(f"console: {m.text}"))
        p.on("response", lambda r: r.status >= 400 and errs.append(f"HTTP {r.status} {r.url}"))
        # ERR_ABORTED = a request the browser cancelled because the page reloaded mid-load (the test's own reload)
        p.on("requestfailed", lambda r: "ERR_ABORTED" not in (r.failure or "") and errs.append(f"failed {r.url} ({r.failure})"))
    c.on("page", watch)
    return c, errs

def start(p, url=URL):
    p.goto(url); p.wait_for_selector("button.skip", timeout=30000); p.click("button.skip")
    p.wait_for_selector("#screen-start.show, #screen-world.show", timeout=30000)
def pick(p, k):
    p.locator("#classgrid button").nth(k).click(); p.wait_for_selector("#m-foot button", state="visible")
    warn = p.text_content("#start-warn") if p.locator("#start-warn").count() else ""
    p.locator("#m-foot button").first.click(); p.wait_for_selector("#minimap button", state="visible", timeout=30000)
    return warn
def enter(p, k):                                # minimap: 0 = weekly, 1.. = the classes in order
    p.locator("#minimap button").nth(k).click(); p.wait_for_selector("#card .opts button", state="visible", timeout=30000)
def back(p): p.click("#btn-back"); p.wait_for_selector("#minimap button", state="visible")
def answer(p, right=True):
    p.wait_for_selector("#card .opts button", state="visible", timeout=30000)
    q = p.inner_text("#card .q").strip(); want = ANS[q].strip()
    btns = p.locator("#card .opts button"); texts = [btns.nth(i).inner_text().split(". ", 1)[-1].strip() for i in range(btns.count())]
    i = texts.index(want); btns.nth(i if right else (i + 1) % len(texts)).click()
    p.wait_for_selector("#btn-next"); p.click("#btn-next")
    return q
def saved(p):
    v = p.evaluate(f"localStorage.getItem('{KEY}')"); return json.loads(v) if v else None
def minimap(p): return p.eval_on_selector_all("#minimap button", "bs => bs.slice(1).map(b => b.className || 'open')")
L = {l["name"]: l["l"] for l in LV}
BE, NIT, C12 = str(L["BE"]), str(L["NIT"]), str(L["Class 12"])

try:
    with sync_playwright() as pw:
        for dev in ("desktop", "pixel7"):
            # ---- 1) + 3) a question answered right counts once; the demo; 2) wrong answers
            c, errs = browser(pw, dev, 1); p = c.new_page(); start(p); pick(p, 4)          # start at Class 12
            enter(p, 6)                                                                   # BE: its 10-question demo
            seen = [answer(p) for _ in range(10)]
            s1 = saved(p)
            check(sorted(seen) == sorted(FIRST10[L["BE"]]), f"[{dev}] BE demo draws exactly its first 10 live rows")
            check(s1["doneN"][BE] == 10 and s1["unlock"]["open"][NIT] == 20, f"[{dev}] 10 right in BE: doneN 10, NIT opens 20")
            again = [answer(p) for _ in range(2)]                                         # the deck starts again: already answered right
            s2 = saved(p)
            check(again[0] in seen and s2["doneN"][BE] == 10 and s2["unlock"]["open"][NIT] == 20 and s2["done"][BE] == s1["done"][BE],
                  f"[{dev}] the same questions right again (same session): doneN stays 10, NIT stays 20, bitmap unchanged")
            check(all(seq[k] != seq[k - 1] for seq in [seen + again] for k in range(1, len(seq))),
                  f"[{dev}] pool of 10: never the same question twice in a row, also where the deck starts again")
            p.reload(); start(p); enter(p, 6); answer(p); s3 = saved(p)
            check(s3["doneN"][BE] == 10 and s3["unlock"]["open"][NIT] == 20 and s3["done"][BE] == s1["done"][BE],
                  f"[{dev}] after a reload, a question answered right again: doneN stays 10, NIT stays 20, bitmap unchanged")
            answer(p, right=False); s4 = saved(p)
            check(s4["doneN"] == s3["doneN"] and s4["correct"] == s3["correct"] and s4["unlock"] == s3["unlock"] and s4["score"] == s3["score"] - 1,
                  f"[{dev}] a wrong answer in BE: doneN, correct and open counts unchanged (only the score drops by 1)")
            back(p); enter(p, 5); answer(p, right=False); s5 = saved(p)
            check(s5["doneN"].get(C12, 0) == 0 and s5["correct"].get(C12, 0) == 0 and s5["unlock"] == s4["unlock"],
                  f"[{dev}] a wrong answer on a new Class 12 question: doneN 0, correct 0, nothing opens")
            # ---- 4) ?unlock on this saved game: every class open, nothing saved
            keep = p.evaluate(f"localStorage.getItem('{KEY}')")
            u = c.new_page(); start(u, URL + "?unlock"); u.wait_for_selector("#minimap button", state="visible")
            mm = minimap(u)
            check(all(x in ("open", "done") for x in mm), f"[{dev}] ?unlock: every class open ({' '.join(mm)})")
            enter(u, 1); answer(u); answer(u, right=False); back(u); enter(u, 9); answer(u)      # Class 8 (locked for this player), Expert
            check(u.evaluate(f"localStorage.getItem('{KEY}')") == keep, f"[{dev}] ?unlock: answering in Class 8 and Expert saved nothing (localStorage unchanged)")
            c.close()
            check(not errs, f"[{dev}] runs 1-4: no errors or failed requests {errs or ''}")
            c, errs = browser(pw, dev, 2); p = c.new_page(); start(p, URL + "?unlock"); pick(p, 2); enter(p, 3); answer(p)
            check(saved(p) is None, f"[{dev}] ?unlock in a fresh profile: picking a class and answering saved nothing")
            c.close()
            # ---- 7) a new player who starts at the highest class
            c, errs = browser(pw, dev, 3); p = c.new_page(); start(p)
            warn = pick(p, len(LV) - 1)
            mm = minimap(p)
            check("Class 8" in warn and "IIT" in warn and all(x == "locked" for x in mm[:-1]) and mm[-1] == "open",
                  f"[{dev}] start at Expert Engineer: warning names the 8 classes below; they are locked, Expert open ({' '.join(mm)})")
            enter(p, len(LV)); answer(p); answer(p); s = saved(p)
            check(s["doneN"][str(L["Expert Engineer"])] == 2 and s["unlock"]["full"] == {str(L["Expert Engineer"]): 1} and not s["unlock"]["open"],
                  f"[{dev}] Expert player answers 2 right: doneN 2, only Expert open, nothing above to unlock")
            back(p); p.locator("#minimap button").nth(1).click(); p.wait_for_selector("#locked-msg", state="visible")
            check("Expert" in p.text_content("#locked-msg"), f"[{dev}] Expert player taps Class 8: the locked message")
            c.close()
            check(not errs, f"[{dev}] runs 5-6: no errors or failed requests {errs or ''}")
finally:
    srv.shutdown(); shutil.rmtree(TMP, ignore_errors=True)
print(f"{fails} FAILED" if fails else "all browser game checks passed")
sys.exit(1 if fails else 0)
