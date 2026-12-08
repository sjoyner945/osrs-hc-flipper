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

test("check-in model: stock is listed at the 2h check-in, so earlier buyers don't count", () => {
  // buy fills in block 0; buyers pay the list only between 1h and 1.5h (blocks 12-17), and again after 2h (24+)
  const early = blocks(48, (k) => [100, 100, k >= 12 && k < 18 ? 120 : 110, 100]);
  assert.equal(evaluate(rec(), 4, early, 0.3, net, 2).seq.soldFrac, 0);
  const late = blocks(48, (k) => [100, 100, k >= 24 ? 120 : 110, 100]);
  const r = evaluate(rec(), 4, late, 0.3, net, 2);
  assert.equal(r.seq.soldFrac, 1);
  assert.equal(r.seq.realised, 600);
});

test("check-in model: a partly filled buy is listed at the check-in", () => {
  // only 3 units a block fill (share 0.3 x 10), so by the 2h check-in 24 blocks x 3 = 72 >= 30: fully bought;
  // with qty 300, about a quarter is bought by 2h and that part gets listed
  const five = blocks(48, () => [100, 10, 120, 1000]);
  const r = evaluate(rec({ Q: 300, legs: [{ id: "1", side: "buy", qty: 300, price: 100 }, { id: "1", side: "sell", qty: 300, price: 120 }] }), 4, five, 0.3, net, 2);
  assert.ok(r.seq.sold > 0, "the stock bought before the check-in should sell");
  assert.ok(r.seq.sold <= 72 + 1e-9, "only stock listed at the 2h check-in can sell");
});

test("split: sales made + stock held sold now = realised; held at list values the rest at the list price after tax", () => {
  // buy fills at once; buyers reach the list only in the last hour, for a share that sells part of it; main-game tax
  const tax = (p) => p - Math.floor(p * 0.02);
  const five = blocks(48, (k) => k < 36 ? [95, 100, 110, 100] : [95, 100, 120, 1]);
  const r = evaluate(rec(), 4, five, 0.3, tax).seq;
  assert.equal(r.boughtFrac, 1);
  assert.ok(r.soldFrac > 0 && r.soldFrac < 1);
  assert.ok(Math.abs(r.salesPL + r.heldNow - r.realised) <= 1);
  const unsold = 30 - r.sold;
  assert.ok(Math.abs(r.heldAtList - unsold * (tax(120) - 100)) <= 1);
});

test("an unsold listing is cut to the buyers' price at the next check-in, then sells there", () => {
  // buyers pay 112, never the 120 list: listed at the 2h check-in, cut to 112 at 4h, sells after that
  const five = blocks(96, () => [100, 100, 112, 100]);
  const r = evaluate(rec(), 8, five, 0.3, net).seq;
  assert.equal(r.boughtFrac, 1);
  assert.ok(r.cuts >= 1);
  assert.equal(r.lastList, 112);
  assert.equal(r.soldFrac, 1);
  assert.equal(r.salesPL, 30 * 12);
});

test("each later check-in steps further into the gap: 0%, 25%, 50%… of the way to the sellers' price", () => {
  // buyers 140 (with almost no volume at that price), sellers 100: list 150 never fills, so the price is cut repeatedly
  const five = blocks(144, () => [100, 100, 140, 0.0001]);
  const r = evaluate(rec({ list: 150, legs: [{ id: "1", side: "buy", qty: 30, price: 100 }, { id: "1", side: "sell", qty: 30, price: 150 }] }), 12, five, 0.3, net).seq;
  // listed at 2h; cuts at 4h (140), 6h (130), 8h (120), 10h (110)
  assert.equal(r.cuts, 4);
  assert.equal(r.lastList, 110);
});

test("alternative bid: last instant-sell + 1 when it's below the past-hour sell VWAP", () => {
  const { altBid } = require("../tools/backtest.js");
  assert.equal(altBid(rec({ mkt: 5398, buy: 5400, lastLo: 5300 })), 5301);
  assert.equal(altBid(rec({ mkt: 5398, buy: 5400, lastLo: 5398 })), null);   // not below the VWAP
  assert.equal(altBid(rec({ mkt: 99, buy: 99, lastLo: 90 })), null);         // under 100 gp: no queue step
  assert.equal(altBid(rec({ mkt: 5398, buy: 5400 })), null);                 // older records lack lastLo
});

test("alternative listing: latest instant-buy - 1 when it is above the past-hour buy VWAP", () => {
  const { altList } = require("../tools/backtest.js");
  assert.equal(altList(rec({ mktHi: 177, list: 176, lastHi: 195 })), 194);
  assert.equal(altList(rec({ mktHi: 177, list: 176, lastHi: 177 })), null);   // not above the VWAP
  assert.equal(altList(rec({ mktHi: 99, list: 98, lastHi: 120 })), null);     // under 100 gp
  assert.equal(altList(rec({ mktHi: 177, list: 176 })), null);                // older records lack lastHi
});

test("alternative listing is scored alongside the real one", () => {
  // buyers pay 130 throughout: a 125 listing sells at 125 instead of 120
  const five = blocks(48, () => [95, 100, 130, 100]);
  const r = evaluate(rec({ mkt: 100, buy: 100, list: 120, mktHi: 120, lastHi: 126 }), 4, five, 0.3, net, 2);
  assert.equal(r.altList.list, 125);
  assert.ok(r.altList.seq.realised > r.seq.realised);
  assert.equal(evaluate(rec(), 4, five, 0.3, net, 2).altList, undefined);
});

test("alternative bid is scored alongside the real one", () => {
  const five = blocks(48, (k) => [k < 12 ? 100 : 95, 100, 120, 100]);
  const r = evaluate(rec({ mkt: 100, buy: 100, lastLo: 94 }), 4, five, 0.3, net, 2);
  assert.equal(r.alt.buy, 95);
  assert.ok(r.alt.seq.realised > r.seq.realised);   // fills an hour later, 5 gp cheaper
  assert.equal(evaluate(rec(), 4, five, 0.3, net, 2).alt, undefined);
});

test("archive: five-minute blocks are kept by UTC day; main-game days older than 7 days are dropped", () => {
  const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
  const { archiveFive } = require("../tools/backtest.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arch-")), read = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))));
  const d1 = Date.UTC(2026, 11, 7, 23, 55) / 1000, d2 = d1 + 300;   // 23:55 on Dec 7, then 00:00 on Dec 8
  archiveFive("hc", { [d1]: { 1: [10, 1, 12, 1] } }, dir, d2);
  archiveFive("hc", { [d1]: { 1: [99, 1, 99, 1] }, [d2]: { 1: [11, 2, 13, 2] } }, dir, d2);   // the cache again, plus a new block
  assert.deepEqual(read("five-hc-2026-12-07.json.gz"), { [d1]: { 1: [10, 1, 12, 1] } });   // existing blocks are never overwritten
  assert.deepEqual(Object.keys(read("five-hc-2026-12-08.json.gz")), [String(d2)]);
  archiveFive("main", { [d1]: { 1: [10, 1, 12, 1] } }, dir, d2);
  archiveFive("main", {}, dir, d2 + 8 * 86400);
  assert.ok(!fs.existsSync(path.join(dir, "five-main-2026-12-07.json.gz")));
  assert.ok(fs.existsSync(path.join(dir, "five-hc-2026-12-07.json.gz")));   // Hardcore kept for good
});
