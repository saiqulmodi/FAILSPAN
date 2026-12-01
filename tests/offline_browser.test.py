"""Offline message + Retry and the service worker, in headless Chromium (Playwright), desktop and Pixel 7:

    python tests/offline_browser.test.py

The game is served on one local address whose files can be switched: first the version before this change (BEFORE,
taken from git history), then this folder, so a returning player's save and service worker really come from the
previous version at the same address. Service workers run for real here. Profiles are SHORT folders (C:\\t\\fs\\..),
because Chrome's cache breaks past the 260-character path limit.
1) returning player (save and worker made by BEFORE, the live version): after the update, progress, open counts and the
   start-class lock are exactly as before; the other games' caches on the same site (ecos-v8, bridgeworks-campus-v18,
   added as fake caches while BEFORE runs) are kept with their files when the new worker activates, and only the old
   setu-shilpa-v12 is deleted; the new worker activates and caches every class; every visible button passes the click check, real clicks
   open and close the windows; offline, a class missing from the worker cache AND the browser cache shows the full
   message and Retry (also in symbols-only mode, also in Bengali), the worker answers 503, Retry offline shows the
   message again, back online Retry loads the class and a question answers; offline the whole game still opens and a
   cached class works; ?unlock saves nothing.
2) fresh player: the same offline message and Retry; two tabs never lower the saved progress.
3) the real old-format Class 12 save (tests/old-save-class12.json): this version gives exactly what BEFORE gives, and no
   class is locked.
"""
import functools, io, json, os, shutil, subprocess, sys, tarfile, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BEFORE = "1e82c10"                                   # the live version: offline message, but activate deletes every other cache
KEY, NEW_CACHE, OLD_CACHE = "failspan-v1", "setu-shilpa-v13", "setu-shilpa-v12"
OTHERS = ["ecos-v8", "bridgeworks-campus-v18"]        # the other games' caches on the same site
PROF = r"C:\t\fs"                                     # short: profile folders stay well under 40 characters
MSG_EN = "This class needs an internet connection the first time you open it."
MSG_BN = "প্রথমবার খোলার সময় এই শ্রেণির জন্য ইন্টারনেট সংযোগ লাগবে।"
BTN_EN, BTN_BN = "🔄 Try again", "🔄 আবার চেষ্টা করো"
LV = json.load(open(os.path.join(HERE, "data", "levels.json"), encoding="utf-8"))["levels"]
ROWS = {l["l"]: json.load(open(os.path.join(HERE, "data", "q", f"{l['l']}.json"), encoding="utf-8"))["q"] for l in LV}
ANS = {r[1]: r[2][r[3]] for rows in ROWS.values() for r in rows if r}
LIVE = {l: {r[1] for r in rows if r} for l, rows in ROWS.items()}
MINI = {l["l"]: k + 1 for k, l in enumerate(LV)}       # minimap: 0 = weekly, then the classes in order
C12, BE, NIT, IIT = 12, 15, 13, 14
FIXTURE = json.load(open(os.path.join(HERE, "tests", "old-save-class12.json"), encoding="utf-8"))["save"]
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")

fails = 0
def check(cond, msg):
    global fails
    if not cond: fails += 1
    print(("ok  " if cond else "FAIL"), msg, flush=True)

TMP = tempfile.mkdtemp(prefix="fso-")
OLD = os.path.join(TMP, "old")
tar = subprocess.run(["git", "-C", HERE, "archive", BEFORE], capture_output=True, check=True).stdout
with tarfile.open(fileobj=io.BytesIO(tar)) as t: t.extractall(OLD, filter="data")
SITE = [HERE]                                          # the folder the local address serves now
class Switch(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=SITE[0], **k)
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(("127.0.0.1", 0), Switch)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/"

def browser(pw, dev, name, sw=True):
    path = os.path.join(PROF, f"{dev[0]}{name}"); shutil.rmtree(path, ignore_errors=True)
    assert len(path) < 40, path
    opts = dict(pw.devices["Pixel 7"]) if dev == "pixel7" else {"viewport": {"width": 1280, "height": 800}}
    opts.pop("default_browser_type", None)
    c = pw.chromium.launch_persistent_context(path, headless=True, channel="chromium", args=["--mute-audio"],
                                              service_workers="allow" if sw else "block", **opts)
    st = {"errs": [], "quiet": False, "offline": []}
    def add(m): (st["offline"] if st["quiet"] else st["errs"]).append(m)
    def watch(p):
        p.on("pageerror", lambda e: add(f"pageerror: {e}"))
        p.on("console", lambda m: m.type == "error" and add(f"console: {m.text}"))
        p.on("response", lambda r: r.status >= 400 and add(f"HTTP {r.status} {r.url}"))
        p.on("requestfailed", lambda r: "ERR_ABORTED" not in (r.failure or "") and add(f"failed {r.url} ({r.failure})"))
    c.on("page", watch)
    return c, st, path

def start(p, url=URL):
    p.goto(url); p.wait_for_selector("button.skip", timeout=60000); p.click("button.skip")
    p.wait_for_selector("#screen-start.show, #screen-world.show", timeout=60000)
def pick(p, k):
    p.locator("#classgrid button").nth(k).click(); p.wait_for_selector("#m-foot button", state="visible")
    warn = p.text_content("#start-warn") if p.locator("#start-warn").count() else ""
    p.locator("#m-foot button").first.click(); p.wait_for_selector("#minimap button", state="visible", timeout=30000)
    return warn
def enter(p, level):
    p.locator("#minimap button").nth(MINI[level]).click(); p.wait_for_selector("#card .opts button", state="visible", timeout=60000)
def back(p): p.click("#btn-back"); p.wait_for_selector("#minimap button", state="visible", timeout=30000)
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

def wait_sw(p, cache):
    """the worker of this version controls the page, is activated, its cache is the only setu-shilpa-* one (so the
    older one was deleted on activate) and it holds every class"""
    ready = f"""async () => {{ const k = await caches.keys(); return !!(navigator.serviceWorker.controller
        && navigator.serviceWorker.controller.state === 'activated' && k.includes('{cache}')
        && k.filter(n => n.startsWith('setu-shilpa-')).join() === '{cache}'
        && (await (await caches.open('{cache}')).keys()).length >= 20); }}"""
    end = time.time() + 180
    while not p.evaluate(ready) and time.time() < end: p.wait_for_timeout(500)
    return p.evaluate(f"""async () => ({{ keys: await caches.keys(),
        files: (await (await caches.open('{cache}')).keys()).map(r => new URL(r.url).pathname.slice(1)) }})""")

def clickable(p, scope):
    bad, n = [], 0
    for b in p.locator(f"{scope} button:visible").all():
        n += 1
        try: b.click(trial=True, timeout=5000)
        except Exception as e: bad.append(((b.get_attribute("id") or b.text_content() or "?").strip()[:24], str(e).splitlines()[0][:60]))
    return n, bad

def shown_fully(p, sel):
    """the element is visible, inside the viewport's width, and its text is not clipped"""
    return p.evaluate(f"""() => {{ const e = document.querySelector('{sel}'); if (!e) return false; e.scrollIntoView();
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1 && cs.visibility !== 'hidden' && cs.display !== 'none'
            && e.scrollWidth <= e.clientWidth + 1 && cs.opacity !== '0'; }}""")

def missing_offline(c, p, st, level, tag, msg=MSG_EN, btn=BTN_EN):
    """take one class out of the worker cache and the browser cache, go offline, open it: message + Retry"""
    p.evaluate(f"async () => (await caches.open('{NEW_CACHE}')).delete('data/q/{level}.json')")
    c.new_cdp_session(p).send("Network.clearBrowserCache")
    st["quiet"] = True; st["offline"].clear(); c.set_offline(True)
    p.locator("#minimap button").nth(MINI[level]).click()
    p.wait_for_selector("#q-retry", state="visible", timeout=30000)
    got, label = p.inner_text("#q-offline").strip(), p.inner_text("#q-retry").strip()
    check(got == msg and label == btn and shown_fully(p, "#q-offline") and shown_fully(p, "#q-retry"),
          f"{tag} offline, class {level} in neither cache: the full sentence and the button are shown, not a symbol: \"{got}\" [{label}]")
    n503 = sum(1 for e in st["offline"] if "HTTP 503" in e and f"data/q/{level}.json" in e)
    check(n503 >= 1, f"{tag} the service worker answered data/q/{level}.json with a real 503")
    p.evaluate("() => document.getElementById('q-retry').dataset.old = '1'")
    p.click("#q-retry")                                                          # real click, still offline
    p.wait_for_selector("#q-retry:not([data-old])", state="visible", timeout=30000)
    again = sum(1 for e in st["offline"] if "HTTP 503" in e and f"data/q/{level}.json" in e)
    check(p.inner_text("#q-offline").strip() == msg and again > n503, f"{tag} Retry while offline: asks again (a new 503) and shows the message again")
    c.set_offline(False); p.click("#q-retry")                                    # real click, online
    p.wait_for_selector("#card .opts button", state="visible", timeout=60000)
    st["quiet"] = False
    q = answer(p)
    check(q in LIVE[level], f"{tag} back online, Retry loads class {level} and a question is answered")

try:
    with sync_playwright() as pw:
        for dev in ("desktop", "pixel7"):
            # ---------------- 1) returning player: save and worker made by BEFORE at this address ----------------
            SITE[0] = OLD
            c, st, path = browser(pw, dev, "r"); p = c.new_page(); start(p)
            warn = pick(p, 4)                                                    # start at Class 12
            enter(p, C12)
            for _ in range(12): answer(p)
            for _ in range(2): answer(p, right=False)
            back(p); enter(p, BE)
            for _ in range(10): answer(p)                                        # 10 right in BE: NIT opens 20
            back(p)
            w = wait_sw(p, OLD_CACHE)
            # the other games on this site: their caches exist while BEFORE runs (fake caches, one file each)
            p.evaluate(f"async () => {{ for (const n of {json.dumps(OTHERS)}) await (await caches.open(n)).put('/' + n + '/marker', new Response(n)); }}")
            old, old_mm = saved(p), minimap(p)
            tag = f"[{dev} returning]"
            check("Class 8" in warn and len(w["keys"]) == 1 and old["doneN"] == {str(C12): 12, str(BE): 10} and old["unlock"]["open"].get(str(NIT)) == 20,
                  f"{tag} {BEFORE} at this address: start Class 12 (warning shown), its worker {w['keys']}, save doneN {old['doneN']}, NIT open 20")
            SITE[0] = HERE                                                       # the new version at the same address
            p.goto(URL)
            w = wait_sw(p, NEW_CACHE)
            want = {f"data/q/{l['l']}.json" for l in LV} | {"index.html", "js/game.js", "js/i18n.js", "data/levels.json", "data/handbook.json"}
            check(OLD_CACHE not in w["keys"] and want <= set(w["files"]) and not any("archive" in f for f in w["files"]),
                  f"{tag} update: {NEW_CACHE} takes control, {OLD_CACHE} is deleted, every class cached ({len(w['files'])} files), no archive")
            others = p.evaluate(f"async () => Promise.all({json.dumps(OTHERS)}.map(async n => (await caches.has(n)) && "
                                f"(await (await (await caches.open(n)).match('/' + n + '/marker')).text()) === n))")
            check(sorted(w["keys"]) == sorted(OTHERS + [NEW_CACHE]) and all(others),
                  f"{tag} {' and '.join(OTHERS)} are kept with their files when {NEW_CACHE} activates (caches now: {sorted(w['keys'])})")
            start(p)
            now = saved(p)
            check(now == old, f"{tag} after the update: saved progress exactly as {BEFORE} left it (start, doneN, open counts, bitmaps)")
            check(minimap(p) == old_mm and all(x == "locked" for x in minimap(p)[:4]),
                  f"{tag} the same classes open; Class 8-11 still locked below the start class ({' '.join(minimap(p))})")
            n, bad = clickable(p, "#app")
            check(not bad, f"{tag} campus: all {n} visible buttons pass the click check" + (f" {bad[:3]}" if bad else ""))
            for b in ("#btn-profile", "#btn-handbook"):
                p.click(b); p.wait_for_selector("#modal:not([hidden])", timeout=30000)
                mn, mbad = clickable(p, "#modal"); p.click("#m-close"); p.wait_for_selector("#modal", state="hidden", timeout=15000)
                check(not mbad, f"{tag} {b}: opens with a real click, its {mn} buttons pass the click check, closes" + (f" {mbad[:3]}" if mbad else ""))
            enter(p, C12)
            n, bad = clickable(p, "#screen-class")
            check(not bad, f"{tag} class screen: all {n} visible buttons pass the click check" + (f" {bad[:3]}" if bad else ""))
            q = answer(p); back(p)
            check(q in LIVE[C12], f"{tag} online: Class 12 opens and a question is answered (real clicks)")
            missing_offline(c, p, st, NIT, tag)
            back(p)
            # offline: the whole game opens from the worker cache and a cached class works
            st["quiet"] = True; c.set_offline(True)
            start(p); enter(p, C12); q = answer(p)
            check(q in LIVE[C12], f"{tag} offline after a reload: the game opens from the cache, cached Class 12 works, a question is answered")
            # Bengali: the same message and button in Bengali (still offline, IIT never opened)
            back(p); p.click("#btn-lang"); st["quiet"] = False; c.set_offline(False)
            missing_offline(c, p, st, IIT, f"{tag} [বাংলা]", MSG_BN, BTN_BN)
            back(p); p.click("#btn-lang")
            after = saved(p)
            lower = [k for k in old["doneN"] if after["doneN"].get(k, 0) < old["doneN"][k]] + \
                    [k for k in old["unlock"]["open"] if after["unlock"]["open"].get(k, 0) < old["unlock"]["open"][k]] + \
                    [k for k in old["unlock"]["full"] if not after["unlock"]["full"].get(k)]
            check(not lower and after["start"] == old["start"] and all(x == "locked" for x in minimap(p)[:4]),
                  f"{tag} after the offline steps: nothing lowered, start class and the lock below it unchanged (doneN {after['doneN']})")
            # ?unlock still saves nothing
            keep = p.evaluate(f"localStorage.getItem('{KEY}')")
            u = c.new_page(); start(u, URL + "?unlock"); u.wait_for_selector("#minimap button", state="visible")
            enter(u, 8); answer(u); back(u); enter(u, IIT); answer(u)
            check(u.evaluate(f"localStorage.getItem('{KEY}')") == keep, f"{tag} ?unlock: answering in Class 8 and IIT saved nothing")
            u.close()
            check(not st["errs"], f"{tag} no errors or failed requests outside the offline steps {st['errs'][:3] or ''}")
            c.close(); shutil.rmtree(path, ignore_errors=True)

            # ---------------- 2) fresh player ----------------
            tag = f"[{dev} fresh]"
            c, st, path = browser(pw, dev, "f"); p = c.new_page(); start(p)
            n, bad = clickable(p, "#screen-start")
            check(p.locator("#classgrid button").count() == len(LV) and not bad, f"{tag} start screen: all {n} visible buttons pass the click check" + (f" {bad}" if bad else ""))
            warn = pick(p, 4)
            check("Class 8" in warn and all(x == "locked" for x in minimap(p)[:4]), f"{tag} start at Class 12 (real click): warning shown, Class 8-11 locked")
            w = wait_sw(p, NEW_CACHE)
            check(w["keys"] == [NEW_CACHE] and len(w["files"]) >= 20, f"{tag} the worker activates and caches every class ({len(w['files'])} files)")
            enter(p, C12); answer(p); answer(p); back(p)
            missing_offline(c, p, st, BE, tag)
            back(p)
            # two tabs: B is open while A answers; neither lowers what the other saved
            a = p; b = c.new_page(); start(b)
            enter(a, C12); [answer(a) for _ in range(3)]; sa = saved(a)
            enter(b, C12); [answer(b) for _ in range(2)]; sb = saved(b)
            ok = all(sb["doneN"].get(k, 0) >= v for k, v in sa["doneN"].items()) and sb["doneN"][str(C12)] >= sa["doneN"][str(C12)] + 1 \
                 and all(sb["unlock"]["open"].get(k, 0) >= v for k, v in sa["unlock"]["open"].items())
            check(ok, f"{tag} two tabs: after tab B saves, tab A's right answers and open counts are all still there (Class 12 doneN {sa['doneN'][str(C12)]} -> {sb['doneN'][str(C12)]})")
            check(not st["errs"], f"{tag} no errors or failed requests outside the offline step {st['errs'][:3] or ''}")
            c.close(); shutil.rmtree(path, ignore_errors=True)

            # ---------------- 3) the real old-format Class 12 save: this version gives what BEFORE gives ----------------
            res = {}
            for site, name in ((OLD, "o"), (HERE, "n")):
                SITE[0] = site
                c, st, path = browser(pw, dev, name, sw=False)
                c.add_init_script(f"if (location.protocol.startsWith('http') && !localStorage.getItem('{KEY}')) localStorage.setItem('{KEY}', {json.dumps(json.dumps(FIXTURE))});")
                p = c.new_page(); start(p)
                res[name] = (saved(p), minimap(p), st["errs"][:])
                c.close(); shutil.rmtree(path, ignore_errors=True)
            SITE[0] = HERE
            check(res["n"][0] == res["o"][0] and res["n"][1] == res["o"][1] and not res["n"][2] and not res["o"][2],
                  f"[{dev} old Class 12 save] migrated exactly as {BEFORE} migrates it: same save, same classes open ({' '.join(res['n'][1])})")
            check(len(res["n"][1]) == len(LV) and "locked" not in res["n"][1],
                  f"[{dev} old Class 12 save] nothing locked: all {len(LV)} classes reachable")
finally:
    srv.shutdown(); shutil.rmtree(TMP, ignore_errors=True); shutil.rmtree(PROF, ignore_errors=True)
print(f"{fails} FAILED" if fails else "all offline browser checks passed")
sys.exit(1 if fails else 0)
