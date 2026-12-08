// Edd's trades: Flipping Utilities offers -> flips -> summary (synthetic data; no real trades in the repo)
const test = require("node:test"), assert = require("node:assert");
const T = require("../tools/trades.js");
const off = (o) => Object.assign({ uuid: "u" + Math.random(), b: true, id: 100, cQIT: 0, tQIT: 10, p: 50, t: 0, tradeStartedAt: 0, st: "BUYING" }, o);
const file = { trades: [{ id: 100, name: "Thing", h: { sO: [
  off({ uuid: "a", b: true, cQIT: 4, p: 50, t: 1000e3, tradeStartedAt: 900e3, st: "BUYING" }),
  off({ uuid: "a", b: true, cQIT: 10, p: 50, t: 2000e3, tradeStartedAt: 900e3, st: "BOUGHT" }),
  off({ uuid: "b", b: false, cQIT: 6, p: 60, t: 5000e3, tradeStartedAt: 3000e3, st: "SELLING" }) ] } }],
  lastOffers: { 3: off({ uuid: "c", b: true, id: 200, cQIT: 0, tQIT: 5, p: 9, t: 6000e3, tradeStartedAt: 6000e3, st: "BUYING" }) } };

test("offers: the latest update per offer, unfilled ones dropped", () => {
  const o = T.offersOf(file);
  assert.deepEqual(o.map((x) => [x.uuid, x.qty, x.state]), [["a", 10, "BOUGHT"], ["b", 6, "SELLING"]]);
});
test("flips: sales matched first-in-first-out against earlier buys", () => {
  const f = T.flipsOf(T.offersOf(file), (p) => p);
  assert.equal(f.length, 1); assert.equal(f[0].qty, 6); assert.equal(f[0].profit, 60);
});
test("summary: aggregates and the screener's record before the buy", () => {
  const recs = [{ ts: 800, kind: "item", ids: ["100"], sample: "top", picked: true, margin: 8, buy: 49, score: 70 }];
  const s = T.summarise(T.offersOf(file), T.flipsOf(T.offersOf(file), (p) => p), recs);
  assert.equal(s.flips, 1); assert.equal(s.profit, 60); assert.equal(s.buysOnRanked, 1); assert.equal(s.buysInPool, 1);
  assert.equal(s.buysMatched, 1); assert.equal(s.buysUnmatched, 0);
  assert.equal(s.predictedMargin, 8); assert.equal(s.realisedMargin, 10);
  assert.ok(!JSON.stringify(s).includes("Thing"));   // no item names in the public summary
});

test("summary: buys with no screener run in the 30 minutes before are left out, not counted as off-screener", () => {
  // the buy starts at 900 s; runs at 800 (item ranked 31st: outside the pool) and none near a second buy at 6,000 s
  const recs = [{ ts: 800, kind: "item", ids: ["100"], sample: "top", score: 10 }];
  for (let i = 0; i < 30; i++) recs.push({ ts: 800, kind: "item", ids: ["x" + i], sample: "top", score: 50 + i });
  const offers = T.offersOf(file).concat([{ uuid: "d", buy: true, id: 300, qty: 5, price: 9, start: 6000, at: 6000, state: "BOUGHT", closed: true }]);
  const s = T.summarise(offers, [], recs);
  assert.equal(s.buysMatched, 1); assert.equal(s.buysUnmatched, 1);
  assert.equal(s.buysOnRanked, 1); assert.equal(s.buysInPool, 0);
  // an excluded record counts as matched but not ranked
  const s2 = T.summarise(T.offersOf(file), [], [{ ts: 800, kind: "item", ids: ["100"], sample: "excluded", score: null }]);
  assert.equal(s2.buysMatched, 1); assert.equal(s2.buysOnRanked, 0);
});
