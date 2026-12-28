// Unit tests for the ranking core. Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");

const NOW = 1_800_000_000 - (1_800_000_000 % 300);  // a 5-minute boundary

// Synthetic market: every 5-minute block over 4h and hourly block over 24h, flat prices unless a function is given.
function market(items, opts = {}) {
  const map = {}, latest = {}, five = new Map(), hour = new Map();
  for (const [id, it] of Object.entries(items)) {
    map[id] = { n: it.name || "Item " + id, l: it.limit ?? 1000, m: 0, d: it.doses ? 1 : 0, ha: it.ha || 0 };
    latest[id] = { high: it.high, highTime: NOW - 60, low: it.low, lowTime: NOW - 60 };
  }
  for (let k = 0; k < 48; k++) {
    const ts = NOW - 300 - k * 300, blk = {};
    for (const [id, it] of Object.entries(items)) {
      const lo = typeof it.blockLow === "function" ? it.blockLow(k) : it.low, hi = typeof it.blockHigh === "function" ? it.blockHigh(k) : it.high;
      blk[id] = { avgLowPrice: lo, lowPriceVolume: it.vol ?? 100, avgHighPrice: hi, highPriceVolume: it.vol ?? 100 };
    }
    five.set(ts, blk);
  }
  for (let k = 0; k < 24; k++) {
    const ts = NOW - 3600 - k * 3600 - (NOW % 3600), blk = {};
    for (const [id, it] of Object.entries(items)) {
      const lo = typeof it.hourLow === "function" ? it.hourLow(k) : it.low, hi = typeof it.hourHigh === "function" ? it.hourHigh(k) : it.high;
      blk[id] = { avgLowPrice: lo, lowPriceVolume: (it.vol ?? 100) * 12, avgHighPrice: hi, highPriceVolume: (it.vol ?? 100) * 12 };
    }
    hour.set(ts, blk);
  }
  return { world: opts.world || "hc", map, latest, five, hour, main24: {}, series: {}, sets: null, exempt: opts.exempt || new Set(), locks: [] };
}
const SETTINGS = { cash: 1e6, slots: 4, share: 30, maxFill: 4, minQty: 1, minVol: 5, minGp: 0, f2p: false, now: NOW };

test("fractionalRanks: tied values share one rank", () => {
  const vals = [{ r: "a", v: 1 }, { r: "b", v: 5 }, { r: "c", v: 5 }, { r: "d", v: 5 }, { r: "e", v: 9 }];
  const out = Core.fractionalRanks(vals);
  assert.equal(out.get("b"), out.get("c"));
  assert.equal(out.get("c"), out.get("d"));
  assert.equal(out.get("b"), 0.5);
  assert.equal(out.get("a"), 0);
  assert.equal(out.get("e"), 1);
});

test("fractionalRanks: a single value ranks 0.5 (no divide by zero)", () => {
  assert.equal(Core.fractionalRanks([{ r: "x", v: 3 }]).get("x"), 0.5);
});

test("walk: a need inside the first block returns that block's price", () => {
  assert.equal(Core.walk([[10, 100], [12, 100]], 50, true), 10);
});

test("walk: interpolates inside the crossing block", () => {
  // 100 at 10, then 100 at 20: need 150 is halfway into the second block -> 15
  assert.equal(Core.walk([[10, 100], [20, 100]], 150, true), 15);
  assert.equal(Core.walk([[10, 100], [20, 100]], 150, false), 15);
});

test("offer prices step 1 gp at 100 gp and above, and the margin is measured after the step", () => {
  const S = market({ 1: { low: 1000, high: 1100 } });
  const E = Core.engine(S, SETTINGS);
  E.analyse();
  const r = E.all[1];
  assert.equal(r.buy, 1001);
  assert.equal(r.sell, 1099);
  assert.equal(r.margin, 1099 - 1001);
});

test("no queue step under 100 gp", () => {
  const E = Core.engine(market({ 1: { low: 20, high: 30, vol: 2000 } }), SETTINGS);
  E.analyse();
  assert.equal(E.all[1].buy, 20);
  assert.equal(E.all[1].sell, 30);
});

test("main game tax: 2% rounded down, none for exempt items, none on Hardcore", () => {
  const items = { 1: { low: 1000, high: 1100 } };
  const hc = Core.engine(market(items), SETTINGS);
  const main = Core.engine(market(items, { world: "main" }), SETTINGS);
  const exempt = Core.engine(market(items, { world: "main", exempt: new Set(["1"]) }), SETTINGS);
  assert.equal(hc.tax(1099, 1), 0);
  assert.equal(main.tax(1099, 1), 21);
  assert.equal(main.tax(49, 1), 0);
  assert.equal(exempt.tax(1099, 1), 0);
  assert.equal(main.tax(1e9, 1), 5e6);
});

test("bond conversion fee is 10% of ref", () => {
  const E = Core.engine(market({ 1: { low: 1000, high: 1100 } }), SETTINGS);
  assert.equal(E.fee("13190", 1000), 100);
  assert.equal(E.fee("1", 1000), 0);
});

test("every weight 0: no scores and a flag for the page", () => {
  const weights = {}; Core.FACTORS.forEach(([k]) => weights[k] = 0);
  const E = Core.engine(market({ 1: { low: 1000, high: 1100 }, 2: { low: 500, high: 560 } }), Object.assign({}, SETTINGS, { weights }));
  const rows = E.analyse();
  assert.ok(E.noWeights);
  for (const r of rows) assert.equal(r.score, 0);
});

test("identical items get identical scores", () => {
  const E = Core.engine(market({ 1: { low: 1000, high: 1100 }, 2: { low: 1000, high: 1100 }, 3: { low: 500, high: 520 } }), SETTINGS);
  E.analyse();
  assert.equal(E.all[1].score, E.all[2].score);
});

test("24h trend uses only hours in which both sides traded", () => {
  // hourly lows rise steadily but the newest 4 hours have no instant-buys; those one-sided hours must be ignored
  const S = market({ 1: { low: 1000, high: 1100, hourLow: (k) => 1000 + (23 - k) * 10 } });
  for (const [ts, blk] of S.hour) { const k = Math.round((S.hour.keys().next().value - ts) / 3600); if (k < 4) { blk[1].avgHighPrice = null; blk[1].highPriceVolume = 0; } }
  const E = Core.engine(S, SETTINGS);
  E.analyse();
  const r = E.all[1];
  // 20 two-sided hours remain; the trend must come from them, so it's positive and finite
  assert.ok(r.trend > 0 && isFinite(r.trend));
});

test("sell spike is tagged and kept out of picks, but its score is not halved", () => {
  // item 1: hourly instant-buys sit at 1100 with small noise, but the 4h blocks trade at 1300 -> limit sell far above
  // the 24h median + 2 sd
  const S = market({
    1: { low: 1000, high: 1300, hourHigh: (k) => 1100 + (k % 2), name: "Spiky" },
    2: { low: 1000, high: 1100, name: "Calm" }
  });
  // the spike check (9) is off for Hardcore since Dec 16; this tests the check itself
  const E = Core.engine(S, Object.assign({}, SETTINGS, { maxFill: 48, skipChecks: [] }));
  E.analyse();
  const spiky = E.all[1];
  assert.ok(spiky.spike, "expected a sell spike");
  const plan = E.makePlan();
  assert.ok(!plan.picks.some((p) => String(p.id) === "1"), "a spike must not be picked");
  // score equals the plain weighted average of its ranks (no halving)
  let sum = 0, tot = 0; for (const [k, , w] of Core.FACTORS) { sum += w * spiky["f_" + k]; tot += w; }
  if (spiky.ok) assert.ok(Math.abs(spiky.score - sum / tot * 100) < 1e-9);
});

test("theilSen: the median pairwise slope ignores one wild point", () => {
  const pts = [[0, 0], [1, 1], [2, 2], [3, 30], [4, 4], [5, 5]];
  assert.equal(Core.theilSen(pts), 1);
});

test("a steady 24h fall that eats over half the margin fails check 13", () => {
  // 2% an hour lower each hour, flat over the last 4h of 5-minute blocks
  const S = market({ 1: { low: 1000, high: 1050, hourLow: (k) => Math.round(1000 * 1.02 ** k), hourHigh: (k) => Math.round(1050 * 1.02 ** k) } });
  const E = Core.engine(S, Object.assign({}, SETTINGS, { skipChecks: [] })); E.analyse(); const r = E.all[1];   // check 13 itself (off for Hardcore since Dec 16)
  assert.ok(r.slope < -0.015, "slope " + r.slope);
  assert.ok(r.drift > 0.5 * r.margin);
  assert.ok(r.failed.includes(13));
  assert.equal(r.adjMargin, r.margin - r.drift);
});

test("a flat item with hour-to-hour noise has no drift; a rising one adds nothing", () => {
  const S = market({ 1: { low: 1000, high: 1050, hourLow: (k) => 1000 + (k % 2 ? 15 : -15) + (k % 3) * 4, hourHigh: (k) => 1050 + (k % 2 ? 15 : -15) },
    2: { low: 1000, high: 1050, hourLow: (k) => Math.round(1000 * 0.99 ** k), hourHigh: (k) => Math.round(1050 * 0.99 ** k) } });
  const E = Core.engine(S, SETTINGS); E.analyse();
  for (const id of [1, 2]) { const r = E.all[id]; assert.equal(r.drift, 0); assert.ok(!r.failed.includes(13)); assert.equal(r.adjMargin, r.margin); assert.equal(r.p4h, r.fillQ * r.evMargin); }
});

test("unsold listings step down every 2h: tax makes that cost more on the main game", () => {
  // buyers pay 1100 in only 1 of every 6 five-minute blocks, 1050 otherwise; same market on main and Hardcore
  const it = { low: 1000, high: 1100, limit: 50, blockHigh: (k) => k % 6 ? 1050 : 1100 };
  const M = Core.engine(market({ 1: it }, { world: "main" }), SETTINGS); M.analyse();
  const H = Core.engine(market({ 1: it }), SETTINGS); H.analyse();
  const m = M.all[1], h = H.all[1];
  assert.ok(m.pSell > 0 && m.pSell < 1);
  assert.ok(m.exitIfNot < h.exitIfNot);                       // tax on every step down
  assert.ok(h.exitIfNot <= h.sell && h.exitIfNot >= 1000);    // between the list and the sellers' price
  const ev = m.pSell * m.adjMargin + (1 - m.pSell) * (m.exitIfNot - m.conv - m.buy - m.drift);
  assert.ok(Math.abs(m.evMargin - ev) < 1e-9);
  assert.equal(m.p4h, m.fillQ * m.evMargin);
});


test("not filling: each bump moves the bid a quarter of the way to the buyers' price; four take the margin away", () => {
  const items = { 1: { low: 1000, high: 1100, limit: 50 } };
  const base = Core.engine(market(items), SETTINGS); base.analyse(); const b0 = base.all[1];
  const one = Core.engine(market(items), Object.assign({}, SETTINGS, { bumps: { 1: 1 } })); one.analyse(); const b1 = one.all[1];
  assert.equal(b1.buy, Math.round(b0.buy + 0.25 * (b1.curHi - b0.buy)));
  assert.ok(b1.margin < b0.margin);
  const four = Core.engine(market(items), Object.assign({}, SETTINGS, { bumps: { 1: 4 } })); four.analyse();
  assert.equal(four.all[1].ok, false);
  assert.ok(four.all[1].failed.includes(6));
});

test("the bid never reaches what sellers are asking right now", () => {
  const S = market({ 1: { low: 1000, high: 1100, limit: 50 } });
  S.latest[1].high = 1003;   // a seller just listed at 1003: anything bid at or above fills at 1003 at once
  const E = Core.engine(S, SETTINGS); E.analyse();
  assert.ok(E.all[1].buy <= 1002);
});

test("25% limit of cash plus what is in the GE (capBase), never less than of cash", () => {
  const Core = require("../core.js"), fs = require("fs"), path = require("path"), zlib = require("zlib");
  const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "snapshot-hc.json.gz"))).toString());
  const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  const run = (o) => { const E = Core.engine({ world: "hc", map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
    sets: s.sets, exempt: new Set(s.exempt), locks: [] }, Object.assign({}, s.settings, { cash: 1e6, slots: 2 }, o)); E.analyse(); return E.makePlan().picks; };
  const maxCost = (picks) => Math.max(...picks.map((p) => p.Q * p.buy));
  const base = run({}), wide = run({ capBase: 4e6 });
  assert.ok(base.length && maxCost(base) <= 0.25e6 + 1e-6, "cash only: " + maxCost(base));
  assert.ok(maxCost(wide) <= 1e6 + 1e-6 && maxCost(wide) >= maxCost(base), "cash + GE: " + maxCost(wide));
  assert.ok(maxCost(run({ capBase: 1 })) <= 0.25e6 + 1e-6);   // a smaller base never lowers the limit below 25% of cash
});

test("over 4 hours an item can be sized beyond its buy limit, once per 4 hours started", () => {
  const Core = require("../core.js"), fs = require("fs"), path = require("path"), zlib = require("zlib");
  const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "snapshot-hc.json.gz"))).toString());
  const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  const rows = (maxFill) => { const E = Core.engine({ world: "hc", map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
    sets: s.sets, exempt: new Set(s.exempt), locks: [] }, Object.assign({}, s.settings, { cash: 1e9, slots: 1, maxFill })); return E.analyse(); };
  const at4 = rows(4), at8 = rows(8), at10 = rows(10);
  assert.ok(at4.every((r) => !r.limit || r.Q <= r.limit), "4h: within the limit");
  assert.ok(at8.every((r) => !r.limit || r.Q <= 2 * r.limit), "8h: up to 2x");
  assert.ok(at10.every((r) => !r.limit || r.Q <= 3 * r.limit), "10h: up to 3x");
  assert.ok(at8.some((r) => r.limit && r.Q > r.limit), "8h: some item sized past its limit");
});

test("items with an open offer (locks) are not suggested again", () => {
  const Core = require("../core.js"), fs = require("fs"), path = require("path"), zlib = require("zlib");
  const s = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "snapshot-hc.json.gz"))).toString());
  const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  const run = (locks) => { const E = Core.engine({ world: "hc", map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
    sets: s.sets, exempt: new Set(s.exempt), locks }, Object.assign({}, s.settings, { cash: 1e6, slots: 2 })); E.analyse(); return E.makePlan().picks.map((p) => String(p.id)); };
  const first = run([]);
  assert.ok(first.length);
  assert.ok(!run([first[0]]).includes(first[0]));
});

test("Hardcore weights follow the next check (Dec 10)", () => {
  const C = require("../core.js");
  assert.equal(C.weightGap("hc", 0.5), 30); assert.equal(C.weightGap("hc", 1), 60); assert.equal(C.weightGap("hc", 2), 120);
  assert.equal(C.weightGap("hc", 4), 240); assert.equal(C.weightGap("hc", 8), 480); assert.equal(C.weightGap("hc", 10), 480);
  assert.equal(C.weightGap("main", 1), null);
  // Dec 16: 30 min, 1 hour and 2 hours use the weights fitted on the 5-minute table
  for (const h of [0.5, 1, 2]) { const w = C.defaultWeights("hc", h); assert.equal(w.liq, 40); assert.equal(w.steady, 35); assert.equal(w.roi, 0); assert.equal(w.alch, 0); assert.equal(w.sellTight, 0); }
  assert.equal(C.defaultWeights("hc", 4).profit, 30);
  assert.equal(C.defaultWeights("hc", 8).profit, 0); assert.equal(C.defaultWeights("main", 1).profit, 0);
});

test("makePlan(ov): one account's cash, slots and extra locks", () => {
  const S = market({ 1: { low: 1000, high: 1100, name: "A" }, 2: { low: 2000, high: 2200, name: "B" }, 3: { low: 500, high: 560, name: "C" } });
  const E = Core.engine(S, Object.assign({}, SETTINGS, { maxFill: 48 }));
  E.analyse();
  const full = E.makePlan().picks;
  const one = E.makePlan({ cash: 50000, slots: 1, capBase: 50000, locks: full.length ? [String(full[0].id)] : [] }).picks;
  assert.ok(one.length <= 1);
  assert.ok(one.reduce((s, p) => s + p.Q * p.buy, 0) <= 50000);
  if (full.length) assert.ok(!one.some((p) => String(p.id) === String(full[0].id)), "a locked item is not picked");
});

test("Dec 18: 8 and 10 hours use crash 40, steadiness 20, cheap vs history 10 and nothing else", () => {
  for (const h of [8, 10]) {
    const w = Core.defaultWeights("hc", h), on = Object.fromEntries(Object.entries(w).filter(([, v]) => v));
    assert.deepEqual(on, { cheap: 10, steady: 20, crash: 40 });
  }
  assert.equal(Core.defaultWeights("hc", 4).profit, 30);
});

test("Dec 23: accounts with 12m or more use their own weights at checks of 2 hours or less", () => {
  for (const h of [0.5, 1, 2]) { const w = Core.bankWeights("hc", h, 12e6), d = Core.defaultWeights("hc", h);
    assert.equal(w.profit, 0); assert.equal(w.persist, 20); for (const k of Object.keys(d)) if (k !== "profit" && k !== "persist") assert.equal(w[k], d[k]);
    assert.equal(Core.bankWeights("hc", h, 11.9e6), null); }
  assert.equal(Core.bankWeights("hc", 4, 40e6), null); assert.equal(Core.bankWeights("hc", 8, 40e6), null); assert.equal(Core.bankWeights("main", 1, 40e6), null);
  const E = Core.engine(market({ 1: { low: 1000, high: 1100, name: "A" }, 2: { low: 2000, high: 2200, name: "B" }, 3: { low: 500, high: 560, name: "C" } }), Object.assign({}, SETTINGS, { maxFill: 48 }));
  const rows = E.analyse(), w = Core.defaultWeights("hc", 1);
  assert.ok(Array.isArray(E.makePlan({ cash: 1e6, slots: 2, capBase: 1e6, items: true, weights: Core.bankWeights("hc", 1, 20e6) }).picks));
  for (const r of rows) { const s = Core.scoreWith(r, w); assert.ok(s >= 0 && s <= 100); }
});

test("Dec 27: a short dip doesn't hold the list price under what buyers have paid for the last half hour (Prayer potion(4))", () => {
  const hi = (k) => k < 7 ? 13400 : k < 10 ? 12508 : 13000, S = market({ 1: { low: 12600, high: 13400, blockHigh: hi, vol: 100, limit: 2000 } });
  const sell = (o) => { const E = Core.engine(S, Object.assign({}, SETTINGS, o)); E.analyse(); return E.all[1].sell; };
  assert.ok(sell({ recentHi: 0 }) < 13200); assert.ok(sell({}) > sell({ recentHi: 0 }) + 100);
  const F = market({ 1: { low: 12600, high: 12900, blockHigh: (k) => k < 7 ? 12900 : 13400, vol: 100, limit: 2000 } });   // falling: as before
  const f = (o) => { const E = Core.engine(F, Object.assign({}, SETTINGS, o)); E.analyse(); return E.all[1].sell; }; assert.equal(f({}), f({ recentHi: 0 }));
});

test("Dec 27: an item well above its usual price is bought at half size (Red chinchompa)", () => {
  const S = market({ 1: { low: 1000, high: 1080, vol: 2000, limit: 7000, hourLow: (k) => k < 4 ? 1000 : 870, hourHigh: (k) => k < 4 ? 1080 : 895 } });
  const r = (o) => { const E = Core.engine(S, Object.assign({}, SETTINGS, { cash: 20e6 }, o)); E.analyse(); return E.all[1]; };
  const off = r({ pumpHalf: 0 }), on = r({}); assert.equal(off.pump, 0); assert.ok(Math.abs(on.pump - 0.15) < 0.01); assert.equal(on.Q, Math.floor(off.Q / 2));
  assert.ok(on.chips.some((c) => /15% above its usual price/.test(c[1])));
  const N = market({ 1: { low: 1000, high: 1080, vol: 2000, limit: 7000 } }), n = Core.engine(N, Object.assign({}, SETTINGS, { cash: 20e6 })); n.analyse(); assert.equal(n.all[1].pump, 0);
});

test("share: all the trading at our price unless told otherwise (never the old 30%)", () => {
  const S = market({ 1: { low: 1000, high: 1080, vol: 2000, limit: 7000 } });
  const at = (share) => { const E = Core.engine(S, Object.assign({}, SETTINGS, { cash: 20e6, share })); E.analyse(); const r = E.all[1]; return [r.Q, r.buy, r.sell, r.fill, r.p4h]; };
  assert.deepEqual(at(undefined), at(100));
  assert.notDeepEqual(at(undefined), at(30));
});
