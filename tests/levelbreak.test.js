// Price break (Dec 7, logged only): both sides moving to a new level inside the 4h window
const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");
const BT = require("../tools/backtest.js");

const NOW = 1_800_000_000 - (1_800_000_000 % 3600);
// k = 0 is the newest five-minute block; px(k) gives [avgLow, avgHigh]; hv(k) the buyers' volume
function snap(px, hv) {
  const map = { 1: { n: "Sand", l: 100000, m: 0, d: 0, ha: 0 } };
  const [lo0, hi0] = px(0), latest = { 1: { high: hi0, highTime: NOW - 60, low: lo0, lowTime: NOW - 60 } };
  const five = new Map(), hour = new Map();
  for (let k = 0; k < 48; k++) { const [lo, hi] = px(k); five.set(NOW - 300 - k * 300, { 1: { avgLowPrice: lo, lowPriceVolume: 500, avgHighPrice: hi, highPriceVolume: hv ? hv(k) : 500 } }); }
  for (let k = 0; k < 24; k++) hour.set(NOW - 3600 - k * 3600, { 1: { avgLowPrice: 270, lowPriceVolume: 6000, avgHighPrice: 282, highPriceVolume: 6000 } });
  return { world: "hc", map, latest, five, hour, main24: {}, series: {}, sets: null, exempt: new Set(), locks: [] };
}
const SET = { cash: 1e6, slots: 4, share: 30, maxFill: 4, minQty: 1, minVol: 5, minGp: 0, f2p: false, now: NOW };
const run = (px, hv) => { const E = Core.engine(snap(px, hv), SET); E.analyse(); return E.all[1]; };

test("a fall to a new level 2h ago is found, with the prices since the break", () => {
  // 270/282 until 2h ago, then 248/250; buyers thin in the last hour
  const r = run((k) => k < 24 ? [248, 250] : [270, 282], (k) => k < 12 ? (k === 3 ? 20 : 0) : 500);
  assert.equal(r.lvlDir, -1);
  assert.ok(Math.abs(r.lvlAge - 120) <= 5, "break about 2h ago, got " + r.lvlAge);
  assert.ok(r.lvlGap < -0.08);
  assert.equal(r.lvlBuy, Math.min(r.buy, 249));
  assert.equal(r.lvlSell, Math.min(r.sell, 249));
  assert.ok(r.lvlSell <= 250);
});

test("a flat market, or a fall where the two sides still overlap, is not a break", () => {
  assert.equal(run(() => [270, 282]).lvlDir, 0);
  // a 2% dip that stays inside the old spread
  assert.equal(run((k) => k < 24 ? [266, 276] : [270, 282]).lvlDir, 0);
});

test("a break needs 30 minutes since it: a fall in the last 10 minutes is not one yet", () => {
  assert.equal(run((k) => k < 2 ? [248, 250] : [270, 282]).lvlDir, 0);
});

test("a rise to a new level is logged, and never raises the prices", () => {
  const r = run((k) => k < 24 ? [300, 310] : [270, 282]);
  assert.equal(r.lvlDir, 1);
  assert.ok(r.lvlBuy <= r.buy && r.lvlSell <= r.sell);
});

test("backtest: lvlPrices only when the anchored prices differ", () => {
  const rec = { kind: "item", buy: 260, list: 274, lvl: { dir: -1, buy: 249, list: 249 } };
  assert.deepEqual(BT.lvlPrices(rec), { buy: 249, list: 249 });
  assert.equal(BT.lvlPrices(Object.assign({}, rec, { lvl: { dir: 1, buy: 260, list: 274 } })), null);
  assert.equal(BT.lvlPrices(Object.assign({}, rec, { lvl: null })), null);
});
