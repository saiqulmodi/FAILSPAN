// Offline behaviour without a browser: node tests/offline.test.js
// 1) sw.js itself, run in a sandbox with a fake cache and network: a file neither cached nor reachable gets a real 503
//    (short plain text) instead of nothing; a cached file still comes from the cache offline; core files must all
//    succeed, every class is cached in the background (best effort), every install fetch uses cache: "reload",
//    data/archive/ is never cached or answered; activate deletes only older setu-shilpa-* caches and keeps the other
//    games' caches on the same site (ecos-*, bridgeworks-campus-*); cache name setu-shilpa-v13.
// 2) game.js loadLevel() (sliced out of js/game.js, as tests/game.test.js does) rejects a failed load, so enterLevel()
//    can show the message and Retry; enterLevel() catches it and keeps the full sentence in symbols-only mode.
// 3) the English and Bengali text of the message and the button.
const fs = require("fs"), path = require("path"), vm = require("vm");
const R = path.join(__dirname, "..");
let fails = 0;
const check = (cond, msg) => { if (!cond) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };
const SW = fs.readFileSync(path.join(R, "sw.js"), "utf8");
const LV = JSON.parse(fs.readFileSync(path.join(R, "data/levels.json"), "utf8")).levels;
const ORIGIN = "https://saiqulmodi.github.io/FAILSPAN/";

// ---- a fake service-worker world: caches, network (online / offline), events
function world({ online = true, missing = [] } = {}) {
  const stores = {}, fetched = [], net = { online };
  const key = r => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;
  const file = u => { const p = new URL(u).pathname.replace("/FAILSPAN/", "") || "index.html"; return p.endsWith("/") ? p + "index.html" : p; };
  const respond = u => {
    const f = path.join(R, file(u));
    if (missing.some(m => u.endsWith(m)) || !fs.existsSync(f)) return new Response("not found", { status: 404 });
    return new Response(fs.readFileSync(f), { status: 200 });
  };
  const fetchFn = async req => {
    const u = key(req); fetched.push({ url: u, cache: typeof req === "string" ? "default" : req.cache });
    if (!net.online) throw new TypeError("Failed to fetch");
    return respond(u);
  };
  const open = async name => {
    const m = stores[name] || (stores[name] = new Map());
    return {
      match: async r => { const v = m.get(key(r)); return v ? v.clone() : undefined; },
      put: async (r, res) => { m.set(key(r), res.clone()); },
      add: async r => { const res = await fetchFn(r); if (!res.ok) throw new TypeError("bad status " + res.status); m.set(key(r), res); },
      addAll: async rs => { const got = []; for (const r of rs) { const res = await fetchFn(r); if (!res.ok) throw new TypeError("bad status " + res.status); got.push([key(r), res]); } got.forEach(([k, v]) => m.set(k, v)); },
      keys: async () => [...m.keys()].map(u => ({ url: u })),
      delete: async r => m.delete(key(r)),
    };
  };
  const caches = {
    open, keys: async () => Object.keys(stores), delete: async n => delete stores[n],
    match: async r => { for (const n of Object.keys(stores)) { const v = stores[n].get(key(r)); if (v) return v.clone(); } return undefined; },
  };
  const listeners = {};
  const self = { addEventListener: (t, f) => { listeners[t] = f; }, location: new URL(ORIGIN + "sw.js"), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  vm.runInNewContext(SW, { self, caches, fetch: fetchFn, Request: class { constructor(u, o) { this.url = key(u); this.cache = (o || {}).cache || "default"; this.method = "GET"; } },
    Response, URL, Promise, console });
  const fire = async (type, req) => {
    let waited = null, responded = null;
    const ev = { request: req, waitUntil: p => { waited = p; }, respondWith: p => { responded = p; } };
    listeners[type](ev);
    if (waited) await waited;
    return { responded: responded === null ? null : await responded, called: responded !== null };
  };
  const get = u => fire("fetch", { url: key(u), method: "GET" });
  return { stores, fetched, net, fire, get, CACHE: vm.runInNewContext(SW.match(/const CACHE = "[^"]+";/)[0] + " CACHE"), caches };
}

(async () => {
  // ---- 1) sw.js
  let w = world();
  check(w.CACHE === "setu-shilpa-v13", `cache name is setu-shilpa-v13 (got ${w.CACHE})`);
  w.stores["setu-shilpa-v12"] = new Map([["x", new Response("old")]]);                      // the previous version's cache
  w.stores["setu-shilpa-v11"] = new Map([["x", new Response("older")]]);                    // an even older one
  const OTHERS = ["ecos-v8", "ecos-v7", "bridgeworks-campus-v18", "bridgeworks-campus-v16"]; // the other games on this site
  OTHERS.forEach(n => { w.stores[n] = new Map([[ORIGIN.replace("FAILSPAN/", "x/") + n, new Response(n)]]); });
  await w.fire("install");
  const cached = [...w.stores[w.CACHE].keys()].map(u => u.replace(ORIGIN, ""));
  const core = ["", "index.html", "game.json", "js/unlock.js", "js/game.js", "data/levels.json", "vendor/three.module.min.js"];
  const classes = LV.map(l => `data/q/${l.l}.json`);
  check(core.every(f => cached.includes(f)) && classes.every(f => cached.includes(f)) && cached.includes("data/handbook.json"),
        `install caches the core files, all ${classes.length} classes and the handbook (${cached.length} files)`);
  check(!cached.some(f => f.includes("archive")), "install caches nothing from data/archive/");
  check(w.fetched.length > 0 && w.fetched.every(f => f.cache === "reload"), `every install fetch uses cache: "reload" (${w.fetched.length} fetches)`);
  await w.fire("activate");
  const left = Object.keys(w.stores).sort();
  check(!left.includes("setu-shilpa-v12") && !left.includes("setu-shilpa-v11") && left.includes(w.CACHE),
        `activate deletes the older setu-shilpa-v12 and setu-shilpa-v11 and keeps ${w.CACHE}`);
  check(OTHERS.every(n => left.includes(n)) && left.length === OTHERS.length + 1,
        `activate keeps every ecos-* and bridgeworks-campus-* cache (left: ${left.join(", ")})`);
  let kept = true;
  for (const n of OTHERS) { const v = w.stores[n] && w.stores[n].get(ORIGIN.replace("FAILSPAN/", "x/") + n); kept = kept && !!v && (await v.clone().text()) === n; }
  check(kept, "...with their files untouched");

  w.net.online = false;
  let r = (await w.get("data/q/12.json")).responded;
  check(r && r.status === 200 && JSON.parse(await r.text()).q.length > 0, "offline: a cached class is answered from the cache (200, its questions)");
  await (await w.caches.open(w.CACHE)).delete("data/q/12.json");
  r = (await w.get("data/q/12.json")).responded;
  check(r instanceof Response && r.status === 503, `offline: a file neither cached nor reachable gets a real Response with status 503 (got ${r && r.status})`);
  check(r && /^text\/plain/.test(r.headers.get("Content-Type")) && (await r.text()) === "Offline and not saved on this device yet.",
        "...with a short plain-text body: \"Offline and not saved on this device yet.\"");
  w.net.online = true;
  r = (await w.get("data/q/12.json")).responded;
  check(r && r.status === 200, "back online: the same file loads again (200)");
  const arch = await w.get("data/archive/removed-duplicates.json");
  check(!arch.called, "a request under data/archive/ is not answered by the service worker (left to the network, never cached)");

  w = world({ missing: ["js/game.js"] });                                                    // a core file fails: the install fails
  let failed = false; try { await w.fire("install"); } catch (e) { failed = true; }
  check(failed, "install fails when a core file cannot be fetched (core files must all succeed)");
  w = world({ missing: ["data/q/16.json"] });                                                // a class file fails: the install still succeeds
  failed = false; try { await w.fire("install"); } catch (e) { failed = true; }
  const got = [...(w.stores[w.CACHE] || new Map()).keys()];
  check(!failed && !got.some(u => u.endsWith("data/q/16.json")) && got.some(u => u.endsWith("data/q/15.json")),
        "one class file failing does not stop the install; the other classes are still cached (best effort)");

  // ---- 2) game.js: loadLevel() rejects a failed load; enterLevel() catches it
  const src = fs.readFileSync(path.join(R, "js/game.js"), "utf8");
  const a = src.indexOf("  async function loadLevel("), b = src.indexOf("  function newCur(", a);
  check(a > 0 && b > a, "js/game.js: loadLevel() found");
  const make = fetchFn => new Function("fetch", "const QCACHE = {};\n" + src.slice(a, b) + "\nreturn loadLevel;")(fetchFn);
  let threw = null;
  try { await make(async () => new Response("Offline and not saved on this device yet.", { status: 503 }))(12); } catch (e) { threw = e; }
  check(threw && /HTTP 503/.test(threw.message), `loadLevel() rejects on a 503 answer (${threw && threw.message})`);
  threw = null; try { await make(async () => { throw new TypeError("Failed to fetch"); })(12); } catch (e) { threw = e; }
  check(threw instanceof TypeError, "loadLevel() rejects when the fetch itself fails");
  const ok = await make(async u => new Response(fs.readFileSync(path.join(R, u)), { status: 200 }))(12);
  check(Array.isArray(ok) && ok.length === LV.find(l => l.l === 12).n, `loadLevel() still loads a class normally (${ok.length} live questions in Class 12)`);
  const e1 = src.indexOf("  async function enterLevel("), e2 = src.indexOf("  function renderClassbar(", e1), enter = src.slice(e1, e2);
  check(/try \{ cur\.all = await loadLevel\(level\); \}\s*catch \(e\)/.test(enter) && enter.includes('id="q-retry"') && enter.includes("enterLevel(level)"),
        "enterLevel() catches a failed load and shows a Retry button that opens the class again");
  check(enter.includes('t("This class needs an internet connection the first time you open it.")') && !/sym\(|SYM \?[^\n]*internet/.test(enter.slice(enter.indexOf("catch (e)"))),
        "the message is the full sentence through t(), not cut down by sym() / SYM in symbols-only mode");

  // ---- 3) the text, English and Bengali
  const i18n = fs.readFileSync(path.join(R, "js/i18n.js"), "utf8");
  const BN = vm.runInNewContext("(" + i18n.slice(i18n.indexOf("{", i18n.indexOf("const BN")), i18n.indexOf("\n  };", i18n.indexOf("const BN")) + 4) + ")");
  check(BN["This class needs an internet connection the first time you open it."] === "প্রথমবার খোলার সময় এই শ্রেণির জন্য ইন্টারনেট সংযোগ লাগবে।",
        "Bengali message: প্রথমবার খোলার সময় এই শ্রেণির জন্য ইন্টারনেট সংযোগ লাগবে।");
  check(BN["Try again"] === "আবার চেষ্টা করো" && enter.includes('🔄 ${esc(t("Try again"))}'), "button: \"🔄 Try again\" / \"🔄 আবার চেষ্টা করো\" (the existing \"Try again\" text)");

  console.log(fails ? `${fails} FAILED` : "all offline checks passed");
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log("FAIL", e.stack); process.exit(1); });
