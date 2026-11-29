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
  ${slice("  const RECENT = {};", "\n")}
  const idxOf = level => LV.findIndex(l => l.l === level);
  const renderChips = () => {};
  // renderCard(): only the lines that pick the card and remember it as shown, taken from game.js
  const renderCard = () => { const $ = () => null;
    ${slice("    const c = $(\"card\"), q = cur.deck[", "    if (!q)")} return q; };
  ${slice("  const DONE = {};", "  const coverage")}
  const openOf = level => U.state(LV, S, idxOf(level));
  ${slice("  async function loadLevel(", "  function newCur(")}
  ${slice("  function spread(items", "  function setSubject(")}
  ${slice("  function setSubject(", "  // ---------------- question card")}
  // play(n): what the player sees, as in the page: the card setSubject() rendered, then "Next" (nextQ) n - 1 times
  const play = n => { const out = [renderCard()]; for (let k = 1; k < n; k++) { cur.qi++; out.push(renderCard()); } return out; };
  return { markDone, isDone, bits, loadLevel, spread, setSubject, play, RECENT, enter: c => { cur = c; }, cur: () => cur, DONE };`);
const fetchFile = async url => ({ ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(path.join(R, url), "utf8")) });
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
  }
  // ---- 3b) a rebuilt deck remembers what was just shown (fixed 29-Nov-2026: setSubject() used to forget, and 6 of the
  // last 10 came straight back in a pool of 20). The memory is per class, in this tab only (RECENT), never saved.
  {
    const L11 = lvOf("Class 11"), S = player(idx("Class 10"), { [lvOf("Class 10")]: 10 });     // Class 11: 20 open
    let back = 0, rows = 0;
    for (let t = 0; t < 200; t++) {
      const G = Game(U, LV, S, fetchFile), all = await G.loadLevel(L11);
      G.enter({ level: L11, all }); G.setSubject(null); const before = G.play(10);
      G.enter({ level: L11, all }); G.setSubject(null); const after = G.play(10);           // the player re-enters the class
      back += after.filter(q => before.includes(q)).length;
      rows += after.every(q => all.slice(0, 20).includes(q)) ? 0 : 1;
    }
    check(back === 0 && rows === 0, `re-entering a pool of 20 right after 10 were shown: 0 of those 10 in the next 10 (200 tries, ${back} came back), still only the 20 open`);
  }
  {
    const L12 = lvOf("Class 12"), S = player(idx("Class 12")), G = Game(U, LV, S, fetchFile), all = await G.loadLevel(L12);
    const bySubj = {}; all.forEach(q => { bySubj[q.s] = (bySubj[q.s] || 0) + 1; });
    const [a, b] = Object.entries(bySubj).filter(([, n]) => n >= 30).map(([s]) => s);
    G.enter({ level: L12, all }); G.setSubject(a); const seq = G.play(10);
    G.setSubject(b); seq.push(...G.play(5)); G.setSubject(a); seq.push(...G.play(10)); G.setSubject(null); seq.push(...G.play(10));
    check(repeatsWithin(seq, 10) === 0, `subject chips ${a} -> ${b} -> back to ${a} -> all: 35 shown, no question back within 10`);
  }
  {
    // a pool of 12: only 2 are fresh after 10 were shown; those come first, then the ones seen longest ago
    const L9 = lvOf("Class 9"), all = (await Game(U, LV, player(0), fetchFile).loadLevel(L9)).slice(0, 12);   // Class 9 player: all 12 open
    let bad = 0, firstFresh = 0;
    for (let t = 0; t < 100; t++) {
      const G = Game(U, LV, player(idx("Class 9")), fetchFile);
      G.enter({ level: L9, all }); G.setSubject(null); const before = G.play(10);
      G.enter({ level: L9, all }); G.setSubject(null); const after = G.play(12);
      if (after.slice(0, 2).every(q => !before.includes(q))) firstFresh++;
      if (repeatsWithin(before.concat(after), 10)) bad++;
    }
    check(firstFresh === 100 && bad === 0, `a pool of 12 re-entered after 10 shown: the 2 fresh ones come first (${firstFresh}/100), then no question back within 10 (${bad} bad)`);
  }
  {
    // pools of 10, 3 and 1, re-entered again and again after a random number shown: no crash, never twice in a row
    const L9 = lvOf("Class 9"), base = await Game(U, LV, player(0), fetchFile).loadLevel(L9);
    for (const n of [10, 3, 1]) {
      const all = base.slice(0, n), G = Game(U, LV, player(idx("Class 9")), fetchFile); let seq = [], ok = true;
      try { for (let t = 0; t < 60; t++) { G.enter({ level: L9, all }); G.setSubject(null); seq = seq.concat(G.play(1 + (t * 7) % 13)); } } catch (e) { ok = false; }
      const twice = seq.filter((q, k) => k && q === seq[k - 1]).length;
      check(ok && seq.every(q => all.includes(q)) && (n === 1 ? seq.every(q => q === all[0]) : twice === 0),
        n === 1 ? "a pool of 1, re-entered 60 times: no crash, it just shows that question" : `a pool of ${n}, re-entered 60 times: no crash, never the same question twice in a row`);
    }
  }
  {
    // the memory is per class: another class starts clean and does not wipe the first one's memory; a reload starts clean
    const S = player(idx("Class 10"), { [lvOf("Class 10")]: 10 }), G = Game(U, LV, S, fetchFile), L11 = lvOf("Class 11"), L12 = lvOf("Class 12");
    const a11 = await G.loadLevel(L11), a12 = await G.loadLevel(L12);
    G.enter({ level: L11, all: a11 }); G.setSubject(null); const before = G.play(10);
    G.enter({ level: L12, all: a12 }); G.setSubject(null); G.play(10);
    check(G.RECENT[L12].length === 10 && G.RECENT[L12].every(q => a12.includes(q)) && G.RECENT[L11].every(q => before.includes(q)),
      "memory per class: Class 12's memory holds only Class 12 questions, Class 11's is kept");
    G.enter({ level: L11, all: a11 }); G.setSubject(null);
    check(G.play(10).every(q => !before.includes(q)), "...back in Class 11 after Class 12: its last 10 still stay out of the next 10");
    const R = Game(U, LV, JSON.parse(JSON.stringify(S)), fetchFile), r11 = await R.loadLevel(L11);   // a reload: nothing remembered
    R.enter({ level: L11, all: r11 }); R.setSubject(null);
    check(!R.RECENT[L11] || R.RECENT[L11].length === 1, "after a reload the memory starts empty (it is never saved)");
    check(R.cur().deck.length === 20 && new Set(R.cur().deck).size === 20 && R.play(30).length === 30, "...and the class plays normally: 20 open, each once in the deck");
  }
  // ---- 6) a short previous class (owner, 29-Nov-2026): the next class opens fully at 100 right answers in the
  // previous class, or at all of its live questions when it has fewer than 100 (fixed: it used to stop at 70 of 500).
  // Made-up classes here; FAILSPAN's real classes all have more than 100 (rule 9).
  {
    const next = (prevN, right, nextN = 500) => {
      const SM = [{ l: "A", n: prevN }, { l: "B", n: nextN }], s = { start: 0, doneN: { A: right }, unlock: null };
      U.migrate(SM, s, false); U.update(SM, s); return U.state(SM, s, 1);
    };
    check(next(60, 60).full, "previous class of 60 live questions, all 60 right: the next class opens fully");
    check(!next(60, 59).full && next(60, 59).count === 60, "previous class of 60, 59 right: the next class stays at 10 + 10 x 5 = 60");
    check(next(100, 100).full && !next(100, 99).full && next(100, 99).count === 100, "previous class of exactly 100: full at 100 right, 99 right -> 100 open (as before)");
    check(next(101, 100).full && !next(101, 99).full && next(101, 99).count === 100, "previous class of 101: full at 100 right, 99 right -> 100 open (as before)");
    check(next(5, 5).full && !next(5, 4).full && next(5, 4).count === 10, "previous class of 5 live questions: needs all 5 (4 right -> still the 10-question demo)");
    check(next(60, 59, 30).full && next(60, 59, 30).count === 30 && !next(60, 9, 30).full && next(60, 9, 30).count === 10,
      "never more open than the class has: a 30-question class that earned 60 shows its 30 (all), with 9 right its 10-question demo");
    check(U.fullAt({ n: 60 }) === 60 && U.fullAt({ n: 4140 }) === U.FULL_AT && U.FULL_AT === 100, "fullAt(previous class) = min(FULL_AT, its live questions); FULL_AT is still 100");
    check(LV.every(l => U.fullAt(l) === 100), "every real FAILSPAN class has more than 100 live questions, so their threshold stays 100");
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
