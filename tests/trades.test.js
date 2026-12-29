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
test("flips: sales matched against earlier buys, the newest first", () => {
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

test("views: a buy is on a shown pick if any view in the 2 hours before it listed the item", () => {
  const buys = [{ id: 100, start: 1000 }, { id: 200, start: 1100 }, { id: 300, start: 1200 }, { id: 500, start: 4000 }, { id: 400, start: 20000 }];
  const views = [
    { at: 900, world: "hc", picks: [["100", "item", 50, 60, 10], ["500", "item", 5, 6, 1]], top: ["100", "200"] },
    { at: 950, world: "main", picks: [["300", "item", 5, 6, 1]], top: [] },   // other game mode: ignored
    { at: 3990, world: "hc", picks: [["700", "item", 5, 6, 1]], top: [] }     // re-ranked after the first buys: 500 gone
  ];
  const m = require("../tools/trades.js").viewsMatch(buys, views);
  assert.equal(m.buysWithView, 4);                      // the 20000 s buy has no view in the 2 hours before it
  assert.equal(m.buysOnShownPicks, 2 / 4);              // 100, and 500 from the earlier view
  assert.equal(m.buysOnLatestViewPicks, 1 / 4);         // the old rule: only 100
  assert.equal(m.buysInShownTop30, 3 / 4);              // 100, 500 and 200 (top 30)
  assert.deepEqual(m.lastShown, { within5m: 1, within30m: 0, within2h: 1, notShown: 2 });
  assert.deepEqual(m.notShownWhy, { top30Only24h: 1, neverShown24h: 1 });   // 200 was in the top 30; 300 never shown
  assert.equal(require("../tools/trades.js").viewsMatch(buys, []).buysOnShownPicks, null);
});

test("open offers: current slots, unfilled ones included, closed ones dropped", () => {
  const T = require("../tools/trades.js");
  const f = { trades: [{ id: 5, name: "Thing", h: { sO: [{ uuid: "x", b: true, id: 5, cQIT: 0, tQIT: 100, p: 10, t: 1000, st: "BUYING" }] } }],
    lastOffers: { 0: { uuid: "x", b: true, id: 5, cQIT: 0, tQIT: 100, p: 10, t: 1000, st: "BUYING" }, 1: { uuid: "y", b: false, id: 6, cQIT: 3, tQIT: 3, p: 9, t: 900, st: "SOLD" },
      2: { uuid: "z", b: false, id: 7, cQIT: 1, tQIT: 4, p: 20, t: 950, st: "SELLING" } } };
  const o = T.openOffersOf(f);
  assert.deepEqual(o.map((x) => [x.id, x.buy, x.qty, x.asked, x.slot, x.name]), [["5", true, 0, 100, 0, "Thing"], ["7", false, 1, 4, 2, null]]);
});

test("advice: raise a stalled bid, switch when the margin is gone, keep a filling one, cut an old listing", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000;
  const r = { ok: true, buy: 105, sell: 130, curHi: 132, curLo: 104, p4h: 20000 }, alt = { id: "9", name: "Other", p4h: 90000 };
  const buy = (o) => Object.assign({ id: "5", buy: true, qty: 0, asked: 100, price: 100, start: now - 3000, at: now - 3000 }, o);
  assert.equal(adviseOffer(buy(), r, now, alt).act, "raise");
  assert.equal(adviseOffer(buy(), r, now, alt).price, 105);
  assert.equal(adviseOffer(buy({ at: now - 300, qty: 10 }), r, now, alt).act, "keep");
  assert.equal(adviseOffer(buy({ price: 135 }), r, now, alt).act, "switch");                       // no margin at 135
  assert.equal(adviseOffer(buy({ price: 135 }), r, now, null).act, "cancel");
  assert.equal(adviseOffer(buy(), Object.assign({}, r, { ok: false, why: ["Prices swinging"] }), now, alt).act, "switch");
  assert.equal(adviseOffer(buy({ price: 105, start: now - 4000, at: now - 4000 }), r, now, alt).act, "switch");   // fair bid, 66m, much better pick
  assert.equal(adviseOffer(buy({ price: 105, start: now - 2000, at: now - 2000 }), r, now, alt).act, "keep");
  const sell = (o) => Object.assign({ id: "5", buy: false, qty: 0, asked: 50, price: 140, start: now - 2.5 * 3600, at: now - 2.5 * 3600 }, o);
  const a1 = adviseOffer(sell(), r, now, null); assert.equal(a1.act, "lower"); assert.equal(a1.price, 130);       // tracks the screener's list price
  const a2 = adviseOffer(sell({ start: now - 4.5 * 3600, at: now - 4.5 * 3600 }), r, now, null); assert.equal(a2.price, 130);   // no forced ladder, however long
  assert.equal(adviseOffer(sell({ start: now - 3600, at: now - 3600 }), r, now, null).price, 130);           // before the check-in, nothing sold, above the list: matched now
  assert.equal(adviseOffer(sell({ start: now - 3600, at: now - 3600, price: 129 }), r, now, null).act, "keep");  // within 2 gp of the list
  assert.equal(adviseOffer(sell({ price: 120 }), r, now, null).price, 130);                                   // relisted up when the market is higher
  assert.equal(adviseOffer(sell({ price: 129.5 }), r, now, null).act, "keep");                                // under 2 gp away: left
  assert.equal(adviseOffer(sell(), null, now, null).act, "keep");
});

test("advice: offers with no fills have no price in the file, so they're judged on time", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000, r = { ok: true, buy: 145, sell: 157, curHi: 158, curLo: 144, p4h: 1 };
  const o = { id: "9144", buy: true, qty: 0, asked: 1000, price: 0, start: now - 1600, at: now - 1600 };
  assert.equal(adviseOffer(o, r, now, null).act, "keep");
  const late = adviseOffer(Object.assign({}, o, { start: now - 2400, at: now - 2400 }), r, now, null);
  assert.equal(late.act, "raise"); assert.equal(late.price, 145);
  const over = adviseOffer({ id: "1275", buy: false, qty: 1, asked: 10, price: 28945, start: now - 4700, at: now - 2000 }, { ok: true, buy: 18039, sell: 18665, curHi: 18665, curLo: 18039 }, now, null);   // sold 33m ago: left alone
  assert.equal(over.act, "keep"); assert.match(over.text, /55% above what buyers pay now \(18,665\), but it's selling/);
});

test("RuneLite slots: the real offer price for each open offer, from the right account", () => {
  const T = require("../tools/trades.js");
  const file = { at: 1, lines: [
    "rsprofile.rsprofile.AAA.displayName=Hal Raiser", "rsprofile.rsprofile.BBB.displayName=Main Acct",
    'geoffer.rsprofile.AAA.3={"itemId"\\:9144,"quantitySold"\\:0,"totalQuantity"\\:1000,"price"\\:146,"spent"\\:0,"state"\\:"BUYING"}',
    'geoffer.rsprofile.BBB.3={"itemId"\\:1,"quantitySold"\\:0,"totalQuantity"\\:5,"price"\\:9,"spent"\\:0,"state"\\:"BUYING"}',
    'geoffer.rsprofile.AAA.4={"itemId"\\:566,"quantitySold"\\:160,"totalQuantity"\\:1500,"price"\\:281,"spent"\\:44640,"state"\\:"BUYING"}'] };
  const slots = T.geSlotsOf(file, ["Hal Raiser"]);
  assert.deepEqual(slots[3], { id: "9144", price: 146, total: 1000, sold: 0, spent: 0, state: "BUYING" });
  const open = [{ id: "9144", slot: 3, buy: true, qty: 0, asked: 1000, price: 0 }, { id: "566", slot: 4, buy: true, qty: 160, asked: 1500, price: 279 },
    { id: "777", slot: 5, buy: true, qty: 0, asked: 10, price: 0 }];
  const a = T.applySlots(open, slots);
  assert.equal(a[0].price, 146); assert.equal(a[1].price, 281); assert.equal(a[1].avg, 279); assert.equal(a[2].price, 0);   // slot 5 unknown
  assert.equal(T.geSlotsOf(file, ["Nobody"]), null);   // two profiles and no name match: unknown, none chosen
});

test("advice: hedged raise when only the average fill price is known; a suggested switch carries its pick", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000, r = { ok: true, buy: 281, sell: 299, p4h: 1 };
  const part = { id: "566", buy: true, qty: 160, asked: 1500, price: 279, start: now - 4000, at: now - 4000 };
  assert.match(adviseOffer(part, r, now, null).text, /if your bid is below 281/);
  assert.match(adviseOffer(Object.assign({}, part, { listed: true }), r, now, null).text, /raise the bid to 281/);
  const none = adviseOffer({ id: "1", buy: true, qty: 0, asked: 10, price: 0, start: now - 4300, at: now - 4300 }, r, now, { id: "9", name: "Gold ore", p4h: 36000 });
  assert.equal(none.alt.name, "Gold ore");   // so the next offer is offered a different pick
});

test("to list: completed buys not yet sold or listed, with a listing price", () => {
  const T = require("../tools/trades.js"), now = 100000;
  const offers = [
    { id: "9144", buy: true, qty: 1000, price: 142, start: now - 4000, at: now - 600, closed: true },     // bought, collected
    { id: "9144", buy: false, qty: 300, price: 160, start: now - 500, at: now - 100, closed: true },      // 300 sold
    { id: "566", buy: true, qty: 160, price: 279, start: now - 4000, at: now - 1000, closed: false },     // still buying: not counted
    { id: "1", buy: true, qty: 50, price: 10, start: now - 300000, at: now - 290000, closed: true } ];    // too old
  const open = [{ id: "9144", buy: false, qty: 0, asked: 200, price: 161 }];                              // 200 listed now
  const u = T.unlistedOf(offers, open, now, 48);
  assert.deepEqual(u.map((x) => [x.id, x.qty, x.cost]), [["9144", 500, 142]]);
  const a = T.adviseListing(u[0], { sell: 161 }, now);
  assert.equal(a.act, "list"); assert.equal(a.price, 161);
  assert.equal(T.adviseListing(u[0], { sell: 140 }, now).act, "lower");
});

test("advice: a falling item unsold for an hour is sold to the bids rather than followed down; heldSince from the buys", () => {
  const { adviseOffer, withHeldSince } = require("../tools/trades.js"), now = 100000, r = { ok: false, failed: [13], buy: 100, sell: 132, curHi: 132, curLo: 100 };
  const o = { id: "5", buy: false, qty: 0, asked: 50, price: 132, start: now - 5400, at: now - 5400, heldSince: now - 4.5 * 3600 };
  const a = adviseOffer(o, r, now, null); assert.equal(a.act, "lower"); assert.equal(a.price, 100);
  assert.equal(adviseOffer(Object.assign({}, o, { start: now - 1800, at: now - 1800 }), r, now, null).act, "keep");   // only 30 minutes
  assert.equal(adviseOffer(o, Object.assign({}, r, { ok: true, failed: [] }), now, null).act, "keep");               // not falling, at the list
  const open = withHeldSince([o], [{ id: "5", buy: true, closed: true, at: now - 16000 }, { id: "5", buy: true, closed: true, at: now - 20000 }]);
  assert.equal(open[0].heldSince, now - 16000);
});

test("advice: a listing above the screener's list is matched to it at every look", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000, r = { ok: true, buy: 284, sell: 288, curHi: 288, curLo: 284 };
  const soul = { id: "566", buy: false, qty: 0, asked: 1441, price: 290, start: now - 3000, at: now - 3000, heldSince: now - 3300 };
  const a = adviseOffer(soul, r, now, null); assert.equal(a.act, "lower"); assert.equal(a.price, 288);
  assert.equal(adviseOffer(Object.assign({}, soul, { start: now - 60, at: now - 60 }), r, now, null).price, 288);        // live: even a minute after listing
  assert.equal(adviseOffer(Object.assign({}, soul, { qty: 6 }), r, now, null).act, "keep");                                // sold at its price in the last hour
  assert.equal(adviseOffer(Object.assign({}, soul, { qty: 6, start: now - 5000, at: now - 4000 }), r, now, null).price, 288);   // last sale over an hour ago
});

test("to list: a sale of stock collected while the buy was still filling counts", () => {
  const T = require("../tools/trades.js"), now = 100000;
  const offers = [
    { id: "7", buy: true, qty: 1000, price: 200, start: now - 9000, at: now - 3000, closed: true },   // buy filled until 50m ago
    { id: "7", buy: false, qty: 600, price: 210, start: now - 6000, at: now - 5000, closed: true } ];  // 600 sold before that
  assert.deepEqual(T.unlistedOf(offers, [], now, 48).map((x) => [x.id, x.qty]), [["7", 400]]);
});

test("flips: a sale during a still-filling buy is matched; a sale just before its buy's recorded start is matched too", () => {
  const T = require("../tools/trades.js"), now = 100000, net = (p) => p;
  const offers = [
    { uuid: "b", id: "7", buy: true, qty: 1000, price: 200, start: now - 9000, at: now - 3000, closed: true },
    { uuid: "s", id: "7", buy: false, qty: 600, price: 210, start: now - 6000, at: now - 5000, closed: true },
    { uuid: "s2", id: "8", buy: false, qty: 5, price: 50, start: now - 2000, at: now - 1900, closed: true },   // clock slop: buy logged 5 min later
    { uuid: "b2", id: "8", buy: true, qty: 5, price: 40, start: now - 1600, at: now - 1600, closed: true },
    { uuid: "s3", id: "9", buy: false, qty: 3, price: 9, start: now - 900, at: now - 800, closed: true } ];    // bought before tracking
  const f = T.flipsOf(offers, net);
  assert.equal(f.filter((x) => x.id === "7").reduce((a, x) => a + x.profit, 0), 6000);
  assert.equal(f.filter((x) => x.id === "8").reduce((a, x) => a + x.profit, 0), 50);
  assert.equal(f.unmatched, 3);
});

test("buy price vs the screener's: paid against the pick his page showed, median", () => {
  const T = require("../tools/trades.js");
  const buys = [{ buy: true, id: 100, start: 1000, price: 51, qty: 1 }, { buy: true, id: 100, start: 1500, price: 50, qty: 1 }, { buy: true, id: 100, start: 1600, price: 50, qty: 1 }];
  const views = [{ at: 900, world: "hc", picks: [["100", "item", 50, 60, 10]], top: [] }];
  assert.equal(T.summarise(buys, [], [], views).buyVsScreener, 0);   // 2%, 0, 0: median 0
});

test("slots win over the trade file when newer: offers closed on mobile go, offers placed on mobile come in", () => {
  const T = require("../tools/trades.js");
  const open = [
    { uuid: "a", id: "100", slot: 0, buy: true, qty: 10, asked: 50, price: 99, start: 1000, at: 1500, state: "BUYING" },   // still there, more filled
    { uuid: "b", id: "200", slot: 1, buy: true, qty: 0, asked: 20, price: 0, start: 1000, at: 1200, state: "BUYING" },     // collected on mobile
    { uuid: "c", id: "300", slot: 2, buy: false, qty: 0, asked: 5, price: 500, start: 1000, at: 1300, state: "SELLING" },  // sold out: SOLD in the slot
    { uuid: "d", id: "400", slot: 3, buy: true, qty: 0, asked: 9, price: 0, start: 9000, at: 9000, state: "BUYING" } ];   // newer than the slots: kept
  const slots = { 0: { id: "100", price: 100, total: 50, sold: 30, state: "BUYING" }, 2: { id: "300", price: 500, total: 5, sold: 5, state: "SOLD" },
    5: { id: "600", price: 70, total: 1000, sold: 0, state: "BUYING" } };   // placed on mobile
  const r = T.reconcileSlots(open, slots, 5000);
  assert.equal(r.dropped, 2); assert.equal(r.added, 1);
  const a = r.open.find((o) => o.uuid === "a");
  assert.equal(a.qty, 30); assert.equal(a.price, 100); assert.equal(a.listed, true);
  assert.ok(r.open.find((o) => o.uuid === "d"));
  const m = r.open.find((o) => o.fromSlots);
  assert.equal(m.id, "600"); assert.equal(m.buy, true); assert.equal(m.asked, 1000); assert.equal(m.start, 5000);
  assert.deepEqual(T.reconcileSlots(open, null, 5000).open, open);
});

test("trades from the GE slot history: each offer's real quantity and average price, sells too", () => {
  const T = require("../tools/trades.js");
  const parse = (snap) => snap.slots;
  const S = (at, slots) => ({ at, slots });
  const o = (state, sold, spent, x) => Object.assign({ id: "100", price: 50, total: 10, sold, spent, state }, x);
  const snaps = [
    S(1000, { 0: o("BUYING", 0, 0) }),
    S(1300, { 0: o("BUYING", 4, 196) }),
    S(1600, { 0: o("BOUGHT", 10, 490) }),
    S(1700, { 1: o("SELLING", 0, 0, { price: 60 }) }),                       // collected; listed in slot 1
    S(2000, { 1: o("SOLD", 10, 600, { price: 60 }), 2: o("BUYING", 3, 30, { id: "200", price: 10, total: 100 }) }),
    S(2100, { 2: o("CANCELLED_BUY", 3, 30, { id: "200", price: 10, total: 100 }) }),
    S(2200, {}) ];
  const t = T.tradesFromSlots(snaps, parse);
  assert.equal(t.length, 3);
  const b = t.find((x) => x.id === "100" && x.buy);
  assert.equal(b.qty, 10); assert.equal(b.price, 49); assert.equal(b.offerPrice, 50); assert.equal(b.start, 1000); assert.equal(b.at, 1600); assert.equal(b.closed, true);
  const sl = t.find((x) => x.id === "100" && !x.buy);
  assert.equal(sl.qty, 10); assert.equal(sl.price, 60); assert.equal(sl.at, 2000);
  const c = t.find((x) => x.id === "200");
  assert.equal(c.qty, 3); assert.equal(c.state, "CANCELLED_BUY");
  const flips = T.flipsOf(t, (p) => p);
  assert.equal(flips.length, 1); assert.equal(flips[0].profit, 10 * (60 - 49));
});

test("merging slot trades: the file's offer is kept when both have it; slot-only offers are added", () => {
  const T = require("../tools/trades.js");
  const file = [{ uuid: "f1", id: "100", buy: true, qty: 4, asked: 10, price: 49, start: 1000, at: 1300, state: "BUYING" }];
  const slot = [{ uuid: "rl-0", id: "100", buy: true, qty: 10, asked: 10, price: 49, start: 1000, at: 1600, state: "BOUGHT", fromSlots: true },
    { uuid: "rl-1", id: "100", buy: false, qty: 10, asked: 10, price: 60, start: 1700, at: 2000, state: "SOLD", fromSlots: true }];
  const m = T.mergeSlotTrades(file, slot);
  assert.equal(m.added, 1); assert.equal(m.offers.length, 2);
  const f1 = m.offers.find((x) => x.uuid === "f1");
  assert.equal(f1.qty, 10); assert.equal(f1.at, 1600);   // the file missed the last fills (collected on mobile)
  assert.equal(file[0].qty, 4);                           // the input is not changed
});

test("GE value for the 25% limit: each open offer's size × price", () => {
  const T = require("../tools/trades.js");
  assert.equal(T.geValue([{ asked: 100, price: 50 }, { asked: 10, price: 0 }, { asked: 3, price: 1000, buy: false }]), 8000);
  assert.equal(T.geValue(null), 0);
});

test("raise limit (Dec 10, Hardcore): a stalled bid is raised only while still worth half its planned profit", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000;
  const o = { id: "444", buy: true, price: 223, asked: 5605, qty: 0, start: now - 1800, at: now - 1800, listed: true, p4h: 37000 };
  const r = { ok: true, buy: 235, sell: 237, p4h: 3700 }, alt = { id: "1", name: "Oak plank", p4h: 30000 };
  assert.equal(adviseOffer(o, r, now, alt).act, "raise");                                   // today's rule chases it
  assert.equal(adviseOffer(o, r, now, alt, null, { worth: true }).act, "switch");            // the limit moves on
  assert.equal(adviseOffer(o, r, now, null, null, { worth: true }).act, "keep");             // or keeps the bid
  assert.equal(adviseOffer(o, Object.assign({}, r, { p4h: 20000 }), now, alt, null, { worth: true }).price, 235);
  assert.equal(adviseOffer(Object.assign({}, o, { p4h: undefined }), r, now, alt, null, { worth: true }).act, "raise");   // nothing planned on record
});

test("raise limit (Dec 10, Sam, live in Hardcore): raise a stalled bid only if it still beats the best free pick", () => {
  const { adviseOffer } = require("../tools/trades.js"), now = 100000;
  const o = { id: "444", buy: true, price: 223, asked: 5605, qty: 0, start: now - 1800, at: now - 1800, listed: true };
  const r = { ok: true, buy: 235, sell: 237, p4h: 3700 }, alt = { id: "1", name: "Oak plank", p4h: 30000 };
  assert.equal(adviseOffer(o, r, now, alt, null, { rel: true }).act, "switch");
  assert.equal(adviseOffer(o, Object.assign({}, r, { p4h: 40000 }), now, alt, null, { rel: true }).price, 235);
  assert.equal(adviseOffer(o, r, now, null, null, { rel: true }).price, 235);   // nothing better free: raise
});

test("stuck-bid rule (Dec 11, both modes): switch only if the free pick is worth 10% more", () => {
  const { adviseOffer, RAISE_RULE } = require("../tools/trades.js"), now = 100000;
  const o = { id: "444", buy: true, price: 223, asked: 100, qty: 0, start: now - 1800, at: now - 1800, listed: true };
  const r = { ok: true, buy: 235, sell: 250, p4h: 20000 };
  assert.equal(adviseOffer(o, r, now, { id: "1", name: "A", p4h: 21000 }, null, RAISE_RULE).act, "raise");    // 5% more: raise
  assert.equal(adviseOffer(o, r, now, { id: "1", name: "A", p4h: 23000 }, null, RAISE_RULE).act, "switch");   // 15% more: switch
});

// Dec 11: listings that went while nothing was recording, and the trade tape's edits (synthetic data)
const slotLine = (slot, o) => "geoffer.rsprofile.p1." + slot + "=" + JSON.stringify(o);
const snap = (at, slots) => ({ at, lines: ["rsprofile.rsprofile.p1.displayName=Acct"].concat(Object.entries(slots).map(([k, o]) => slotLine(k, o))) });
const parseS = (x) => T.geSlotsOf(x, ["Acct"]);
const sellX = (sold) => ({ itemId: 500, quantitySold: sold, totalQuantity: 1000, price: 554, spent: sold * 554, state: "SELLING" });
const H = 3600;
test("vanished listings: gone unseen, not relisted, nothing recorded", () => {
  const snaps = [snap(10 * H, { 6: sellX(0) }), snap(16 * H, {})];
  const v = T.vanishedListings(snaps, parseS, []);
  assert.equal(v.length, 1); assert.equal(v[0].id, "500"); assert.equal(v[0].left, 1000); assert.equal(v[0].gone, 16 * H);
  // relisted at a new price within 30 minutes: a cancel, not a vanish
  assert.equal(T.vanishedListings([snap(10 * H, { 6: sellX(0) }), snap(10 * H + 300, { 2: Object.assign(sellX(0), { price: 550 }) })], parseS, []).length, 0);
  // a recorded sale of the item in between: not vanished
  assert.equal(T.vanishedListings(snaps, parseS, [{ id: "500", buy: false, qty: 1000, at: 12 * H, start: 10 * H }]).length, 0);
  // completed in view (SOLD) is not vanished
  assert.equal(T.vanishedListings([snap(10 * H, { 6: Object.assign(sellX(1000), { state: "SOLD" }) }), snap(11 * H, {})], parseS, []).length, 0);
});
test("gap sales: counted when buyers paid the price meanwhile, else handled for To list", () => {
  const v = T.vanishedListings([snap(10 * H, { 6: sellX(200) }), snap(16 * H, {})], parseS, []);
  const blocks = [{ t: 10 * H, d: {} }, { t: 11 * H, d: { 500: [500, 10, 560, 900] } }, { t: 12 * H, d: { 500: [500, 10, 540, 5000] } }];
  const enough = T.gapSales(v, T.buyersFromFive(blocks)), none = T.gapSales(v, T.buyersFromFive([blocks[0], blocks[2]]));
  assert.equal(enough.sales.length, 1); assert.equal(enough.sales[0].qty, 800); assert.equal(enough.sales[0].price, 554); assert.ok(enough.sales[0].assumed);
  assert.equal(none.sales.length, 0); assert.equal(none.ended.length, 1);
  // hourly series (page): the same
  const ser = { 500: [{ timestamp: 10 * H, avgHighPrice: null, highPriceVolume: 0 }, { timestamp: 11 * H, avgHighPrice: 560, highPriceVolume: 900 }] };
  assert.equal(T.gapSales(v, T.buyersFromHours(ser)).sales.length, 1);
  // To list: bought 1000, 200 sold in view, the rest vanished -> nothing left to list either way
  const buys = [{ uuid: "b1", id: "500", buy: true, qty: 1000, asked: 1000, price: 420, start: 9 * H, at: 9.5 * H, closed: true }];
  const sold200 = { uuid: "s1", id: "500", buy: false, qty: 200, asked: 1000, price: 554, start: 10 * H, at: 10 * H, closed: false };
  assert.equal(T.unlistedOf(buys.concat(sold200), [], 17 * H, 48).length, 1);
  assert.equal(T.unlistedOf(buys.concat(sold200), [], 17 * H, 48, none.ended).length, 0);
  assert.equal(T.unlistedOf(buys.concat(sold200, enough.sales), [], 17 * H, 48, enough.ended).length, 0);
});
test("tape edits: add, remove, hide, unhide, it sold, didn't sell", () => {
  const e = (t, op, f) => Object.assign({ type: "manual", at: 0, t, op }, f);
  const rec = [{ uuid: "r1", id: "7", buy: true, qty: 5, asked: 5, price: 10, start: 100, at: 110, closed: true }];
  const v = [{ key: "gap-6-36000-500", id: "500", slot: 6, price: 554, total: 1000, sold: 0, left: 1000, last: 36000, gone: 57600 }];
  const no = () => 0;
  let a = T.allTrades(rec, v, no, [e(1, "add", { mid: "m1", trade: { id: 9, buy: false, qty: 3, price: 20, t: 200 } })]);
  assert.equal(a.offers.length, 2); assert.ok(a.offers.find((o) => o.uuid === "man-m1").manual); assert.equal(a.ended.length, 1);
  a = T.allTrades(rec, v, no, [e(1, "add", { mid: "m1", trade: { id: 9, buy: false, qty: 3, price: 20, t: 200 } }), e(2, "remove", { mid: "m1" })]);
  assert.equal(a.offers.length, 1);
  a = T.allTrades(rec, v, no, [e(1, "hide", { uuid: "r1" })]); assert.equal(a.offers.length, 0); assert.equal(a.hiddenOffers.length, 1);
  a = T.allTrades(rec, v, no, [e(1, "hide", { uuid: "r1" }), e(2, "unhide", { uuid: "r1" })]); assert.equal(a.offers.length, 1);
  a = T.allTrades(rec, v, no, [e(1, "sold", { uuid: v[0].key })]); assert.equal(a.offers.filter((o) => o.assumed).length, 1); assert.equal(a.ended.length, 0);
  a = T.allTrades(rec, v, () => 5000, [e(1, "hide", { uuid: v[0].key })]); assert.equal(a.offers.filter((o) => o.assumed).length, 0); assert.equal(a.ended.length, 1); assert.ok(a.ended[0].denied);
  // bad adds are ignored; other view lines are ignored
  a = T.allTrades(rec, [], no, [e(1, "add", { mid: "x", trade: { id: 9, qty: 0, price: 5, t: 1 } }), { who: "Edd", at: 5, picks: [] }]); assert.equal(a.offers.length, 1);
});

// Dec 12 (Edd's Mystic robe top): an old unsold buy must not absorb later sales
test("to list: sales come off the latest buy before them", () => {
  const D = 86400, b = (u, q, start, at) => ({ uuid: u, id: "4091", buy: true, qty: q, asked: q, price: 100, start, at, closed: true });
  const s = (u, q, at) => ({ uuid: u, id: "4091", buy: false, qty: q, asked: q, price: 120, start: at - 600, at, closed: true });
  const offers = [b("b1", 1, 0, 100), b("b2", 1, 2 * D, 2 * D + 600), s("s1", 1, 2 * D + 3000), b("b3", 5, 3 * D, 3 * D + 13000), s("s2", 2, 3 * D + 19000), s("s3", 3, 3 * D + 20000)];
  assert.equal(T.unlistedOf(offers, [], 3 * D + 21000, 48).length, 0);
  // still to list when only some of today's buy has sold
  assert.equal(T.unlistedOf(offers.slice(0, 5), [], 3 * D + 21000, 48)[0].qty, 3);
});

test("RuneLite slots: a save with none of his slots is unknown, never another profile's old offer (Edd's rabbit snare, Dec 12)", () => {
  const T = require("../tools/trades.js");
  const names = ["rsprofile.rsprofile.AAA.displayName=Hal Raiser", "rsprofile.rsprofile.ZZZ.displayName=fBNIhn"];
  const other = 'geoffer.rsprofile.ZZZ.1={"itemId"\\:10031,"quantitySold"\\:84,"totalQuantity"\\:244,"price"\\:199,"spent"\\:0,"state"\\:"SELLING"}';
  const mine = (sold) => 'geoffer.rsprofile.AAA.2={"itemId"\\:371,"quantitySold"\\:' + sold + ',"totalQuantity"\\:2300,"price"\\:311,"spent"\\:0,"state"\\:"SELLING"}';
  const full = { at: 1000, lines: names.concat([other, mine(700)]) }, gap = { at: 1300, lines: names.concat([other]) }, back = { at: 1600, lines: names.concat([other, mine(711)]) };
  assert.ok(T.geSlotsOf(gap, ["Hal Raiser"]).none); assert.equal(Object.keys(T.geSlotsOf(gap, ["Hal Raiser"])).length, 0);
  assert.equal(T.geSlotsOf(full, ["Hal Raiser"])[2].id, "371");
  // the page keeps his open offers and adds nothing
  const open = [{ uuid: "u1", id: "371", slot: 2, buy: false, qty: 700, asked: 2300, price: 311, at: 900 }];
  const rc = T.reconcileSlots(open, T.geSlotsOf(gap, ["Hal Raiser"]), gap.at);
  assert.equal(rc.open.length, 1); assert.equal(rc.added, 0); assert.equal(rc.dropped, 0);
  // the slot history sees one listing across the gap, not two
  const parse = (x) => T.geSlotsOf(x, ["Hal Raiser"]);
  const tr = T.tradesFromSlots([full, gap, back], parse);
  assert.equal(tr.length, 1); assert.equal(tr[0].qty, 711);
  assert.deepEqual(T.vanishedListings([full, gap, back], parse, []), []);
  // an empty GE that stays empty still ends the listing (the Dec 11 overnight sale)
  assert.equal(T.vanishedListings([full, gap, { at: 5000, lines: names.concat([other]) }], parse, []).length, 1);
});

test("RuneLite slots: an offer the trade file saw finish after RuneLite's copy isn't added back (Edd, Dec 12)", () => {
  const T = require("../tools/trades.js");
  // the file: slot 3 bought out at t=1000 s, slot 5 last changed long ago (an old cancelled offer)
  const file = { trades: [], lastOffers: {
    3: { uuid: "a", id: 2440, b: true, cQIT: 448, tQIT: 448, p: 2932, t: 1000e3, st: "BOUGHT", s: 3 },
    5: { uuid: "b", id: 811, b: false, cQIT: 0, tQIT: 278, p: 0, t: 100e3, st: "CANCELLED_SELL", s: 5 } } };
  assert.equal(T.openOffersOf(file).length, 0);
  const latest = T.slotOffersOf(file);
  // RuneLite's copy from t=950 still shows slot 3 buying; slot 5 holds an offer placed on mobile since
  const slots = { 3: { id: "2440", price: 2932, total: 448, sold: 300, spent: 0, state: "BUYING" },
                  5: { id: "1939", price: 14, total: 13000, sold: 0, spent: 0, state: "BUYING" } };
  const rc = T.reconcileSlots([], slots, 950, latest);
  assert.deepEqual(rc.open.map((o) => o.id), ["1939"]); assert.equal(rc.added, 1); assert.equal(rc.stale, 1);
  // without the file's view (old callers) both come back, as before
  assert.equal(T.reconcileSlots([], slots, 950).open.length, 2);
});

test("Dink: a finished buy leaves Your offers and goes to To list at once; fills update the offer; no double count later (Dec 12)", () => {
  const T = require("../tools/trades.js");
  const L = (at, slot, status, id, qty, priceEach, targetPrice, targetQuantity, player) => ({ at, slot, status, id, qty, priceEach, targetPrice, targetQuantity, player: player || "Hal Raiser" });
  const lines = [L(1000, 4, "BUYING", 2440, 100, 2930, 2932, 448), L(1200, 4, "BOUGHT", 2440, 448, 2931, 2932, 448),
    L(1100, 2, "SELLING", 811, 50, 1102, 1102, 278), L(1150, 7, "SOLD", 5, 1, 9, 9, 1, "Someone else")];
  const d = T.dinkOffers(lines, ["Hal Raiser"]);
  assert.equal(d.length, 2);   // the other player's line is left out
  // the file (saved before) still shows both as open, as does RuneLite's copy (slotsAt 900)
  const open = [{ uuid: "f1", id: "2440", slot: 3, buy: true, qty: 0, asked: 448, price: 0, at: 950 }, { uuid: "f2", id: "811", slot: 1, buy: false, qty: 0, asked: 278, price: 0, at: 960 }];
  const r = T.applyDink([], open, d, 900);
  assert.deepEqual(r.open.map((o) => o.id), ["811"]); assert.equal(r.finished, 1);
  assert.equal(r.open[0].qty, 50); assert.equal(r.open[0].price, 1102);   // the real offer price
  const bought = r.offers.find((o) => o.id === "2440"); assert.ok(bought && bought.buy && bought.qty === 448 && bought.closed);
  const toList = T.unlistedOf(r.offers, r.open, 1300, 48);
  assert.ok(toList.some((x) => x.id === "2440" && x.qty === 448));
  // once the file has the same buy, Dink's adds nothing
  const fileBuy = { uuid: "f1", id: "2440", buy: true, qty: 448, asked: 448, price: 2931, start: 950, at: 1210, closed: true };
  assert.equal(T.applyDink([fileBuy], [], d, 900).offers.filter((o) => o.id === "2440").length, 1);
  // RuneLite's copy newer than the message: left alone
  assert.equal(T.applyDink([], open, d, 2000).open.length, 2);
});

test("Dec 14: a filled buy left in its slot is not counted twice (Teak logs)", () => {
  // the slots saw 974 of 1600 filled by 14:54; Flipping Utilities recorded the same offer only when it was cancelled at 15:36
  const t0 = 1796998743;
  const file = [{ uuid: "fu-b", id: "6333", buy: true, qty: 974, asked: 1600, price: 351, start: t0 + 4600, at: t0 + 4600, closed: true },
    { uuid: "fu-s", id: "6333", buy: false, qty: 974, asked: 974, price: 431, start: t0 + 4900, at: t0 + 13300, closed: true }];
  const slots = [{ uuid: "rl-b", id: "6333", buy: true, qty: 974, asked: 1600, price: 351, start: t0, at: t0 + 2100, closed: true, fromSlots: true }];
  const m = T.mergeSlotTrades(file, slots);
  assert.equal(m.added, 0);
  assert.equal(m.offers.filter((o) => o.buy).length, 1);
  // a different fill or price is still a different offer
  const other = T.mergeSlotTrades(file, [Object.assign({}, slots[0], { qty: 500 })]);
  assert.equal(other.added, 1);
});

test("estFill: a trade past our price after the sync means filled; at our price, maybe", () => {
  const o = { id: "1", buy: true, qty: 20, asked: 100, price: 100 }, since = 1000;
  const blk = (ts, lo, lv, hi, hv) => [ts, { 1: { avgLowPrice: lo, lowPriceVolume: lv, avgHighPrice: hi, highPriceVolume: hv } }];
  assert.equal(T.estFill(o, [blk(1200, 99, 5, 110, 3)], {}, since).est, "full");
  assert.equal(T.estFill(o, [blk(900, 99, 5, 110, 3)], {}, since).est, "none");            // before the sync: not counted
  const m = T.estFill(o, [blk(1200, 100, 30, 110, 3), blk(1500, 100, 70, null, 0)], {}, since);
  assert.equal(m.est, "maybe"); assert.equal(m.upTo, 80); assert.equal(m.qty, 100);         // capped at what is left
  assert.equal(T.estFill(o, [], { 1: { low: 98, lowTime: 1100, high: 120, highTime: 900 } }, since).est, "full");
  const s = { id: "1", buy: false, qty: 0, asked: 50, price: 200 };
  assert.equal(T.estFill(s, [blk(1200, 190, 4, 201, 2)], {}, since).est, "full");
  assert.equal(T.estFill(s, [blk(1200, 190, 4, 199, 2)], {}, since).est, "none");
  assert.equal(T.estFill(Object.assign({}, s, { qty: 50 }), [], {}, since), null);         // nothing left to fill
});

test("accountsOf: only the tracked accounts, spelt as their files", () => {
  assert.deepEqual(T.accountsOf(["Hal Raiser"]), ["Hal Raiser", "Flipping Hal", "Hals Angel"]);
  assert.deepEqual(T.accountsOf(["flipping hal", "Hal Raiser", "W Oz"]), ["Hal Raiser", "flipping hal", "Hals Angel"]);
  assert.deepEqual(T.accountsOf([]), ["Hal Raiser", "Flipping Hal", "Hals Angel"]);
});
test("geSlotsOf: a named account only reads its own profile; no fallback when asked", () => {
  const f = { lines: ['rsprofile.rsprofile.A.displayName=Hal Raiser', 'rsprofile.rsprofile.B.displayName=Flipping Hal',
    'geoffer.rsprofile.A.0={"itemId":5,"quantitySold":1,"totalQuantity":2,"price":10,"spent":10,"state":"BUYING"}',
    'geoffer.rsprofile.B.0={"itemId":7,"quantitySold":0,"totalQuantity":3,"price":20,"spent":0,"state":"BUYING"}'] };
  assert.equal(T.geSlotsOf(f, ["Hal Raiser"])[0].id, "5");
  assert.equal(T.geSlotsOf(f, ["Flipping Hal"])[0].id, "7");
  const unnamed = { lines: ['geoffer.rsprofile.A.0={"itemId":5,"quantitySold":1,"totalQuantity":2,"price":10,"spent":10,"state":"BUYING"}'] };
  assert.equal(T.geSlotsOf(unnamed, ["Flipping Hal"], false), null);
  assert.equal(T.geSlotsOf(unnamed, ["Hal Raiser"])[0].id, "5");
});

test("applyMobileSlots: a newer screenshot replaces that account's open offers only", () => {
  const open = [{ uuid: "a", id: "1", acct: "Hal Raiser", buy: true, qty: 0, asked: 5, price: 10, start: 100, at: 100 },
    { uuid: "b", id: "2", acct: "Flipping Hal", buy: true, qty: 0, asked: 5, price: 10, start: 100, at: 100 }];
  const store = { "Flipping Hal": { at: 500, slots: [{ slot: 0, id: 7, buy: true, qty: 0, asked: 4, price: 17001 }, { slot: 1, id: 8, buy: true, qty: 3, asked: 3, price: 5 }] } };
  const r = T.applyMobileSlots(open, store, { "Flipping Hal": 400e3 });
  assert.deepEqual(r.open.map((o) => o.id).sort(), ["1", "7"]);
  assert.equal(r.used["Flipping Hal"], 500);
  const old = T.applyMobileSlots(open, store, { "Flipping Hal": 600e3 });   // the trade file is newer: screenshot ignored
  assert.deepEqual(old.open.map((o) => o.id).sort(), ["1", "2"]);
});

test("dropShotDupes: a screenshot trade goes once RuneLite records the same trade", () => {
  const shot = { uuid: "man-1", id: "7", buy: false, qty: 35509, price: 13, at: 1000, manual: true, fromShot: true, closed: true, acct: "Flipping Hal" };
  const real = { uuid: "r1", id: "7", buy: false, qty: 35509, price: 13, at: 1200, closed: true, acct: "Flipping Hal" };
  assert.deepEqual(T.dropShotDupes([shot, real]).map((o) => o.uuid), ["r1"]);
  assert.deepEqual(T.dropShotDupes([shot]).map((o) => o.uuid), ["man-1"]);
  assert.deepEqual(T.dropShotDupes([shot, Object.assign({}, real, { acct: "Hal Raiser" })]).length, 2);   // other account: both kept
});

test("adviseOffer: no 1 gp raise over our own bid from 100 gp up", () => {
  const r = { buy: 23140, sell: 24500, ok: true, p4h: 1000 }, o = { id: "1", buy: true, price: 23139, qty: 4, asked: 10, start: 0, at: 0, listed: true };
  assert.equal(T.adviseOffer(o, r, 7200, null, null, {}).act, "keep");
  assert.equal(T.adviseOffer(Object.assign({}, o, { price: 23000 }), r, 7200, null, null, {}).act, "raise");
  assert.equal(T.adviseOffer(Object.assign({}, o, { price: 12 }), Object.assign({}, r, { buy: 13, sell: 20 }), 7200, null, null, {}).act, "raise");
});

test("adviseOffer: a listing cut to buyers' bids while falling isn't sent back up", () => {
  const r = { buy: 670, sell: 764, curLo: 675, curHi: 770, ok: true, falling: true };
  const o = { id: "1", buy: false, price: 675, qty: 0, asked: 478, start: 1000, at: 1000 };
  assert.equal(T.adviseOffer(o, r, 1200, null, null, {}).act, "keep");
  assert.equal(T.adviseOffer(o, Object.assign({}, r, { falling: false }), 1200 + 7200, null, null, {}).act, "raise");
});

test("applyMobileSlots: a slot keeps its placed, last-fill and seen times", () => {
  const st = { "Flipping Hal": { at: 5000, slots: [{ slot: 0, id: "7", name: "Oak plank", buy: false, qty: 0, asked: 478, price: 675, since: 1000, last: 1000, seen: 4000 }, { slot: 1, id: "8", buy: true, qty: 0, asked: 5, price: 10 }] } };
  const r = T.applyMobileSlots([], st, {}).open;
  assert.deepEqual([r[0].start, r[0].at, r[0].seen], [1000, 1000, 4000]);
  assert.deepEqual([r[1].start, r[1].at, r[1].seen], [5000, 5000, 5000]);
});

test("dropShotDupes: a screenshot trade saved twice counts once; one finishing a partial counts the rest", () => {
  const a = { uuid: "m1", id: "7", buy: false, qty: 100, price: 13, at: 1000, manual: true, fromShot: true, closed: true, acct: "FH" };
  const b = Object.assign({}, a, { uuid: "m2", at: 1400 });
  assert.deepEqual(T.dropShotDupes([a, b]).map((o) => o.uuid), ["m1"]);
  const part = { uuid: "r", id: "9", buy: false, qty: 225, asked: 545, price: 842, at: 1000, acct: "FH" };
  const shot = { uuid: "m3", id: "9", buy: false, qty: 545, asked: 545, price: 842, at: 9000, manual: true, fromShot: true, closed: true, acct: "FH" };
  const r = T.dropShotDupes([part, shot]);
  assert.equal(r.find((o) => o.uuid === "m3").qty, 320);
  const open = { uuid: "y", id: "5", buy: true, qty: 3, asked: 15, price: 33002, at: 1000, acct: "FH" };
  assert.equal(T.dropShotDupes([open, Object.assign({}, shot, { uuid: "m4", id: "5", buy: true, qty: 3, price: 33002, at: 5000 })]).length, 1);
});

test("adviseOffer: a sale isn't cut to follow a sudden dump", () => {
  const r = { buy: 500, sell: 585, curLo: 507, curHi: 586, ok: true, jumpDown: true, medHi4: 805, medLo4: 770, falling: true };
  const o = { id: "1513", buy: false, price: 810, qty: 0, asked: 1400, start: 0, at: 0 };
  const a = T.adviseOffer(o, r, 7200, null, null, {});
  assert.equal(a.act, "keep"); assert.ok(a.dump);
  assert.equal(T.adviseOffer(o, Object.assign({}, r, { jumpDown: false }), 7200, null, null, {}).act, "lower");
});

test("Dec 18: a screenshot sale settles a vanished listing (Rune pickaxe 7 × 18,633 on Flipping Hal)", () => {
  const v = [{ key: "gap-0-100-1275", id: "1275", slot: 0, price: 18633, total: 7, sold: 0, left: 7, last: 100000, gone: 100060, acct: "Flipping Hal" }];
  const add = (q, p, t, acct) => ({ v: 1, at: 0, type: "manual", t: 1, op: "add", mid: "s" + q + p, trade: { id: "1275", buy: false, qty: q, price: p, t, acct, shot: true } });
  // stamped when the screenshot was saved, before the stale slots last showed it
  let r = T.allTrades([], v, () => 99, [add(7, 18633, 97700, "Flipping Hal")]);
  assert.equal(r.ended.length, 0); assert.equal(r.assumed, 0);
  assert.equal(r.offers.filter((o) => !o.buy).length, 1);          // counted once, not also assumed sold
  // a different account or item doesn't settle it
  r = T.allTrades([], v, null, [add(7, 18633, 97700, "Hal Raiser")]); assert.equal(r.ended.length, 1);
  // the History tab's price each a little off, exactly the rest: settled
  r = T.allTrades([], v, null, [add(7, 18300, 100100, "Flipping Hal")]); assert.equal(r.ended.length, 0);
});

test("Dec 18: a listing back for the amount left, or live on the newest screenshot, isn't asked about (Rune arrowtips)", () => {
  const slot = (at, x) => ({ at, slots: { 1: x } }), parse = (s) => s.slots;
  const sell = (total, price) => ({ id: "44", price, total, sold: 0, state: "SELLING" }), buy = (total, price) => ({ id: "44", price, total, sold: 0, state: "BUYING" });
  const snaps = [slot(1000, sell(869, 299)), slot(1840, buy(1000, 82)), slot(2140, buy(2000, 163)), slot(8500, sell(869, 181))];
  assert.equal(T.vanishedListings(snaps, parse, []).length, 0);                       // back as 869, 1h50 later
  const other = [slot(1000, sell(869, 299)), slot(1840, buy(1000, 82)), slot(8500, sell(500, 181))];
  assert.equal(T.vanishedListings(other, parse, []).length, 1);                       // back as a different amount: asked
  const v = [{ key: "gap-1-1000-44", id: "44", price: 299, total: 869, sold: 0, left: 869, last: 1000, gone: 1840, acct: "Flipping Hal" }];
  const screens = { "Flipping Hal": { at: 9000, slots: [{ slot: 1, id: "44", buy: false, qty: 0, asked: 869, price: 181 }] } };
  assert.equal(T.liveOnScreens(v, screens).length, 0);
  assert.equal(T.liveOnScreens(v, { "Hal Raiser": screens["Flipping Hal"] }).length, 1);
});

test("Dec 19: a listing that buyers paid within the hour is kept, not cut to the hour's typical price (Jug of wine)", () => {
  const now = 1797670000, o = { id: "1993", buy: false, price: 136, asked: 4580, qty: 0, start: now - 5400, at: now - 5400 };
  const r = { ok: true, buy: 75, sell: 126, curHi: 126, curLo: 75, p4h: 0, failed: [], lastHi: 136, lastHiAt: now - 420 };
  assert.equal(T.adviseOffer(o, r, now, null, (p) => p, T.ruleFor("hc")).act, "keep");
  assert.equal(T.adviseOffer(o, Object.assign({}, r, { lastHi: 120 }), now, null, (p) => p, T.ruleFor("hc")).act, "lower");
  assert.equal(T.adviseOffer(o, Object.assign({}, r, { lastHiAt: now - 4000 }), now, null, (p) => p, T.ruleFor("hc")).act, "lower");
});

test("a screenshot buy matches a sale recorded before the screenshot (unlisted and flips)", () => {
  const buy = { uuid: "b", id: "1513", buy: true, closed: true, qty: 638, price: 701, at: 5000, start: 5000, manual: true, fromShot: true };
  const sale = { uuid: "s", id: "1513", buy: false, closed: true, qty: 638, price: 699, at: 2000, start: 1900 };
  assert.equal(T.unlistedOf([buy, sale], [], 6000, 48).length, 0);
  const f = T.flipsOf([buy, sale], (p) => p);
  assert.equal(f.length, 1); assert.equal(f[0].qty, 638); assert.equal(f.unmatched, 0);
  // an ordinary buy long after the sale still doesn't take it
  assert.equal(T.flipsOf([Object.assign({}, buy, { fromShot: false, manual: false }), sale], (p) => p).length, 0);
});

test("flipsOf: a sale comes off its own account's buys, not another account's older stock", () => {
  const T = require("../tools/trades.js");
  const offers = [
    { uuid: "a", id: "20718", acct: "Hal Raiser", buy: true, qty: 82, price: 3539, start: 1000, at: 1100, closed: true },
    { uuid: "b", id: "20718", acct: "Flipping Hal", buy: true, qty: 2, price: 2756, start: 5000, at: 5000, closed: true, manual: true, fromShot: true },
    { uuid: "c", id: "20718", acct: "Flipping Hal", buy: false, qty: 2, price: 2755, start: 5000, at: 5000, closed: true, manual: true, fromShot: true }];
  const f = T.flipsOf(offers, (p) => p);
  assert.equal(f.length, 1); assert.equal(f[0].buyUuid, "b"); assert.equal(f[0].profit, -2);
});

test("Dec 21: slotsBasis: slots empty across saves for 15 minutes = an empty GE; a short blank uses the last known slots", () => {
  // Hal Raiser's saved slots went 2 → 1 → none at 07:24 and stayed none (Flipping Hal logged in on the PC); a
  // file's lines as RuneLite saves them, profile hr = Hal Raiser
  const prof = 'rsprofile.rsprofile.hr.displayName=Hal Raiser';
  const off = (slot, id) => 'geoffer.rsprofile.hr.' + slot + '={"itemId":' + id + ',"quantitySold":0,"totalQuantity":10,"price":100,"spent":0,"state":"BUYING"}';
  const snap = (at, offers) => ({ at, lines: [prof].concat(offers) });
  const parse = (x) => T.geSlotsOf(x, ["Hal Raiser"]);
  const t0 = 1797836000;
  const snaps = [snap(t0, [off(0, 560), off(1, 562)]), snap(t0 + 600, [off(1, 562)]), snap(t0 + 1200, []), snap(t0 + 2000, []), snap(t0 + 5000, [])];
  const long = T.slotsBasis(snaps, parse, t0 + 5000);
  assert.deepEqual(long, { slots: {}, at: t0 + 1200, empty: true });
  // only one empty save, 5 minutes old: RuneLite mid-save, so the last save with his slots counts
  const short = T.slotsBasis(snaps.slice(0, 3), parse, t0 + 1500);
  assert.equal(short.at, t0 + 600); assert.deepEqual(Object.keys(short.slots), ["1"]);
  // and an empty GE drops every offer older than it (reconcileSlots with no slots)
  const open = [{ uuid: "u1", id: "560", buy: true, qty: 1, asked: 80, price: 4501, start: t0 - 86400 * 10, at: t0 - 86400 * 10, slot: 3 },
    { uuid: "u2", id: "999", buy: true, qty: 0, asked: 5, price: 10, start: t0 + 4000, at: t0 + 4000, slot: 4 }];
  const rc = T.reconcileSlots(open, long.slots, long.at, []);
  assert.deepEqual(rc.open.map((o) => o.uuid), ["u2"]); assert.equal(rc.dropped, 1);
});

test("Dec 21: a screenshot newer than RuneLite's saved prices gives an offer its price; offerKey survives the change of source", () => {
  const at = 1797842639;
  const store = { "Flipping Hal": { at, slots: [{ slot: 1, id: "28991", name: "Atlatl dart", buy: false, qty: 0, asked: 2084, price: 145 }, { slot: 0, id: "20727", name: "Leaf-bladed battleaxe", buy: true, qty: 0, asked: 1, price: 1000001 }] } };
  const open = [{ uuid: "fu-1", acct: "Flipping Hal", id: "28991", slot: 1, buy: false, qty: 0, asked: 2084, price: 150, start: at - 6000, at: at - 6000 },
    { uuid: "fu-2", acct: "Flipping Hal", id: "20727", slot: 0, buy: true, qty: 0, asked: 1, price: 0, start: at + 60, at: at + 60 },
    { uuid: "fu-3", acct: "Flipping Hal", id: "1391", slot: 2, buy: true, qty: 0, asked: 730, price: 8811, start: at + 60, at: at + 60 }];
  // Flipping Utilities' file synced a minute after the screenshot; RuneLite's saved prices are from before it
  const r = T.applyMobileSlots(open, store, { "Flipping Hal": (at + 63) * 1000 }, { "Flipping Hal": at - 3600 });
  assert.deepEqual(r.used, {});
  assert.deepEqual(r.open.map((o) => o.price), [145, 1000001, 8811]);   // the old 150 and the missing price from the screenshot
  // with the saved prices newer than the screenshot, Flipping Utilities' offers stand as they are
  assert.deepEqual(T.applyMobileSlots(open, store, { "Flipping Hal": (at + 63) * 1000 }, { "Flipping Hal": at + 200 }).open.map((o) => o.price), [150, 0, 8811]);
  // a mark made on the screenshot's offer is the same place as RuneLite's offer
  assert.equal(T.offerKey("shot-Flipping Hal-7-571-503-b"), T.offerKey({ acct: "Flipping Hal", slot: 7, id: "571", buy: true, uuid: "fu-9" }));
  assert.notEqual(T.offerKey("shot-Flipping Hal-7-571-503-b"), T.offerKey({ acct: "Flipping Hal", slot: 7, id: "571", buy: false }));
});

test("Dec 22: the log's matched sales, and what was sold with no buy", () => {
  const o = (uuid, acct, id, buy, qty, price, t) => ({ uuid, acct, id, buy, qty, asked: qty, price, start: t, at: t + 10, closed: true });
  const off = [o("b1", "A", "7", true, 100, 10, 1000), o("b2", "A", "7", true, 50, 12, 1100), o("s1", "A", "7", false, 180, 15, 5000), o("s2", "B", "7", false, 5, 15, 5100), o("s3", "B", "7", false, 5, 17, 5200)];
  const m = T.matchedSales(off);
  assert.equal(m.length, 1); assert.deepEqual([m[0].sale.uuid, m[0].qty, m[0].cost, m[0].profit, m[0].rest, m[0].buys.length], ["s1", 150, 1600, 650, 30, 2]);
  const u = T.soldNoBuy(off, 6000, 48);
  assert.deepEqual(u.map((x) => [x.acct, x.qty, x.value, x.sales]), [["B", 10, 160, 2], ["A", 30, 450, 1]]);
  assert.equal(T.soldNoBuy(off, 5000 + 49 * 3600, 48).length, 0);
});

test("Dec 22: an assumed sale keeps its account; a listing added in parts is settled", () => {
  const v = { key: "gap-7-1-8782", acct: "B", id: "8782", slot: 7, price: 2542, total: 639, sold: 0, left: 639, last: 100000, gone: 130000 };
  assert.equal(T.gapSales([v], () => 5000).sales[0].acct, "B");
  const add = (qty, price, acct) => ({ id: "8782", buy: false, qty, price, at: 110000, acct });
  assert.equal(T.settledByAdds([v], [add(462, 2534, "B"), add(177, 2542, "B")]).length, 0);
  assert.equal(T.settledByAdds([v], [add(462, 2534, "B")]).length, 1);
  assert.equal(T.settledByAdds([v], [add(462, 2534, "A"), add(177, 2542, "A")]).length, 1);
});
test("Dec 24: matchRow: one item's price is exact; a row finishes the closest recorded offer", () => {
  const at = 1e6, o = (id, qty, asked, price, x) => Object.assign({ uuid: "u" + qty + price, id: String(id), buy: true, qty, asked, price, start: at - 9000, at: at - 9000, acct: "F" }, x);
  const tome = o(1, 1, 1, 4200001), b859 = o(2, 859, 3763, 1147), b196 = o(2, 196, 2904, 1148);
  assert.equal(T.matchRow({ id: 1, side: "buy", qty: 1, each: 4200002 }, [tome], at).dup, false);
  assert.equal(T.matchRow({ id: 1, side: "buy", qty: 1, each: 4200001 }, [tome], at).dup, true);
  assert.equal(T.matchRow({ id: 2, side: "buy", qty: 859, each: 1148 }, [b859], at).dup, true);   // a stack's price each can be a gp out
  assert.equal(T.matchRow({ id: 2, side: "buy", qty: 2904, each: 1148 }, [b859, b196], at).part, b196);
  const shot = o(2, 2904, 2904, 1148, { manual: true, fromShot: true }), r = T.dropShotDupes([b859, b196, shot]);
  assert.equal(r.reduce((s, x) => s + x.qty, 0), 2904 + 859);
  assert.equal(T.dropShotDupes([tome, o(1, 1, 1, 4200002, { manual: true, fromShot: true })]).length, 2);
});
test("Dec 24: the outbox keeps an edit until the file has it, and sends it again when it never arrived", () => {
  const now = 1e12, add = (eid, sent) => ({ e: { eid, op: "add", t: now - 100e3 }, sent }), st = (eid, t) => ({ e: { eid, op: "state", store: "acctCash", t }, sent: 0 });
  const r = T.outboxAfter([add("in", now - 90e3), add("lost", now - 90e3), add("fresh", now - 5e3), st("old", now - 9e3), st("new", now - 8e3)], new Set(["in"]), now);
  assert.deepEqual(r.map((x) => [x.e.eid, x.sent]), [["lost", 0], ["fresh", now - 5e3], ["new", 0]]);
});
test("Dec 24: the blue part of a bar counts as filled: finished when it covers the rest, else part-filled and fresh", () => {
  const now = 100000, o = { uuid: "a", id: "1", buy: true, qty: 0, asked: 7641, price: 536, start: now - 7200, at: now - 7200 };
  const five = (v) => [[now - 900, { 1: { avgLowPrice: 536, lowPriceVolume: v, avgHighPrice: 580, highPriceVolume: 3 } }]];
  const part = T.estFill(o, five(4960), {}, now - 3600), eo = T.asFilled(o, part);
  assert.equal(T.estDone(o, part), false); assert.equal(eo.qty, 4960); assert.equal(eo.at, now - 600); assert.equal(o.qty, 0);
  assert.equal(T.estDone(o, T.estFill(o, five(9000), {}, now - 3600)), true);
  const r = { ok: true, buy: 540, sell: 580, p4h: 1e5 }, alt = { name: "X", p4h: 1e6 };
  assert.equal(T.adviseOffer(o, r, now, alt).act === "keep", false);   // unseen: told to raise or switch
  assert.equal(T.adviseOffer(eo, r, now, alt).act, "keep");            // blue: filling
  assert.match(T.adviseOffer(eo, { ok: false, buy: 540, sell: 530 }, now, null).text, /list the 4,960 bought/);
});
test("Dec 24: a cancelled part-filled offer with its own History row is not finished by a later one (Dragon bones 62 + 450)", () => {
  const at = 1e6, r = { uuid: "u62", id: "536", buy: true, qty: 62, asked: 1000, price: 5136, start: at - 9000, at: at - 6000, closed: false, acct: "F" };
  assert.equal(T.matchRow({ id: 536, side: "buy", qty: 450, each: 5136 }, [r], at).part, r);          // not known yet: as before
  const m = T.matchRow({ id: 536, side: "buy", qty: 62, each: 5136 }, [r], at); assert.equal(m.dup, true); assert.equal(m.ends, "u62");
  const ended = T.applyEdits([{ type: "manual", op: "ended", uuid: m.ends, t: 1 }]).ended;
  assert.equal(T.matchRow({ id: 536, side: "buy", qty: 450, each: 5136 }, [r], at, ended).part, null);
  assert.equal(T.matchRow({ id: 536, side: "buy", qty: 62, each: 5136 }, [r], at, ended).ends, null);
  const shot = { uuid: "man-s", id: "536", buy: true, qty: 450, asked: 450, price: 5136, start: at, at, manual: true, fromShot: true, acct: "F" };
  assert.equal(T.dropShotDupes([r, shot], ended).reduce((s, x) => s + x.qty, 0), 512);
});
test("Dec 25: playerOf: a roughly read chat name finds its account, junk doesn't", () => {
  const A = ["Hal Raiser", "Flipping Hal"];
  for (const t of ["\u00a9 Flipping Hel:", "\u201c= Flippina Hal:", "-\u00ae Flipping Hal: *"]) assert.equal(T.playerOf(t, A), "Flipping Hal");
  assert.equal(T.playerOf("= Hel Raiser:", A), "Hal Raiser");
  for (const t of ["", "Hal", "Wilderness.", "pushing through the wheat"]) assert.equal(T.playerOf(t, A), null);
});
test("Dec 25: ownedOf: items had by either account, first when and by whom", () => {
  const o = (id, buy, qty, at, acct) => ({ id, buy, qty, at, start: at - 50, acct });
  const m = T.ownedOf([o("1", true, 5, 200, "A"), o("1", false, 3, 300, "B"), o("1", true, 2, 100, "B"), o("2", true, 0, 100, "A"), o("3", false, 4, 500)], "A");
  assert.deepEqual(m.get("1"), { first: 100, by: "B", accts: ["A", "B"], bought: 7, sold: 3 });
  assert.equal(m.has("2"), false);                       // a bid with nothing bought isn't owning it
  assert.equal(m.get("3").by, "A");
});
test("Dec 25: tradedValue: gp traded per item, both sides, over the hours", () => {
  const h = (l, lv, x, xv) => ({ avgLowPrice: l, lowPriceVolume: lv, avgHighPrice: x, highPriceVolume: xv });
  assert.deepEqual(T.tradedValue([{ 1: h(10, 5, 12, 5), 2: h(null, 0, 100, 2) }, { 1: h(10, 1, null, 0), 3: h(null, 0, null, 0) }]), { 1: 120, 2: 200 });
});
test("Dec 25: identical rows in one screenshot are two trades; the same screenshot or another one again isn't", () => {
  const s = (shot, n, t, x) => Object.assign({ uuid: "man-shot" + shot + "-" + n + "-aa", id: "8901", buy: true, qty: 1, asked: 1, price: 1450000, start: t, at: t, manual: true, fromShot: true, acct: "H", added: t }, x);
  const a = s("a", 1, 1000), b = s("a", 2, 999), n = (l) => T.dropShotDupes(l).length;
  assert.equal(n([b, a]), 2);
  assert.equal(n([a, b, s("a", 1, 1000), s("a", 2, 999)]), 2);        // saved twice
  assert.equal(n([a, b, s("b", 1, 1500), s("b", 2, 1499)]), 2);       // a later screenshot of the same list
  const real = { uuid: "r", id: "8901", buy: true, qty: 1, asked: 1, price: 1450000, start: 900, at: 900, closed: true, acct: "H" };
  assert.equal(n([real, a, b]), 2);                                    // RuneLite saw one of them
  const x = { id: "8901", side: "buy", qty: 1, each: 1450000 };
  assert.equal(T.matchRow(x, [real], 1000, null, 1).dup, true); assert.equal(T.matchRow(x, [real], 1000, null, 2).dup, false);
});
test("Dec 25: a row's quantity already added by hand isn't counted again (Gold ore, Grimy harralander, Atlatl dart)", () => {
  const at = 1e6, o = (uuid, qty, asked, price, t, x) => Object.assign({ uuid, id: "444", buy: false, qty, asked, price, start: t, at: t, acct: "F" }, x);
  const hand = (qty, t, added) => o("man-h" + qty, qty, qty, 344, t, { manual: true, added }), shot = (qty, price, t) => o("man-shotz-1-a", qty, qty, price, t, { manual: true, fromShot: true, added: t });
  const sum = (l, e) => T.dropShotDupes(l, e).reduce((s, x) => s + x.qty, 0), rl = o("rl", 2000, 6000, 344, at - 9000);
  assert.equal(sum([rl, hand(4000, at - 5000, at - 5000), shot(6000, 344, at)]), 6000);
  assert.equal(sum([hand(319, at - 5000, at - 5000), shot(425, 344, at)]), 425);
  assert.equal(sum([hand(319, at - 5000, at + 50), shot(425, 344, at)]), 744);          // added after it was saved: another trade
  assert.equal(T.matchRow({ id: "444", side: "sell", qty: 6000, each: 344 }, [rl, hand(4000, at - 5000, at - 5000)], at).dup, true);
  const ended = o("c", 4882, 11000, 145, at - 9000, { closed: true });
  assert.equal(sum([ended, shot(6118, 146, at)]), 11000);                                // cancelled part-way, the rest listed again
});
test("Dec 25: a part-filled amount comes from the chat's line when it agrees with the bar", () => {
  const L = T.chatFills("Grand Exchange: Sald 1,520 / &,.@@@:« Magic lags.\nGrend Exchange: Bought 86 / 3,000 x Snepe gress.\nSending Abort request...\nGrand Exchange: Finished selling 2 x Tome of Water");
  assert.deepEqual(L.map((l) => [l.side, l.qty]), [["sell", 1520], ["buy", 86]]);
  const f = (side, asked, fill, name) => T.fillOf({ side, asked, fill, name }, L);
  assert.equal(f("sell", 4000, 0.369, "Magic logs"), 1520);
  assert.equal(f("buy", 3000, 0.02, "Snape grass"), 86);
  assert.equal(f("sell", 4000, 0.6, "Magic logs"), 2400);     // the bar has moved on since the line
  assert.equal(f("buy", 4000, 0.369, "Magic logs"), 1476);    // the other side
  assert.equal(f("sell", 4000, 0.369, "Yew logs"), 1476);     // another item... unless the name is close
});

test("Dec 26: playerOf tells the three Hals apart", () => {
  const A = ["Hal Raiser", "Flipping Hal", "Hals Angel"];
  for (const [t, a] of [["Hals Angei:", A[2]], ["\u00a9 Hal5 Angel: *", A[2]], ["= Hel Raiser:", A[0]], ["Flippina Hal:", A[1]], ["Hal", null]]) assert.equal(T.playerOf(t, A), a);
});

test("Dec 26: buyersFromHours: finest series that covers the time, lumps counted by the part inside, answers kept", () => {
  const six = [0, 21600, 43200].map((t) => ({ timestamp: t, avgHighPrice: t === 43200 ? 90 : 100, highPriceVolume: 600 }));
  const hr = [...Array(8).keys()].map((i) => ({ timestamp: 18000 + i * 3600, avgHighPrice: 100, highPriceVolume: 10 }));
  assert.equal(T.buyersFromHours({ 5: six })("5", 100, 10800, 25200), 400);   // half of the first lump, a sixth of the second
  const memo = {}, now = 90000;
  assert.equal(T.buyersFromHours({ 5: [hr, six] }, memo, now)("5", 100, 18000, 25200), 20);
  assert.equal(T.buyersFromHours({ 5: [six] }, memo, now)("5", 100, 18000, 25200), 20);   // coarser prices don't change it
  assert.equal(T.buyersFromHours({}, memo, now)("5", 100, 18000, 25200), 20);             // nor none at all
  assert.equal(T.buyersFromHours({})("5", 100, 18000, 25200), null);
});
test("Dec 26: mergeRepeats: a part-filled offer recorded again after a login counts once", () => {
  const o = (uuid, qty, start, at, closed, x) => Object.assign({ uuid, id: "536", acct: "Flipping Hal", buy: false, qty, asked: 985, price: 4993, start, at, closed }, x);
  let r = T.mergeRepeats([o("a", 578, 100, 1200, false), o("b", 578, 1500, 1500, false)]);
  assert.deepEqual(r.map((x) => [x.uuid, x.qty, x.start, x.at]), [["b", 578, 100, 1200]]);
  r = T.mergeRepeats([o("a", 578, 100, 1200, false), o("b", 578, 1500, 1500, false), o("c", 985, 2000, 2000, true)]);
  assert.deepEqual(r.map((x) => [x.uuid, x.qty, x.start, x.at]), [["c", 985, 100, 2000]]);
  assert.equal(T.mergeRepeats([o("a", 985, 100, 1200, true), o("b", 985, 1500, 1500, true)]).length, 2);          // finished: a new one
  assert.equal(T.mergeRepeats([o("a", 578, 100, 1200, false), o("b", 407, 1500, 1500, false)]).length, 2);
  assert.equal(T.mergeRepeats([o("a", 578, 100, 1200, false), o("b", 578, 1500, 1500, false, { acct: "Hal Raiser" })]).length, 2);
});
test("Dec 26: a sale typed in for the moment a listing went settles it at any price (Abyssal whip)", () => {
  const v = [{ id: "4151", acct: "Hal Raiser", price: 2694151, left: 1, last: 1000, gone: 40000 }], a = (at, x) => [Object.assign({ id: "4151", acct: "Hal Raiser", buy: false, qty: 1, price: 2784001, start: at, at }, x)];
  assert.equal(T.settledByAdds(v, a(40000)).length, 0); assert.equal(T.settledByAdds(v, a(43000)).length, 1);
});

test("Dec 26: Done logs a trade, which gives way to RuneLite's or a screenshot's", () => {
  const A = "Hal Raiser", line = (x, k) => ({ v: 1, type: "manual", op: "add", mid: "done" + (k || 1), t: 5000e3, trade: Object.assign({ id: "5", buy: false, qty: 100, price: 50, t: 5000, acct: A, done: true, asked: 100, start: 1000, est: false }, x) });
  const run = (real, lines) => T.dropShotDupes(T.allTrades(real, [], null, lines).offers, new Set()).map((o) => [o.uuid, o.qty]);
  const rl = (x) => Object.assign({ uuid: "r", id: "5", acct: A, buy: false, qty: 100, asked: 100, price: 50, start: 1000, at: 4000, closed: true, state: "SOLD" }, x);
  assert.deepEqual(run([], [line()]), [["man-done1", 100]]);
  assert.deepEqual(run([rl()], [line()]), [["r", 100]]);
  assert.deepEqual(run([rl({ price: 53 })], [line()]), [["r", 100]]);                          // sold for more than asked
  assert.deepEqual(run([rl({ qty: 30, closed: false })], [line()]), [["r", 30], ["man-done1", 70]]);   // it saw only part
  assert.deepEqual(run([rl({ qty: 35, closed: true })], [line({ qty: 40, est: true })]), [["r", 35]]);   // the real amount wins
  assert.equal(run([rl({ acct: "Flipping Hal" })], [line()]).length, 2);
  assert.equal(run([rl({ start: 100, at: 200 })], [line()]).length, 2);                         // an earlier offer
  assert.deepEqual(run([rl({ qty: 30, closed: false, start: 1000, at: 2000 })], [line({ start: 9000, t: 9500 })]), [["r", 30], ["man-done1", 70]]);   // logged in again since
  assert.equal(run([rl()], [line(), line({ start: 5100, t: 6000 }, 2)]).length, 2);             // one record settles one
  const shot = { v: 1, type: "manual", op: "add", mid: "shotx-1-a", t: 7000e3, trade: { id: "5", buy: false, qty: 100, price: 50, t: 7000, acct: A, shot: true } };
  assert.deepEqual(run([], [line(), shot]), [["man-shotx-1-a", 100]]);
  const added = T.allTrades([], [], null, [line()]).offers;
  assert.ok(T.matchRow({ id: "5", side: "sell", qty: 100, each: 50 }, added, 8000).dup);        // already in the log
  const f = T.flipsOf(T.allTrades([], [], null, [line({ buy: true, price: 40, t: 900, start: 500 }, 2), line()]).offers, (p) => p);
  assert.deepEqual(f.map((x) => [x.qty, x.profit]), [[100, 1000]]);
  assert.equal(T.allTrades([], [], null, [line(), { v: 1, type: "manual", op: "remove", mid: "done1", t: 5001e3 }]).offers.length, 0);
});

test("Dec 26: a History row corrects a part fill logged by Done", () => {
  const A = "Flipping Hal", add = (mid, tr, t) => ({ v: 1, type: "manual", op: "add", mid, t: t * 1000, trade: Object.assign({ id: "211", buy: true, acct: A, t }, tr) });
  const done = add("done1", { qty: 558, price: 2702, done: true, asked: 974, start: 1000, est: false }, 5000);
  const run = (...rows) => T.dropShotDupes(T.allTrades([], [], null, [done, ...rows]).offers, new Set()).map((o) => [o.uuid, o.qty, o.price]);
  const row = (qty, price, k) => add("shotx-" + (k || 1) + "-a", { qty, price, shot: true }, 7000);
  assert.deepEqual(run(row(563, 2702)), [["man-shotx-1-a", 563, 2702]]);
  assert.deepEqual(run(row(563, 2698)), [["man-shotx-1-a", 563, 2698]]);       // bought a little under the bid
  assert.equal(run(row(416, 2650)).length, 2);                                  // the rest, bid again at another price
  assert.equal(run(row(563, 2702), row(411, 2702, 2)).length, 2);               // two rows: the nearer one replaces it
  const saved = T.allTrades([], [], null, [done]).offers;
  assert.ok(!T.matchRow({ id: "211", side: "buy", qty: 563, each: 2702 }, saved, 8000).dup);   // so the reader offers the row
});

test("Dec 26: itemMatch: Coal isn't a Casket, and a dose is told by its price", () => {
  const map = {}, latest = {}; [["Coal", 289, 292], ["Casket", 250, 1000], ["Coif", 400, 500], ["Prayer potion(1)", 2400, 3397], ["Prayer potion(3)", 9000, 10400], ["Prayer potion(4)", 13370, 13850], ["Black mask", 1390000, 1480000],
    ["Black mask (10)", 1440000, 1550000], ["Amulet of glory", 19356, 21976], ["Amulet of glory(4)", 20000, 22548], ["Varrock teleport (tablet)", 931, 950], ["Gold ore", 350, 380], ["Zombie axe", 1000000, 1100000]].forEach(([n, low, high], i) => { map[i + 1] = { n }; latest[i + 1] = { low, high }; });
  const items = T.matchIndex(map), m = (t, p, k) => { const r = T.itemMatch(t, p, items, latest, k || null); return r && r.n + (r.sure ? "" : "?"); };
  for (const t of ["Coal", "Cosl", "Casl", "Coel", "Caal"]) assert.equal(m(t, 276), "Coal", t);
  assert.equal(m("Casket", 276), "Casket");
  for (const t of ["Prayer potion(l)", "Prayer potion", "Preyer potian(y", "Prayer potion(4)"]) assert.equal(m(t, 13413), "Prayer potion(4)", t);
  assert.equal(m("Prayer potion(3)", 9900), "Prayer potion(3)");
  assert.equal(m("Black mask (1@)", 1450000), "Black mask (10)"); assert.equal(m("Black mask", 1450000), "Black mask");
  assert.equal(m("Varrock teleport", 950), "Varrock teleport (tablet)"); assert.equal(m("Gald are", 344), "Gold ore"); assert.equal(m("xqzw", 5), null);
});
test("Dec 26: a part-filled buy is the bag's stack of about that size", () => {
  const s = { side: "buy", asked: 974, fill: 0.5764, name: "Grimy avantoe", bag: [225, 563] };
  assert.equal(T.fillOf(s, []), 563); assert.equal(T.fillOf(Object.assign({}, s, { side: "sell" }), []), 561); assert.equal(T.fillOf(Object.assign({}, s, { bag: [225] }), []), 561);
});

test("Dec 26: Done twice on one offer counts once (Coal, 5,996 at 276)", () => {
  const A = "Flipping Hal", d = (mid, qty, start, t) => ({ v: 1, type: "manual", op: "add", mid, t: t * 1000, trade: { id: "453", buy: true, qty, price: 276, t, acct: A, done: true, asked: 5996, start, est: qty < 5996 } });
  const rl = { uuid: "r", id: "453", acct: A, buy: true, qty: 1206, asked: 5996, price: 276, start: 1000, at: 1500, closed: false, state: "BUYING" };
  const sum = (lines) => T.dropShotDupes(T.allTrades([rl], [], null, lines).offers, new Set()).reduce((n, o) => n + o.qty, 0);
  assert.equal(sum([d("a", 5996, 1000, 7000), d("b", 1206, 1000, 12000)]), 5996);
  assert.equal(sum([d("a", 5996, 1000, 7000), d("b", 5996, 9000, 12000)]), 5996 * 2);   // bid again later: another one
  const row = { v: 1, type: "manual", op: "add", mid: "shotq-1-a", t: 12500e3, trade: { id: "453", buy: true, qty: 5996, price: 276, t: 12500, acct: A, shot: true } };
  assert.equal(sum([d("a", 5996, 1000, 7000), d("b", 1206, 1000, 12000), row]), 5996);
});

test("Dec 27: a Done trade gives way to a History row at its price with another amount", () => {
  const o = (x) => Object.assign({ id: "892", buy: true, price: 100, acct: "Flipping Hal", manual: true, closed: true }, x);
  const done = o({ qty: 11000, asked: 11000, start: 1000, at: 8000, done: true, est: false }), row = o({ qty: 2003, asked: 2003, start: 18000, at: 18000, fromShot: true });
  assert.deepEqual(T.settleDone([done, row]).map((x) => x.qty), [2003]);
  assert.equal(T.settleDone([done, Object.assign({}, row, { price: 104 })]).length, 2);      // another price: another trade
  assert.equal(T.settleDone([done, Object.assign({}, row, { at: 200, start: 200 })]).length, 2);   // from before the offer
  const d2 = o({ qty: 500, asked: 500, start: 8100, at: 9000, done: true, est: false }), r2 = Object.assign({}, row, { qty: 500, asked: 500 });
  assert.deepEqual(T.settleDone([done, d2, r2]).map((x) => x.qty).sort(), [11000, 500]);      // the row goes to the one it matches exactly
});

test("Dec 27: unmatched items: part-sold listings, old sales, black masks, moved stock", () => {
  const D = 86400, now = 20 * D, A = "Flipping Hal", o = (x) => Object.assign({ uuid: "u" + Math.random(), id: "5", acct: A, closed: true, asked: x.qty, start: x.at }, x);
  const buy = o({ buy: true, qty: 91, price: 67909, at: now - 9000 }), open = { id: "5", acct: A, buy: false, qty: 55, asked: 91, price: 68710, start: now - 8000, fromShot: true };
  assert.deepEqual(T.unlistedOf([buy], [open], now, 48), []);
  assert.deepEqual(T.unlistedOf([buy, o({ buy: false, qty: 20, asked: 91, price: 68710, at: now - 7000, closed: false })], [open], now, 48), []);
  // a screenshot buy doesn't fill a sale from days before
  const old = o({ buy: false, qty: 1990, price: 583, at: now - 4 * D }), b2 = o({ buy: true, qty: 2361, price: 703, at: now - 100, fromShot: true }), s2 = o({ buy: false, qty: 2361, price: 805, at: now - 98, fromShot: true });
  assert.deepEqual(T.soldNoBuy([old, b2, s2], now, 48), []);
  // the buys nearest before the sale go first, a screenshot's by its time
  const l = T.unlistedOf([o({ buy: true, qty: 240, price: 2528, at: now - 60 * 3600, fromShot: true }), o({ buy: true, qty: 204, price: 2833, at: now - 9 * 3600, fromShot: true }), o({ buy: false, qty: 204, price: 3576, at: now - 6 * 3600 })], [], now, 72);
  assert.deepEqual(l.map((x) => [x.qty, x.cost]), [[240, 2528]]);
  const m = [o({ id: "8901", buy: true, qty: 2, price: 1391732, at: now - 9000 }), o({ id: "8921", buy: false, qty: 2, price: 1468904, at: now - 8000 })];
  assert.deepEqual(T.unlistedOf(m, [], now, 48), []); assert.equal(T.matchedSales(m)[0].profit, 154344);
  const c = { id: "5974", qty: 150, acct: A, at: 100 }, d = { id: "5974", qty: 150, acct: "Hal Raiser", at: 200 };
  assert.equal(T.movedPairs([c], [d]).length, 1); assert.equal(T.movedPairs([c], [Object.assign({}, d, { qty: 149 })]).length, 1); assert.equal(T.movedPairs([c], [Object.assign({}, d, { qty: 140 })]).length, 0); assert.equal(T.movedPairs([c], [Object.assign({}, d, { qty: 151 })]).length, 0); assert.equal(T.movedPairs([Object.assign({}, c, { at: 300 })], [d]).length, 0);
});

test("Dec 27: two devices saving different accounts keep each other's changes", () => {
  const base = T.mixAccounts([{ value: { A: "1", B: "1" }, t: 10 }, { value: { A: "0", B: "0", C: "9" }, t: 5 }]); assert.deepEqual([base.A, base.B, base.C], ["1", "1", undefined]);
  const one = T.stampAccounts({ A: "2", B: "1" }, base, 20), two = T.stampAccounts({ A: "1", B: "3" }, base, 30), mix = T.mixAccounts([{ value: one, t: 20 }, { value: two, t: 30 }, { value: { A: "1", B: "1" }, t: 10 }]);
  assert.deepEqual([mix.A, mix.B], ["2", "3"]);
  const gone = T.stampAccounts({ B: "3" }, mix, 40); assert.equal("A" in T.mixAccounts([{ value: gone, t: 40 }, { value: one, t: 20 }]), false);
});

test("Dec 27: a small offer's progress on a screenshot isn't taken for the bar's imprecision", () => {
  assert.equal(T.sameFill(1, 0, 3), false); assert.equal(T.sameFill(2, 1, 3), false); assert.equal(T.sameFill(5, 0, 600), false); assert.equal(T.sameFill(2, 2, 7), true);
  assert.equal(T.sameFill(325, 320, 600), true); assert.equal(T.sameFill(340, 320, 600), false);
});

test("Dec 28: a Done trade missing from the History saved after it is dropped", () => {
  const A = "Flipping Hal", o = (x) => Object.assign({ acct: A, closed: true, manual: true, asked: x.qty, start: x.at }, x), P = { fromShot: true };
  const old = o({ id: "1", buy: true, qty: 10, price: 100, at: 1e6, ...P }), nw = o({ id: "2", buy: false, qty: 4, price: 50, at: 1.05e6, ...P });
  const yes = o({ id: "3", buy: true, qty: 7, price: 60, at: 1.02e6, start: 1.01e6, done: true }), no = o({ id: "4", buy: true, qty: 1561, price: 635, at: 1.02e6, start: 1.01e6, done: true });
  const h = (rows, x) => T.applyEdits([Object.assign({ type: "manual", op: "history", t: 1, acct: A, to: 1.05e6, rows }, x)]).histories, R = [[0, "2", 4, 50], [1, "3", 7, 60], [1, "1", 10, 100]], ids = (l) => l.map((x) => x.id).join("");
  assert.equal(ids(T.dropUnseen([old, yes, no, nw], h(R))), "132");
  assert.equal(ids(T.dropUnseen([old, yes, no, nw], h(R.concat([[1, "4", 0, 0]])))), "1342");    // a row of it that wasn't read
  assert.equal(ids(T.dropUnseen([old, yes, Object.assign({}, no, { start: 0.9e6 }), nw], h(R))), "1342");   // placed before the oldest row
  assert.equal(ids(T.dropUnseen([old, yes, no, nw], h(R, { acct: "Hals Angel" }))), "1342");
  const more = [5, 6, 7].map((i) => o({ id: String(i), buy: true, qty: 1, price: 9, at: 1.03e6, ...P }));
  assert.equal(T.dropUnseen([old, yes, no, nw, ...more], h(R)).length, 7);                          // a page left out
});

test("Dec 28: a Done sale the History shows at another price, or in parts, gives way to it", () => {
  const A = "Hals Angel", o = (x) => Object.assign({ acct: A, closed: true, manual: true, asked: x.qty, start: x.at }, x);
  const seen = o({ id: "9", buy: false, qty: 403, price: 1872, at: 1000, start: 500, done: true }), soul = o({ id: "566", buy: false, qty: 441, price: 291, at: 3000, start: 2000, done: true }), snap = o({ id: "3051", buy: false, qty: 320, price: 12152, at: 3100, start: 400, done: true });
  const p = (id, qty, price, i) => o({ id, buy: false, qty, price, at: 5000 - i, fromShot: true }), P = [p("566", 441, 279, 1), p("3051", 59, 12150, 2), p("3051", 261, 12183, 3)];
  const h = (rows) => [{ acct: A, to: 5000, rows }], R = [[0, "566", 441, 279], [0, "3051", 59, 12150], [0, "3051", 261, 12183], [0, "9", 403, 1872]];
  assert.deepEqual(T.dropUnseen([seen, soul, snap, ...P], h(R)), [seen, ...P]);
  // a second sale of the item that has its own row stays, and one whose only row belongs to an earlier trade isn't taken for it
  const own = o({ id: "566", buy: false, qty: 100, price: 285, at: 3500, start: 3200, done: true });
  assert.deepEqual(T.dropUnseen([seen, soul, own, P[0]], h([R[0], [0, "566", 100, 285], R[3]])), [seen, own, P[0]]);
});

test("Dec 28: what the stock in a listing cost", () => {
  const o = (x) => Object.assign({ id: "5", closed: true, asked: x.qty, start: x.at, uuid: "u" + Math.random() }, x), L = { id: "5", buy: false, qty: 30, asked: 100, price: 60, start: 500 };
  const old = o({ buy: true, qty: 80, price: 10, at: 100 }), mid = o({ buy: true, qty: 50, price: 20, at: 200 }), sold = o({ buy: false, qty: 50, price: 25, at: 300 }), nw = o({ buy: true, qty: 100, price: 50, at: 400 });
  assert.equal(T.listingCost([old, mid, sold, nw], L, 1000), 50);
  assert.equal(T.listingCost([old, mid, sold, nw, o({ buy: false, qty: 30, asked: 100, price: 60, at: 600 })], L, 1000), 50);   // its own sales so far
  assert.equal(T.listingCost([nw, o({ buy: false, qty: 100, price: 60, at: 450 })], L, 1000), null);                               // sold already
  assert.equal(T.listingCost([o({ buy: true, qty: 40, price: 50, at: 400 })], L, 1000), null);
  assert.equal(T.listingCost([o({ buy: true, qty: 60, price: 50, at: 400 }), old], L, 1000), 34);
});

test("sideDoubt: a History row that is a known trade the other way round is marked to check", () => {
  const T = require("../tools/trades.js"), at = 1798499948, buy = { id: "5300", buy: true, qty: 105, price: 70601, at: at - 300 }, x = { side: "sell", id: "5300", qty: 105, each: 70601 };
  assert.equal(T.sideDoubt(x, [x], [buy], at), true);
  assert.equal(T.sideDoubt(Object.assign({}, x, { each: 72108 }), [x], [buy], at), false);   // sold at another price
  assert.equal(T.sideDoubt(Object.assign({}, x, { qty: 100 }), [], [buy], at), false);
  assert.equal(T.sideDoubt(x, [x], [Object.assign({}, buy, { at: at - 4 * 86400 })], at), false);
  assert.equal(T.sideDoubt(x, [x, Object.assign({}, x, { side: "buy" })], [buy], at), false);   // the buy is in the screenshot too: really sold at cost
});

test("slotKnown: the board's own offer in a slot when side, size and shown price agree", () => {
  const T = require("../tools/trades.js"), A = "Flipping Hal", open = [{ id: "11840", acct: A, slot: 3, buy: true, asked: 2, price: 1135821 }];
  const sl = { slot: 3, side: "buy", asked: 2, price: 1100000, approx: true };
  assert.equal(T.slotKnown(sl, open, A).id, "11840");
  assert.equal(T.slotKnown(Object.assign({}, sl, { price: 1200000 }), open, A), null);
  assert.equal(T.slotKnown(Object.assign({}, sl, { asked: 3 }), open, A), null);
  assert.equal(T.slotKnown(Object.assign({}, sl, { side: "sell" }), open, A), null);
  assert.equal(T.slotKnown(Object.assign({}, sl, { slot: 2 }), open, A), null);
  assert.equal(T.slotKnown(sl, open, "Hals Angel"), null);
  assert.equal(T.slotKnown({ slot: 3, side: "buy", asked: 2, price: 1135821, approx: false }, open, A).id, "11840");
});

test("Dec 29: a sale takes the most recent buy, not old stock never seen sold", () => {
  const T = require("../tools/trades.js"), d = 86400, o = (uuid, buy, qty, price, t) => ({ uuid, id: "11840", acct: "A", buy, qty, asked: qty, price, start: t, at: t });
  // the real Dragon boots: one of 23 December was never seen sold; 2 and 1 bought and 3 sold on the 29th
  const all = [o("old", true, 1, 827465, 1 * d), o("b1", true, 1, 1090289, 7 * d), o("b2", true, 2, 1090482, 7 * d + 60), o("s", false, 3, 1129125, 7 * d + 120)];
  const f = T.flipsOf(all, (p) => p);
  assert.deepEqual(f.map((x) => x.buyUuid).sort(), ["b1", "b2"]);
  assert.equal(f.reduce((s, x) => s + x.profit, 0), 116122);
  // sold in parts, the newest goes first and the rest of it next
  const g = T.flipsOf([o("a", true, 5, 100, 1), o("b", true, 5, 200, 2), o("s1", false, 3, 210, 3), o("s2", false, 4, 210, 4)], (p) => p);
  assert.deepEqual(g.map((x) => [x.saleUuid, x.buyUuid, x.qty]), [["s1", "b", 3], ["s2", "b", 2], ["s2", "a", 2]]);
});
