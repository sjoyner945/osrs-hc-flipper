// Two accounts side by side (tools/sim.js simulateAccounts) and the weight lab's panel (tools/analysis/weight-lab.js)
const test = require("node:test"), assert = require("node:assert");
const { simulate, simulateAccounts } = require("../tools/sim.js"), Lab = require("../tools/analysis/weight-lab.js"), Core = require("../core.js");
const T0 = Date.UTC(2026, 11, 8, 10, 0) / 1000;
const rec = (ts, id, o) => Object.assign({ ts, kind: "item", ids: [String(id)], sample: "top", score: 90 - id, buy: 100, list: 120, mkt: 100, mktHi: 120, Q: 1000, p4h: 20000 - id }, o);
const runs = [0, 1, 2, 3].map((i) => { const ts = T0 + i * 1800; return { ts, recs: new Map([1, 2, 3].map((id) => [String(id), rec(ts, id)])) }; });
const blocks = []; for (let t = T0; t < T0 + 9000; t += 300) blocks.push({ t, d: Object.fromEntries([1, 2, 3].map((id) => [id, [99, 100, 121, 100]])) });
const o = { cash: 1e6, geSlots: 2, dayStart: 0, dayEnd: 24 };

test("two accounts never have the same item at once", () => {
  const a = [], b = []; simulateAccounts(runs, blocks, [Object.assign({}, o, { trace: a }), Object.assign({}, o, { trace: b })]);
  assert.equal(a.length, runs.length);
  let some = 0; a.forEach((x, i) => { const ids = (y) => [...y.after, ...y.holds].map((z) => String(z.id)), B = new Set(ids(b[i])); for (const id of ids(x)) { some++; assert.ok(!B.has(id), "both have " + id); } });
  assert.ok(some > 0 && b.some((x) => x.after.length));
});
test("one account on its own plays exactly as simulate does", () => {
  assert.deepEqual(simulateAccounts(runs, blocks, [o])[0], simulate(runs, blocks, o));
});
test("the panel is built from the live big-account weights and is the same every time", () => {
  for (const g of Lab.GAPS) { const p = Lab.panel(g); assert.deepEqual(p, Lab.panel(g)); assert.ok(Object.keys(p.mixes).length > 250); }
  const w = Core.bankWeights("hc", 1, 20e6); for (const [k] of Core.FACTORS) assert.equal(Lab.panel("60").live[k], w[k] || 0);
});
test("effects finds a factor level's own effect among combinations", () => {
  const p = Lab.panel("60"), true_ = { "steady=0": -100, "roi=20": 60 }, ch = {};
  for (const [n, c] of Object.entries(p.mixes)) ch[n] = Object.entries(c).reduce((s, [k, v]) => s + (true_[k + "=" + v] || 0), 0);
  const e = Lab.effects(p, ch); assert.ok(Math.abs(e["steady=0"] + 100) < 8 && Math.abs(e["roi=20"] - 60) < 8 && Math.abs(e["liq=0"]) < 8);
});
