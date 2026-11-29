// Runs every test suite and prints a total: node tests/run_all.js
// (the browser suite needs Python with Playwright and its Chromium: pip install playwright && playwright install chromium)
const { spawnSync } = require("child_process"), path = require("path");
const T = path.join(__dirname);
const SUITES = [
  ["node", ["unlock.test.js"]], ["node", ["truss.test.js"]], ["node", ["weekly.test.js"]], ["node", ["game.test.js"]],
  ["node", ["text.test.js"]], ["node", ["lookalike.test.js"]], ["python", ["similar.test.py"]], ["python", ["bank.test.py"]], ["python", ["game_browser.test.py"]],
  ["node", ["offline.test.js"]], ["python", ["offline_browser.test.py"]],
];
let bad = 0, ok = 0, fail = 0, xfail = 0;
for (const [cmd, args] of SUITES) {
  const r = spawnSync(cmd, ["-X", "utf8"].filter(() => cmd === "python").concat(args.map(a => path.join(T, a))),
                      { encoding: "utf8", env: Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8" }) });
  const out = (r.stdout || "") + (r.stderr || ""), n = re => (out.match(re) || []).length;
  const o = n(/^ok\b/gm), f = n(/^(FAIL|XPASS)\b/gm), x = n(/^XFAIL\b/gm);
  ok += o; fail += f; xfail += x;
  if (r.status !== 0) { bad++; console.log(out.split("\n").filter(l => /^(FAIL|XPASS)|Error|error/.test(l)).slice(0, 20).join("\n")); }
  console.log(`${r.status === 0 ? "PASS" : "FAIL"}  ${args[0].padEnd(22)} ${o} ok, ${f} failed${x ? `, ${x} expected failures (documented)` : ""}${r.status === 0 ? "" : ` (exit ${r.status})`}`);
}
console.log(`\n${bad ? `${bad} SUITE(S) FAILED` : "ALL SUITES PASS"}: ${ok} ok, ${fail} failed, ${xfail} expected failures (documented)`);
process.exit(bad ? 1 : 0);
