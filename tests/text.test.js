// Garbled text (mojibake) check over the code and data: UTF-8 text that was read as Windows-1252 / Latin-1 and
// saved again, e.g. "\u00ce\u00a3F" for "\u03a3F". Fails when any file is not valid UTF-8, when any run of characters turns
// back into different valid UTF-8 text once re-encoded as cp1252 or Latin-1, or when a character typical of mojibake
// appears outside the small allow-list of real uses below. This file writes those characters as \u escapes only.
// Run: node tests/text.test.js
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const R = path.join(__dirname, "..");
let fails = 0;
const check = (cond, msg) => { if (!cond) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

// ---- the files: everything git tracks with a text extension (the folder itself when git is not there)
const TEXT = /\.(js|mjs|html|css|json|md|py|yml|yaml|txt|bat|svg|xml|webmanifest)$/i;
function files() {
  try { return execFileSync("git", ["-C", R, "ls-files"], { encoding: "utf8" }).split("\n").filter(f => TEXT.test(f)); }
  catch (e) {
    const out = [], walk = d => fs.readdirSync(path.join(R, d), { withFileTypes: true }).forEach(x => {
      const p = d ? d + "/" + x.name : x.name;
      if (x.isDirectory()) { if (x.name !== ".git" && x.name !== "node_modules") walk(p); } else if (TEXT.test(p)) out.push(p);
    });
    walk(""); return out;
  }
}

// ---- 1. re-decoding: a lead byte and its continuation bytes, as cp1252 / Latin-1 characters, that form valid UTF-8
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94,
  0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
const byteOf = ch => { const c = ch.codePointAt(0); return c < 0x100 ? c : CP1252[c] ?? null; };   // Latin-1 covers 0x80-0x9f as C1 too
const strict = new TextDecoder("utf-8", { fatal: true });
function redecoded(s) {
  const hits = [], ch = [...s];
  for (let i = 0; i < ch.length; i++) {
    const b = byteOf(ch[i]);
    if (b === null || b < 0xc2 || b > 0xf4) continue;
    const n = b < 0xe0 ? 1 : b < 0xf0 ? 2 : 3, seq = [b];
    for (let k = 1; k <= n && i + k < ch.length; k++) { const x = byteOf(ch[i + k]); if (x === null || x < 0x80 || x > 0xbf) break; seq.push(x); }
    if (seq.length !== n + 1) continue;
    try { hits.push([ch.slice(i, i + n + 1).join(""), strict.decode(Uint8Array.from(seq))]); } catch (e) {}
  }
  return hits;
}

// ---- 2. characters typical of mojibake (A-tilde, A-circumflex, I-circumflex, I-diaeresis, A-ring, Eth, a-circumflex,
// the euro sign, eth, the replacement character, C1 controls); each use must match an allow-list entry
const SUSPECT = /[\u00c3\u00c2\u00ce\u00cf\u00c5\u00d0\u00e2\u20ac\u00f0\ufffd\u0080-\u009f]/g;
const ALLOW = [
  [/\d \u00c5/, "\u00c5 after a number: the angstrom unit (Bohr radius questions, Classes 12, 13, 14)"],
  [/(unit vector|\u098f\u0995\u0995 \u09ad\u09c7\u0995\u09cd\u099f\u09b0) \u00e2/, "\u00e2 = the unit vector a-hat (data/q/13.json row 4035)"],
  [/\u20ac\d/, "\u20ac before an amount: euro prices (tools/source/q/6.json)"],
];
const allowed = (line, at) => ALLOW.some(([re]) => { const m = line.slice(Math.max(0, at - 30), at + 2); return re.test(m); });
function suspects(line) {
  const out = [];
  for (const m of line.matchAll(SUSPECT)) if (!allowed(line, m.index)) out.push(m[0]);
  return out;
}

// ---- the detectors themselves catch real mojibake and pass the real uses
const M = s => Buffer.from(s, "utf8").toString("latin1");      // what a UTF-8 text looks like read as Latin-1
const W = s => [...Buffer.from(s, "utf8")].map(b => String.fromCodePoint(Object.entries(CP1252).find(([, v]) => v === b)?.[0] ?? b)).join("");   // ... as cp1252
for (const good of ["\u03a3F = 0", "\u2019", "\ud83d\udd25", "\u00e9", "\u20b9", "\u09b6\u09cd\u09b0\u09c7\u09a3\u09bf", "\u00b0C", "\u2014"]) {
  check(redecoded(W(good)).length > 0 || redecoded(M(good)).length > 0, `detector: garbled ${JSON.stringify(W(good))} (for ${JSON.stringify(good)}) is caught`);
  check(redecoded(good).length === 0, `detector: ${JSON.stringify(good)} itself is not flagged`);
}
check(redecoded("They balance: \u00ce\u00a3F = 0.").length === 1 && suspects("They balance: \u00ce\u00a3F = 0.").length === 1, "detector: the old forces message is caught by both checks");
for (const ok of ["a0 = 0.53 \u00c5", "\"1.06 \u00c5\"", "this is the unit vector \u00e2.", "costs \u20ac2,000"])
  check(suspects(ok).length === 0 && redecoded(ok).length === 0, `detector: allow-listed ${JSON.stringify(ok)} passes`);

// ---- the repo
const list = files(); let bad = [], notUtf8 = [];
for (const f of list) {
  const buf = fs.readFileSync(path.join(R, f));
  let s; try { s = strict.decode(buf); } catch (e) { notUtf8.push(f); continue; }
  s.split("\n").forEach((line, k) => {
    for (const [from, to] of redecoded(line)) bad.push(`${f}:${k + 1}: ${JSON.stringify(from)} looks like ${JSON.stringify(to)} read in the wrong encoding`);
    for (const c of suspects(line)) bad.push(`${f}:${k + 1}: ${JSON.stringify(c)} (U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}) not in the allow-list: ...${line.slice(Math.max(0, line.indexOf(c) - 30), line.indexOf(c) + 20)}...`);
  });
}
check(list.length > 40 && list.includes("js/game.js") && list.includes("data/q/12.json") && list.includes("js/i18n.js"), `scanned ${list.length} text files, code and question data included`);
check(!notUtf8.length, `every text file is valid UTF-8${notUtf8.length ? ": " + notUtf8.join(", ") : ""}`);
check(!bad.length, `no garbled text in code or data${bad.length ? ":\n  " + bad.slice(0, 30).join("\n  ") : ""}`);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
