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
  const recs = [{ ts: 800, kind: "item", ids: ["100"], sample: "top", picked: true, margin: 8, buy: 49 }];
  const s = T.summarise(T.offersOf(file), T.flipsOf(T.offersOf(file), (p) => p), recs);
  assert.equal(s.flips, 1); assert.equal(s.profit, 60); assert.equal(s.buysOnPicks, 1);
  assert.equal(s.predictedMargin, 8); assert.equal(s.realisedMargin, 10);
  assert.ok(!JSON.stringify(s).includes("Thing"));   // no item names in the public summary
});
