// Golden test (review spec, "make the ranking core testable"): runs core.js on a real snapshot saved by the backtest
// Action and compares with the stored output. A change to the ranking logic that alters this output must regenerate
// it (node tests/golden.test.js --update) and explain the difference in its commit message.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const Core = require("../core.js");

const FIX = path.join(__dirname, "fixtures");
const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };
function run(mode) {
  const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, "snapshot-" + mode + ".json.gz"))).toString());
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  const E = Core.engine({ world: mode, map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
    sets: s.sets, exempt: new Set(s.exempt), locks: [] }, s.settings);
  const rows = E.analyse(), plan = E.makePlan();
  const r2 = (x) => x == null ? null : Math.round(x * 100) / 100;
  return {
    ranked: rows.length,
    top: rows.slice().sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id))).slice(0, 40).map((r) => [String(r.id), r2(r.score), r.Q, r.buy, r.sell]),
    picks: plan.picks.map((p) => [p.kind || "item", String(p.id), p.Q, p.buy, p.sell, Math.round(p.p4h)]),
    excludedByCheck: Object.values(E.all).reduce((acc, r) => { for (const n of r.failed || []) acc[n] = (acc[n] || 0) + 1; return acc; }, {})
  };
}
for (const mode of ["hc", "main"]) {
  const gold = path.join(FIX, "golden-" + mode + ".json");
  if (process.argv.includes("--update")) { fs.writeFileSync(gold, JSON.stringify(run(mode), null, 1)); continue; }
  test("golden output: " + mode, () => assert.deepEqual(run(mode), JSON.parse(fs.readFileSync(gold, "utf8"))));
}

// Sam, Dec 6: no pick costs more than a third of cash, or one slot's share if that's bigger
for (const mode of ["hc", "main"]) test("no pick takes more than the per-pick cap: " + mode, () => {
  const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, "snapshot-" + mode + ".json.gz"))).toString());
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  for (const cash of [s.settings.cash, 10e6, 900e6]) {
    const st = Object.assign({}, s.settings, { cash });
    const E = Core.engine({ world: mode, map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
      sets: s.sets, exempt: new Set(s.exempt), locks: [] }, st);
    E.analyse();
    for (const p of E.makePlan().picks) assert.ok(p.Q * p.buy <= cash * Math.max(1 / st.slots, Core.MAX_PICK_SHARE) + 1e-6, mode + " " + (p.id || p.kind) + " costs " + p.Q * p.buy);
  }
});
