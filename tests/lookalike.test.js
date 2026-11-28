// The deck-spacing test covers the bank rule: node tests/lookalike.test.js
// For every pair of live questions inside one class that the bank rule (similar_key() in tools/similar.py) calls
// similar, the look-alike test of spread() in js/game.js (its sig() and alike(), sliced out of the real file as
// tests/game.test.js does) must call them alike too, so the game always keeps them 10 apart. spread() is
// deliberately broader (it also spaces out questions that only open the same way); that is not checked here.
// The pairs come from Python, from the very function the bank checker uses. Nothing is written to the project.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const R = path.join(__dirname, "..");
let fails = 0;
const check = (cond, msg) => { if (!cond) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

// ---- spread()'s own sig() and alike(), exactly as written in js/game.js
const src = fs.readFileSync(path.join(R, "js/game.js"), "utf8");
const at = src.indexOf("  function spread(items"), from = src.indexOf("    const sig = q =>", at), to = src.indexOf("    const sigs = new Map", from);
if (at < 0 || from < 0 || to < 0) throw new Error("js/game.js: could not find sig()/alike() inside spread()");
const { sig, alike } = new Function(src.slice(from, to) + "\n    return { sig, alike };")();
const same = (a, b) => alike(sig({ q: a }), sig({ q: b }));

// the slice really is the look-alike test: one pair it must catch, one it must not
check(same("Match List I with List II. A. Force", "Match List I with List II. A. Energy"), "slice works: same first five words are alike");
check(!same("What is the SI unit of force?", "Which gas do plants take in during photosynthesis?"), "slice works: unrelated questions are not alike");

// ---- every bank-rule pair inside one class, from tools/similar.py
const PY = `
import sys, os, json, collections
sys.dont_write_bytecode = True
R = sys.argv[1]
sys.path.insert(0, os.path.join(R, "tools"))
from similar import similar_key
out = []
for L in json.load(open(os.path.join(R, "data", "levels.json"), encoding="utf-8"))["levels"]:
    rows = json.load(open(os.path.join(R, "data", "q", str(L["l"]) + ".json"), encoding="utf-8"))["q"]
    groups = collections.defaultdict(list)
    for i, r in enumerate(rows):
        if r:
            groups[similar_key(r[1])[0]].append(i)
    for g in groups.values():
        for a in range(len(g)):
            for b in range(a + 1, len(g)):
                out.append([L["l"], L["name"], g[a], g[b]])
print(json.dumps(out))
`;
const py = spawnSync("python", ["-X", "utf8", "-c", PY, R], { encoding: "utf8", maxBuffer: 64 << 20, env: Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8" }) });
if (py.status !== 0) { console.log(py.stderr); throw new Error("python could not list the bank-rule pairs"); }
const pairs = JSON.parse(py.stdout);
const rows = {};
const row = (level, i) => (rows[level] = rows[level] || JSON.parse(fs.readFileSync(path.join(R, `data/q/${level}.json`), "utf8")).q)[i];
const misses = pairs.filter(([level, , a, b]) => !same(row(level, a)[1], row(level, b)[1]));
check(pairs.length > 0, `bank-rule pairs inside one class: ${pairs.length}`);
check(misses.length === 0, `spread() calls every one of them alike: ${misses.length} misses` +
  misses.slice(0, 10).map(([level, name, a, b]) => `\n      ${name} rows ${a} and ${b}: ${JSON.stringify(row(level, a)[1]).slice(0, 60)} / ${JSON.stringify(row(level, b)[1]).slice(0, 60)}`).join(""));

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
