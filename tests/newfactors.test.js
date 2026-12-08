// New-factors spec (Dec 6): measures 1–5 and the market index. All logged with weight 0 for now.
const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");

const NOW = 1_800_000_000 - (1_800_000_000 % 3600);
// k = 0 is the newest block. lowVol / highVol may be functions of k
function snap(opts) {
  const id = 1, map = { 1: { n: "Thing", l: 100000, m: 0, d: 0, ha: 0 } }, latest = { 1: { high: 1100, highTime: NOW - 60, low: 1000, lowTime: NOW - 60 } };
  const five = new Map(), hour = new Map(), f = (v, k) => typeof v === "function" ? v(k) : v;
  for (let k = 0; k < 48; k++) five.set(NOW - 300 - k * 300, { 1: { avgLowPrice: 1000, lowPriceVolume: f(opts.lv5 ?? 100, k), avgHighPrice: 1100, highPriceVolume: f(opts.hv5 ?? 100, k) } });
  for (let k = 0; k < 24; k++) hour.set(NOW - 3600 - k * 3600, { 1: { avgLowPrice: f(opts.lo1 ?? 1000, k), lowPriceVolume: f(opts.lv1 ?? 1200, k), avgHighPrice: f(opts.hi1 ?? 1100, k), highPriceVolume: f(opts.hv1 ?? 1200, k) } });
  return { world: "hc", map, latest, five, hour, main24: {}, series: {}, sets: null, exempt: new Set(), locks: [], hist7: opts.hist7 };
}
const SET = { cash: 1e6, slots: 4, share: 30, maxFill: 4, minQty: 1, minVol: 5, minGp: 0, f2p: false, now: NOW };
const run = (opts) => { const E = Core.engine(snap(opts), SET); E.analyse(); return E.all[1]; };

test("measure 2: all volume in one block gives N_eff 1 and V_eff = V ÷ 12; even volume gives 48 and V", () => {
  const one = run({ lv5: (k) => k === 5 ? 4800 : 0, hv5: (k) => k === 5 ? 4800 : 0 });
  assert.ok(Math.abs(one.neffL - 1) < 1e-9); assert.ok(Math.abs(one.veffL - one.VL / 12) < 1e-9);
  assert.ok(one.chips.some((c) => c[1] === "one-off dump"));
  const even = run({});
  assert.ok(Math.abs(even.neffL - 48) < 1e-9); assert.equal(even.veffL, even.VL); assert.ok(Math.abs(even.steady - 1) < 1e-9);
});

test("measure 4: 30 buys / 70 sells last hour against an even 24h mix gives ΔI = −0.4", () => {
  // last hour = the 12 newest blocks: 30 instant-buys and 70 instant-sells in total
  const r = run({ hv5: (k) => k < 12 ? (k < 6 ? 5 : 0) : 100, lv5: (k) => k < 12 ? (k < 7 ? 10 : 0) : 100 });
  assert.ok(Math.abs(r.flowNow - (30 - 70) / 100) < 1e-9);
  assert.ok(Math.abs(r.flow - (-0.4)) < 1e-9);
});

// 7 days of hourly data for one item: lows/highs arrays, oldest first
function h7(n, lo, hi) { const ts = [], L = [], H = [], V = []; for (let i = 0; i < n; i++) { ts.push(NOW - (n - i) * 3600); L.push(lo(i)); H.push(hi(i)); V.push(100); } return { ts, items: { 1: [L, H, V, V] } }; }

test("measure 3: 48 two-sided hours, 12 of which cleared the margin, gives P = 0.25", () => {
  const base = run({});   // margin at the item's offer prices
  const hist7 = h7(48, () => 1000, (i) => i < 12 ? 1000 + base.margin + 50 : 1000 + Math.floor(base.margin / 2));
  const r = run({ hist7 });
  assert.equal(r.persist, 0.25);
  assert.ok(!r.chips.some((c) => c[1] === "margin rarely seen"));   // tagged only below 0.25
});

test("measure 3: fewer than 24 two-sided hours leaves persistence missing", () => {
  const r = run({ hist7: h7(48, (i) => i < 20 ? 1000 : 0, () => 1100) });
  assert.equal(r.persist, null);
});

test("measure 5: a flat week with one 30% drop gives a worst return of ln(0.7) and the crash tag", () => {
  const r = run({ hist7: h7(168, (i) => i >= 100 ? 700 : 1000, (i) => i >= 100 ? 770 : 1100) });
  assert.ok(Math.abs(r.worst - Math.log(0.7)) < 1e-9);
  assert.ok(r.chips.some((c) => c[1] === "crashed this week"));
  assert.ok(r.crash >= 0);
});

test("measure 5: fewer than 20 returns leaves crash risk missing", () => {
  const r = run({ hist7: h7(18, () => 1000, () => 1100) });
  assert.equal(r.crash, null);
});

test("F2: market index matches a hand calculation for three items", () => {
  const ts = [0, 3600, 7200];
  const items = { a: [[100, 110, 121], [100, 110, 121], [10, 10, 10], [10, 10, 10]],   // +10% then +10%
    b: [[200, 200, 180], [200, 200, 180], [5, 5, 5], [5, 5, 5]],                         // flat then −10%
    c: [[50, 0, 50], [50, 0, 50], [1, 0, 1], [1, 0, 1]] };                               // missing middle hour
  const ix = Core.marketIndex({ ts, items }, 300);
  // gp weights over the last 24h (all 3 hours): a = Σ(lo×lv + hi×hv), etc.
  const g = (x) => x[0].reduce((s, lo, i) => s + lo * x[2][i] + x[1][i] * x[3][i], 0), ga = g(items.a), gb = g(items.b);
  const r1 = (ga * Math.log(1.1) + gb * 0) / (ga + gb), r2 = (ga * Math.log(1.1) + gb * Math.log(0.9)) / (ga + gb);
  assert.ok(Math.abs(ix.v[1] - 100 * Math.exp(r1)) < 1e-9);
  assert.ok(Math.abs(ix.v[2] - 100 * Math.exp(r1 + r2)) < 1e-9);
});

test("measure 1: ratios are clamped; of the new factors crash risk (15) and steadiness (5, Dec 8) carry weight", () => {
  const r = run({ lv1: (k) => k > 20 ? 100000 : 10, hv1: (k) => k > 20 ? 100000 : 10 });
  assert.ok(r.rhoL <= Core.NF.TOD_MAX && r.rhoL >= Core.NF.TOD_MIN);
  for (const k of ["persist", "flow"]) assert.equal(Core.FACTORS.find((f) => f[0] === k)[2], 0);
  assert.equal(Core.FACTORS.find((f) => f[0] === "crash")[2], 15);
  assert.equal(Core.FACTORS.find((f) => f[0] === "steady")[2], 5);
});
