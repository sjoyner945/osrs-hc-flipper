// Test 2 (spec v2): the backtest's fill rule replayed at Edd's real buys (tools/fillcheck.js), on hand-made data
const test = require("node:test"), assert = require("node:assert");
const { buyPaths, timeToFill, fillCheck, fileShape, vsShown } = require("../tools/fillcheck.js");

const T0 = Date.UTC(2026, 11, 8, 10, 0) / 1000;
// a Flipping Utilities file: one buy of 300 at 100, filled 100 at +10 min, 300 at +60 min
const upd = (o) => Object.assign({ uuid: "u1", b: true, id: 5, tQIT: 300, p: 100, tradeStartedAt: T0 * 1000 }, o);
const file = { trades: [{ name: "Thing", h: { sO: [
  upd({ cQIT: 0, p: 0, st: "BUYING", t: T0 * 1000 }),
  upd({ cQIT: 100, st: "BUYING", t: (T0 + 600) * 1000 }),
  upd({ cQIT: 300, st: "BOUGHT", t: (T0 + 3600) * 1000 }),
  { uuid: "u2", b: false, id: 5, tQIT: 300, cQIT: 300, p: 120, st: "SOLD", t: (T0 + 7200) * 1000 },   // a sale: ignored
  { uuid: "u3", b: true, id: 6, tQIT: 50, cQIT: 0, p: 0, st: "CANCELLED_BUY", t: (T0 + 900) * 1000, tradeStartedAt: T0 * 1000 } ] } }] };
// blocks: sellers at 99, 200 units each five minutes for 4 hours
const blocks = []; for (let t = T0; t < T0 + 4 * 3600; t += 300) blocks.push({ t, d: { 5: [99, 200, 121, 0], 6: [10, 5, 12, 0] } });

test("buy paths: one per buy offer, with its price, size and when it completed", () => {
  const p = buyPaths(file);
  assert.equal(p.length, 2);
  const a = p.find((x) => x.id === "5");
  assert.equal(a.asked, 300); assert.equal(a.qty, 300); assert.equal(a.price, 100);
  assert.equal(a.start, T0); assert.equal(a.doneAt, T0 + 3600); assert.equal(a.closed, true);
  const b = p.find((x) => x.id === "6");
  assert.equal(b.price, 0); assert.equal(b.doneAt, null);   // no fills: no price known
});

test("replaying the rule: 30% of 200 a block fills 300 in 5 blocks (25 minutes)", () => {
  const a = buyPaths(file).find((x) => x.id === "5");
  assert.equal(timeToFill(a, blocks, 0.3), 25 / 60);
  assert.equal(timeToFill(a, blocks, 0.05), 150 / 60);   // 10 a block: 30 blocks
  assert.equal(timeToFill(Object.assign({}, a, { price: 98 }), blocks, 0.3), null);   // sellers never at or below 98
});

test("fill check: the rule is faster than Edd here, and the implied share is lower", () => {
  const r = fillCheck(buyPaths(file), blocks, 0.3);
  assert.equal(r.waiting.completed, 1); assert.equal(r.instant.offers, 0); assert.equal(r.noFillsUnpriced, 1);
  assert.ok(Math.abs(r.hoursToFill.medianRatio - 25 / 60) < 1e-9);   // 25 min predicted vs 60 real
  assert.equal(r.pass, false);
  assert.equal(r.implied, 0.15);  // 30 a block: 10 blocks = 50 min; 0.1 gives 75 min; 50 is nearer 60 on a log scale
  assert.equal(r.unitsOverLife.real, 300); assert.equal(r.unitsOverLife.predicted, 300);
  assert.equal(JSON.stringify(r).includes("Thing"), false);   // totals only: no names
});

test("fill check: a buy whose first fill comes within five minutes counts as instant, not against the rule", () => {
  const f2 = { trades: [{ name: "Thing", h: { sO: [
    upd({ uuid: "i1", cQIT: 300, st: "BOUGHT", t: (T0 + 2) * 1000 }) ] } }] };
  const r = fillCheck(buyPaths(f2), blocks, 0.3);
  assert.equal(r.instant.offers, 1); assert.equal(r.instant.units, 300); assert.equal(r.waiting.offers, 0);
  assert.equal(r.hoursToFill.n, 0); assert.equal(r.pass, null);
});

test("data check: field names and how offers are recorded, totals only", () => {
  const d = fileShape([file]);
  assert.equal(d.buyOffers, 2); assert.equal(d.buyUpdates, 4);
  assert.ok(d.fields.includes("tradeStartedAt") && d.fields.includes("cQIT"));
  assert.equal(d.updatesWithStartTime, 1);
  assert.equal(d.offersWithOneUpdate, 0.5); assert.equal(d.offersFirstSeenAlreadyFilling, 0);
  assert.equal(JSON.stringify(d).includes("Thing"), false);
});

test("paid vs the pick shown: the latest view before the buy that listed the item", () => {
  const offers = [{ buy: true, id: "5", price: 100.5, start: T0 + 60 }, { buy: true, id: "7", price: 50, start: T0 + 60 }];
  const views = [{ at: T0, world: "hc", picks: [["5", "item", 100, 120, 300]] }];
  const r = vsShown(offers, views, require("../tools/trades.js").lastShownPick);
  assert.equal(r.buysOnAShownPick, 1); assert.ok(Math.abs(r.medianPaidVsShownBuy - 0.005) < 1e-9); assert.equal(r.within1pct, 1);
});

test("slot history: each buy's real price, start and fills, unfilled offers included", () => {
  const { slotPaths } = require("../tools/fillcheck.js");
  const S = (at, slots) => ({ at, slots });
  const parse = (snap) => snap.slots;
  const off = (sold, state, o) => Object.assign({ id: "5", price: 100, total: 300, sold, state }, o);
  const snaps = [
    S(T0 - 600, { 0: off(50, "BUYING", { id: "9" }) }),                       // already open at the first snapshot: start unknown
    S(T0, { 1: off(0, "BUYING") }),                                            // placed at T0
    S(T0 + 900, { 1: off(100, "BUYING"), 2: off(0, "BUYING", { id: "6", total: 10 }) }),
    S(T0 + 3600, { 1: off(300, "BOUGHT"), 2: off(0, "BUYING", { id: "6", total: 10 }) }),
    S(T0 + 4000, { 2: off(0, "CANCELLED_BUY", { id: "6", total: 10 }), 3: off(5, "SELLING") }),   // a sell: ignored
    S(T0 + 4100, {}) ];
  const p = slotPaths(snaps, parse);
  assert.equal(p.length, 2);
  const a = p.find((x) => x.id === "5");
  assert.equal(a.start, T0); assert.equal(a.doneAt, T0 + 3600); assert.equal(a.qty, 300); assert.equal(a.price, 100); assert.equal(a.closed, true);
  const b = p.find((x) => x.id === "6");
  assert.equal(b.start, T0 + 900); assert.equal(b.qty, 0); assert.equal(b.doneAt, null); assert.equal(b.state, "CANCELLED_BUY");
  const r = fillCheck(p, blocks, 0.3);
  assert.equal(r.waiting.completed, 1); assert.equal(r.noFillsUnpriced, 0);
  assert.ok(Math.abs(r.hoursToFill.medianRatio - 25 / 60) < 1e-9);
});
