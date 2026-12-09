// "Play like Edd" simulation (tools/sim.js) on hand-made data
const test = require("node:test"), assert = require("node:assert");
const { simulate } = require("../tools/sim.js");
const T0 = Date.UTC(2026, 11, 8, 10, 0) / 1000;   // 10:00 London: daytime
const rec = (ts, o) => Object.assign({ ts, kind: "item", ids: ["5"], sample: "top", score: 90, buy: 100, list: 120, mkt: 100, mktHi: 120, Q: 1000, p4h: 20000 }, o);
const run = (ts, recs) => ({ ts, recs: new Map(recs.map((r) => [String(r.ids[0]), r])) });

test("a pick is bought, listed at the next check and sold: one winning flip", () => {
  const runs = [run(T0, [rec(T0)]), run(T0 + 1800, [rec(T0 + 1800)]), run(T0 + 3600, [rec(T0 + 3600)])];
  const blocks = [];
  for (let t = T0; t < T0 + 7200; t += 300) blocks.push({ t, d: { 5: [99, 1000, 121, 1000] } });   // sellers at 99, buyers at 121, 1,000 a side each 5 min
  const r = simulate(runs, blocks, { cash: 1e6, geSlots: 8 });
  assert.equal(r.flips >= 1, true);
  assert.equal(r.winRate, 1);
  // 1,000 bought at 100, sold at 120 (30% of 1,000 a block): +20k
  assert.ok(Math.abs(r.realised - 20000) < 1, "realised " + r.realised);
  assert.ok(Math.abs(r.endWorst - 20000) < 1);
});

test("no checks overnight: nothing is placed at 02:00", () => {
  const t = Date.UTC(2026, 11, 8, 2, 0) / 1000;
  const r = simulate([run(t, [rec(t)])], [{ t, d: { 5: [99, 1000, 121, 1000] } }], { cash: 1e6 });
  assert.equal(r.counts.buys, 0); assert.equal(r.counts.checks, 0);
});

test("a stalled bid is raised to the screener's bid and then fills", () => {
  const runs = [run(T0, [rec(T0, { buy: 100 })]), run(T0 + 1800, [rec(T0 + 1800, { buy: 102 })]), run(T0 + 3600, [rec(T0 + 3600, { buy: 102 })])];
  const blocks = []; for (let t = T0; t < T0 + 5400; t += 300) blocks.push({ t, d: { 5: [102, 1000, 121, 0] } });   // sellers only at 102
  const r = simulate(runs, blocks, { cash: 1e6 });
  assert.equal(r.counts.raise, 1);
  assert.ok(r.heldAtEnd > 0);   // bought at 102 after the raise, still held (no buyers)
});

test("fixed check timetable: 4-hourly checks from 08:00 London, daytime only, each seeing the latest run", () => {
  const { checkTimes, DEFAULTS } = require("../tools/sim.js");
  const day = Date.UTC(2026, 11, 8) / 1000;
  const t = checkTimes(day, day + 86400, Object.assign({}, DEFAULTS, { checkMin: 240 }));
  assert.deepEqual(t.map((x) => (x - day) / 3600), [8, 12, 16, 20]);
  const t2 = checkTimes(day, day + 86400, Object.assign({}, DEFAULTS, { checkMin: 480, offsetMin: 10 }));
  assert.deepEqual(t2.map((x) => (x - day) / 60), [490, 970]);
  // a pick placed at the 10:00 check from the 09:50 run fills and sells before the 10:30 check
  const runs = [run(T0 - 600, [rec(T0 - 600)])];
  const blocks = []; for (let t = T0; t < T0 + 7200; t += 300) blocks.push({ t, d: { 5: [99, 1000, 121, 1000] } });
  const r = simulate(runs, blocks, { cash: 1e6, grid: true, checkMin: 30 });
  assert.equal(r.counts.checks, 2);   // 10:00 and 10:30; later checks would see a run over 45 minutes old, so are skipped
  assert.equal(r.counts.buys, 1); assert.ok(Math.abs(r.realised - 20000) < 1, "realised " + r.realised);
});
