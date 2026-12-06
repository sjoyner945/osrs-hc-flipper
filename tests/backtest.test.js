// Tests for the backtest evaluator (review spec, change 1.2).
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluate } = require("../tools/backtest.js");

const T0 = 1_800_000_000 - (1_800_000_000 % 300);
const net = (p) => p;   // Hardcore: no tax
// five-minute cache in the compact form the Action stores: { ts: { id: [avgLow, lowVol, avgHigh, highVol] } }
function blocks(n, fn) { const o = {}; for (let k = 0; k < n; k++) o[T0 + k * 300] = { 1: fn(k) }; return o; }
const rec = (over) => Object.assign({ ts: T0, kind: "item", ids: ["1"], Q: 30, buy: 100, list: 120, p4h: 600, bondFee: 0,
  legs: [{ id: "1", side: "buy", qty: 30, price: 100 }, { id: "1", side: "sell", qty: 30, price: 120 }] }, over || {});

test("steady market: buy fills in the first block, then everything sells", () => {
  const five = blocks(48, () => [100, 100, 120, 100]);
  const r = evaluate(rec(), 4, five, 0.3, net);
  assert.equal(r.seq.boughtFrac, 1);
  assert.equal(r.seq.soldFrac, 1);
  assert.equal(r.seq.realised, 30 * 20);
  assert.equal(r.seq.adverse, false);
});

test("buy never touched: nothing bought, nothing realised", () => {
  const five = blocks(48, () => [105, 100, 120, 100]);
  const r = evaluate(rec(), 4, five, 0.3, net);
  assert.equal(r.seq.boughtFrac, 0);
  assert.equal(r.seq.realised, 0);
});

test("price falls after buying: unsold stock is valued at the exit price and flagged adverse", () => {
  // first block fills the buy at 100; then sells dry up and instant-sells drop to 90
  const five = blocks(48, (k) => k === 0 ? [100, 100, 110, 100] : [90, 100, 110, 100]);
  const r = evaluate(rec(), 4, five, 0.3, net);
  assert.equal(r.seq.boughtFrac, 1);
  assert.equal(r.seq.soldFrac, 0);
  assert.equal(r.seq.realised, 30 * (90 - 100));
  assert.equal(r.seq.adverse, true);
});

test("sequential vs parallel: sales before the buy completes only count in parallel", () => {
  // buy fills slowly (6 units a block -> done in block 4); buyers pay the list only in blocks 0-3
  const five = blocks(48, (k) => [100, 20, k < 4 ? 120 : 110, 100]);
  const r = evaluate(rec(), 4, five, 0.3, net);
  assert.equal(r.seq.boughtFrac, 1);
  assert.equal(r.seq.soldFrac, 0);
  assert.ok(r.par.soldFrac > 0);
});

test("no look-ahead: blocks before the record are ignored", () => {
  const five = blocks(48, () => [100, 100, 120, 100]);
  five[T0 - 300] = { 1: [50, 1000, 200, 1000] };
  const r = evaluate(rec(), 4, five, 0.3, net);
  assert.equal(r.seq.realised, 600);
});
