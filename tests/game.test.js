// The game.js side of the rules, with game.js's own functions sliced out of js/game.js (as tests/unlock.test.js does):
// markDone()/bits() (a question answered right counts once), loadLevel() (empty rows left out), spread() and
// setSubject() (which questions are drawn, in what order), and the edge cases of the unlock rules.
// Run: node tests/game.test.js. XFAIL = a documented expected failure (a known gap), not counted as a failure.
const fs = require("fs"), path = require("path");
const R = path.join(__dirname, "..");
const U = require("../js/unlock.js");
const LV = JSON.parse(fs.readFileSync(path.join(R, "data/levels.json"), "utf8")).levels;
const src = fs.readFileSync(path.join(R, "js/game.js"), "utf8");
let fails = 0, xfails = 0;
const check = (cond, msg) => { if (!cond) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };
// expected failure: the intended rule is written, the current code does not meet it yet (see the comment at the call)
const xfail = (cond, msg) => { if (cond) { fails++; console.log("XPASS", msg, "(now passes: turn it into a normal check)"); } else { xfails++; console.log("XFAIL", msg); } };
const slice = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`js/game.js: could not find ${from}`);
  return src.slice(a, b);
};
// a little game: S, LV, cur and the functions exactly as written in game.js; page-only helpers are no-ops
const Game = new Function("U", "LV", "S", "fetch", `
  const QCACHE = {}, designs = {}; let cur = null; const UNLOCK_ALL = false;
  const idxOf = level => LV.findIndex(l => l.l === level);
  const renderChips = () => {}, renderCard = () => {};
  ${slice("  const DONE = {};", "  const coverage")}
  const openOf = level => U.state(LV, S, idxOf(level));
  ${slice("  async function loadLevel(", "  function newCur(")}
  ${slice("  function spread(items)", "  function setSubject(")}
  ${slice("  function setSubject(", "  // ---------------- question card")}
  return { markDone, isDone, bits, loadLevel, spread, setSubject, enter: c => { cur = c; }, cur: () => cur, DONE };`);
const fetchFile = async url => ({ json: async () => JSON.parse(fs.readFileSync(path.join(R, url), "utf8")) });
const idx = name => LV.findIndex(l => l.name === name);
const lvOf = name => LV[idx(name)].l;
const player = (start, doneN = {}) => { const s = { start, doneN, done: {}, unlock: null }; U.migrate(LV, s, false); return s; };
const raw = level => JSON.parse(fs.readFileSync(path.join(R, `data/q/${level}.json`), "utf8")).q;
// what the player sees: the card shows deck[qi % deck.length] and "Next" adds 1 to qi (renderCard / nextQ)
const shown = (deck, n) => Array.from({ length: n }, (_, k) => deck[k % deck.length]);
const repeatsWithin = (seq, w) => { let n = 0; seq.forEach((q, k) => { for (let j = Math.max(0, k - w); j < k; j++) if (seq[j] === q) { n++; break; } }); return n; };

(async () => {
  // ---- 1) a question answered right counts once (markDone, as answer() calls it)
  {
    const S = player(idx("Class 12")), G = Game(U, LV, S, fetchFile), L = lvOf("Class 12");
    G.markDone(L, 77); U.update(LV, S);
    const once = { n: S.doneN[L], open: JSON.stringify(S.unlock), bitmap: S.done[L] };
    G.markDone(L, 77); U.update(LV, S);
    check(S.doneN[L] === 1 && JSON.stringify(S.unlock) === once.open && S.done[L] === once.bitmap && G.isDone(L, 77),
      "answered right twice in one session: doneN stays 1, open counts unchanged, the bit stays set");
    const saved = JSON.parse(JSON.stringify(S)), G2 = Game(U, LV, saved, fetchFile);   // a reload: bits read back from the saved bitmap
    check(G2.isDone(L, 77), "after a reload the bit is read back from the saved bitmap");
    G2.markDone(L, 77); U.update(LV, saved);
    check(saved.doneN[L] === 1 && saved.done[L] === once.bitmap && JSON.stringify(saved.unlock) === once.open,
      "answered right again after a reload: doneN stays 1, the bitmap and the open counts do not change");
    for (let r = 0; r < 10; r++) G2.markDone(L, 200 + r); for (let r = 0; r < 10; r++) G2.markDone(L, 200 + r); U.update(LV, saved);
    check(saved.doneN[L] === 11 && U.state(LV, saved, idx("BE")).count === 20, "10 new questions right twice each: doneN 11 (not 21), BE opens 20 (not 30)");
  }
  // ---- 3) spread() and setSubject(): which questions are drawn and in what order
  const deckOf = async (S, name, subject = null) => {
    const G = Game(U, LV, S, fetchFile), L = lvOf(name), all = await G.loadLevel(L);
    G.enter({ level: L, all }); G.setSubject(subject); return { G, L, all, deck: G.cur().deck };
  };
  {
    const { deck, all, L } = await deckOf(player(idx("Class 12")), "Class 12");
    const rows = raw(L);
    check(deck.length === all.length && new Set(deck).size === deck.length, `Class 12 fully open: the deck holds each of its ${all.length} live questions once`);
    check(deck.every(q => rows[q.i] && rows[q.i][1] === q.q), "Class 12: never an empty row (every drawn question is a live row)");
    const seq = shown(deck, 6000);
    check(repeatsWithin(seq, 10) === 0, "Class 12: 6,000 questions shown in a row, no exact repeat within 10");
  }
  {
    const S = player(idx("Class 10"), { [lvOf("Class 10")]: 10 });          // Class 11 has 20 open
    const { deck, all } = await deckOf(S, "Class 11"), first20 = all.slice(0, 20);
    check(deck.length === 20 && deck.every(q => first20.includes(q)), "Class 11 with 20 open: only its first 20 live questions are drawn");
    check(repeatsWithin(shown(deck, 200), 10) === 0, "Class 11 with 20 open (pool > 10): no exact repeat within 10 over 200 shown");
    const locked = await deckOf(S, "Class 8");
    check(locked.deck.length === 0, "Class 8 below the start (locked): no question can be drawn (empty deck)");
  }
  {
    const { deck, all, L } = await deckOf(player(idx("Class 12")), "BE"), rows = raw(L);
    const firstLive = rows.map((r, i) => r ? i : -1).filter(i => i >= 0).slice(0, 10);
    check(deck.length === 10 && deck.map(q => q.i).sort((a, b) => a - b).join() === firstLive.join(),
      `BE demo: exactly its first 10 live rows (${firstLive.join(",")}), empty rows skipped`);
  }
  {
    // pools of 2 to 10: never the same question twice in a row, also where the deck starts again
    const all = (await Game(U, LV, player(0), fetchFile).loadLevel(lvOf("Class 9")));
    let twice = 0;
    for (let n = 2; n <= 10; n++) for (let t = 0; t < 50; t++) {
      const S = player(0), G = Game(U, LV, S, fetchFile); G.enter({ level: lvOf("Class 9"), all: all.slice(0, n) }); G.setSubject(null);
      const seq = shown(G.cur().deck, n * 3); seq.forEach((q, k) => { if (k && seq[k - 1] === q) twice++; });
    }
    check(twice === 0, "pools of 2 to 10 questions (50 shuffles each, 3 rounds): never the same question twice in a row");
    // KNOWN GAP (rule 6), found by this test: setSubject() reshuffles on every class entry or subject chip and does
    // not remember what was just shown, so questions shown moments ago can come straight back. Pool of 20, 10 shown
    // (answered wrong, so not moved to the back), then the player taps a subject chip / re-enters the class:
    const S = player(idx("Class 10"), { [lvOf("Class 10")]: 10 }), G = Game(U, LV, S, fetchFile), L = lvOf("Class 11");
    G.enter({ level: L, all: await G.loadLevel(L) }); G.setSubject(null);
    const before = shown(G.cur().deck, 10); G.setSubject(null);
    const after = shown(G.cur().deck, 10), back = after.filter(q => before.includes(q)).length;
    xfail(back === 0, `re-entering a pool of 20 right after 10 were shown: none of those 10 within the next 10 (today ${back} of them come back)`);
  }
  // ---- 6) a previous class with fewer than 100 live questions (made-up 60-question class; FAILSPAN has none today,
  // rule 9 keeps every class at 100 or more). Intended rule: the next class opens fully once every live question of
  // the previous class is answered right. EXPECTED FAIL: the current rule needs 100 right (FULL_AT), so with 60 it
  // stops at 10 + 10 x 6 = 70 questions and the next class can never open fully.
  {
    const SM = [{ l: "A", n: 60 }, { l: "B", n: 500 }], s = { start: 0, doneN: { A: 60 }, unlock: null };
    U.migrate(SM, s, false); U.update(SM, s);
    const b = U.state(SM, s, 1);
    xfail(b.full, `previous class has 60 live questions, all 60 answered right: next class fully open (today: ${b.full ? "full" : b.count + " of 500"})`);
  }
  // ---- 7) starting at the highest class (Expert Engineer)
  {
    const k = idx("Expert Engineer"), S = player(k);
    check(LV.every((l, j) => j === k ? U.state(LV, S, j).full : U.state(LV, S, j).locked), "start at Expert Engineer: every lower class locked, Expert fully open");
    S.doneN = Object.fromEntries(LV.map(l => [l.l, 5000]));
    check(U.update(LV, S) === false && LV.every((l, j) => j === k || U.state(LV, S, j).locked), "...answering everything opens nothing more (no class above, lower ones stay locked)");
    const { deck, all } = await deckOf(S, "Expert Engineer");
    check(deck.length === all.length && all.length === LV[k].n, `...its deck holds all ${all.length} Expert questions`);
    const lower = await deckOf(S, "IIT");
    check(lower.deck.length === 0 && U.pool(lower.all, U.state(LV, S, idx("IIT"))).length === 0, "...a lower class (IIT) draws nothing, no crash");
  }
  console.log(fails ? `${fails} FAILED` : `all game checks passed${xfails ? ` (${xfails} expected failures, documented)` : ""}`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log("FAIL crashed:", e.stack); process.exit(1); });
