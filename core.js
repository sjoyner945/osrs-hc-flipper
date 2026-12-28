/* GE Value Screener: ranking core. Pure functions over a data snapshot, so the page and Node (tests, the backtest
   Action) run exactly the same logic. No DOM, no fetching.

   const E = Core.engine(snapshot, settings)
     snapshot: { world: "hc"|"main", map, latest, five: Map(ts -> block), hour: Map(ts -> block), main24, series,
                 sets, exempt: Set(id), locks: [ids] }
     settings: { cash, slots, share (percent), maxFill, minQty, minVol, minGp, f2p, weights, now (unix s, optional) }
   E.analyse() -> ranked candidates (E.all holds every evaluated item, E.combos qualifying decants/set unpacks)
   E.makePlan() -> { picks, left }
*/
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== "undefined" ? self : this, function () {
"use strict";
const FACTORS = [
  ["profit", "Profit per 4h cycle", 0, "Fill quantity × margin (main game 0 since Dec 7; Hardcore weights depend on the next check, since Dec 10)"],
  ["roi", "Limit ROI", 20, "Limit margin ÷ limit buy price"],
  ["nowroi", "Current ROI", 15, "Latest instant-buy vs instant-sell spread"],
  ["msig", "Margin ÷ std dev", 20, "Margin that survives normal price noise"],
  ["cons", "24h margin holds", 0, "24h margin ÷ 4h margin (main game 0 since Dec 7; Hardcore weights depend on the next check, since Dec 10)"],
  ["liq", "Traded volume", 0, "gp traded on the quieter side over 4h, busier is better (0 since Dec 7: backwards in the backtest)"],
  ["entry", "Now below buy price", 0, "Current instant-sell vs your limit buy (0 since Dec 7: no clear effect)"],
  ["cheap", "Cheap vs history", 5, "Below its 7-day average"],
  ["main", "Cheap vs main game", 0, "Hardcore price below main-world price (Hardcore mode only)"],
  ["speed", "Fill speed", 5, "Hours to fill the target"],
  ["trend", "24h trend", 0, "Price direction over the last 24h; falling scores low (0 since Dec 7: no clear effect; check 13 still excludes falls)"],
  ["alch", "Near alch value", 0, "How close the buy price is to the high alch value after a nature rune; a floor under the price"],
  // new-factors spec (Dec 6): measured and logged with weight 0 until the backtest shows they predict realised ROI
  ["steady", "Volume steadiness", 5, "How evenly the last 4h traded: 1 = every 5 minutes alike, near 0 = one or two dumps (spec measure 2; weight 5 since Dec 8)"],
  ["persist", "Margin persistence", 0, "Share of two-sided hours over 7 days whose spread cleared this margin (spec measure 3)"],
  ["flow", "Flow imbalance", 0, "Buyers' share of the last hour's trades vs the item's usual 24h mix; higher = buyers busier (spec measure 4)"],
  ["crash", "Crash risk", 15, "Bad-case (5th percentile) move over the hold in 7 days, × buy ÷ margin; lower is better (spec measure 5)"],
  // Dec 7 measures, logged with weight 0 for the fill × sell × margin model: what the eye reads off the charts
  ["buyAct", "Buyers active", 0, "5-minute blocks with buyers in the last 4h (0–48); busier buyers sell your listing"],
  ["buyAct1", "Buyers active this hour", 0, "5-minute blocks with buyers in the last hour (0–12)"],
  ["buyFresh", "Last buyer recent", 0, "Minutes since the last instant-buy; sooner is better"],
  ["sellTight", "Sellers' price steady", 0, "Spread of sellers' 5-minute prices over 4h ÷ their average; tighter means your bid fills predictably"],
  ["buyDir", "Buyers' prices rising", 0, "Trend of buyers' 5-minute prices over the last 3h, % an hour"],
  ["gpMargin", "Margin in gp", 0, "Margin per item in gp; tiny gp margins get undercut"],
  ["sizeFit", "Stack vs buyer demand", 0, "Your quantity ÷ buyers' units per hour: hours of buying needed to sell it all; lower is better"],
  // Dec 11 (Sam): items that trade many times their buy limit did much better in the factor test (tools/analysis/sticky-study.js --key vl)
  ["volLim", "Volume vs limit", 0, "The quieter side's units over the last 4h ÷ the 4h buy limit; higher means a full-limit buy is a small slice of the market"],
  // Dec 16 (Sam): checks turned into factors, weight 0 until fitted; lower is better for each (scored as the negative)
  ["jumpF", "Calm last hour", 0, "How far the past hour's prices sit from the rest of the 4h window, ÷ price; lower is calmer (was check 10)"],
  ["swingF", "Steady hourly prices", 0, "Biggest hour-to-hour swing over the last 4h, ÷ price; lower is steadier (was check 12)"],
  ["slideF", "Not sliding", 0, "Expected fall over the hold ÷ margin; lower means less of the margin lost to a falling price (was check 13)"],
  ["evF", "Expected margin kept", 0, "Expected margin after the chance the listing doesn't sell and is cut ÷ margin; higher is better (was check 14)"],
  // Dec 20 (Sam, from a "quant models" chart): weight 0 until tested; lower is better for each (scored as the negative)
  ["snapF", "Snaps back fast", 0, "Hours for a price move away from the week's average to halve (Ornstein-Uhlenbeck half-life); lower is better"],
  ["ewmaF", "Recent swings", 0, "Recent-weighted hourly price swings (EWMA, recent hours count most) over the hold, × buy ÷ margin; lower is better"],
  ["impactF", "Size cost", 0, "Expected price move from an order this size (square-root rule: daily swing × √(quantity ÷ 24h units)) ÷ margin; lower is better"]
];
// Dec 10 (Sam): Hardcore's weights follow the time to Edd's next check, keyed by the gap in minutes; each set changes only
// the factors it names, the rest keep the table's weight. The main game keeps the table. From the weight search
// (tools/analysis/weight-study.js, --start both, every gap played from up to 4 start times; searched on 8 Dec 18:05 to
// 10 Dec 00:00, then each candidate scored on 10 Dec 00:00–15:30, held back), incl. unsold, summed over 30% and all trading:
//   30 min: the first Hardcore set (profit 30, 24h margin holds 20, persistence 5, crash 30). 10 Dec: 3.02m vs table 2.81m;
//           the 30-minute search's own set made 3.03m with far bigger changes, so the simpler set stays.
//   1 hour: the 1-hour search's set. 10 Dec: 4.64m vs first set 4.38m vs table 4.36m.
//   2 hours: the 2-hour search's set. 10 Dec: 6.35m vs table 6.25m vs first set 6.05m.
//   4 hours: the first set. 10 Dec: 4.53m vs the 4-hour search's set 4.34m vs table 3.76m.
//   8 hours and overnight: the table. 10 Dec: 2.89m vs the 8-hour search's set 2.40m vs first set 2.36m.
// Chosen on one held-back day, so tracked daily (spec v2 test 11).
// Dec 13 (Sam): two sets changed, judged in Edd's whole game at 100% of the trading (tools/analysis/factor-game.js,
// search-game.js; candidates from a review of those results), 9–13 Dec (13 Dec to 15:00):
//   30 min: the table plus near alch value 20 (no profit, 24h margin holds or persistence: crash risk pulled against those
//           two, correlation −0.6 to −0.7). 11.18m vs the first set 9.22m, ahead on all 5 days; the table alone 10.53m.
//           Near alch was added after looking at 9–12 Dec, so only 13 Dec was unseen for it.
//   2 hours: the table. 20.61m vs the 2-hour search's set 19.47m, ahead on all 5 days, none of them used to choose it.
// 1 hour, 4 hours, 8 hours and overnight unchanged. The old sets are tracked nightly as "prev" from 14 Dec.
const HC_FIRST = { profit: 30, cons: 20, persist: 5, crash: 30 };
// Dec 16 (Sam: "switch it on now"): 30 min, 1 hour and 2 hours use weights fitted on every item every 5 minutes, 8-14
// Dec, with the slimmer checks (tools/analysis/factor-table.js, fit-table.js; fit-weights-2026-12-16.json "searched").
// Edd's play, 8-16 Dec, 10m: 30 min 19.0m vs 16.2m, 1h 16.5m vs 11.4m, 2h 12.0m vs 9.3m; on the held-back 15-16 Dec
// 3.28m / 3.33m / 2.86m vs 2.12m / 1.89m / 1.71m. Every factor is set so nothing falls back to the table.
const HC_FIT_1216 = { profit: 25, roi: 0, nowroi: 30, msig: 10, cons: 10, liq: 40, entry: 10, cheap: 0, main: 5, speed: 0, trend: 5,
  alch: 0, steady: 35, persist: 0, flow: 10, crash: 20, buyAct: 5, buyAct1: 0, buyFresh: 0, sellTight: 0, buyDir: 5, gpMargin: 15,
  sizeFit: 0, volLim: 5, jumpF: 0, swingF: 5, slideF: 0, evF: 0 };
// 8 and 10 hours (Dec 18, Sam: "Yes switch 8 and 10 hour"): the testing plan's step 4 fit (tools/analysis/fit-weights.js on
// 9-12 Dec trades): crash 40, steadiness 20, cheap vs history 10, nothing else. Edd's game from shifted start times
// (game-log.js), on the untouched 14-17 Dec: 8 hours 1.20m/day vs 0.99m for the table, ahead in 44 of 64 runs; 10 hours
// (which uses the 8-hour set) 1.03m vs 0.80m, 52 of 80; on 9-12 Dec 7-8% ahead. Every factor is set.
const HC_FIT_1218_8H = Object.assign(Object.fromEntries(Object.keys(HC_FIT_1216).map((k) => [k, 0])), { crash: 40, steady: 20, cheap: 10 });
// the sets replaced on 16 Dec (tracked nightly as "prev"): 30 min = the table + near alch 20, 1 hour, 2 hours = the table;
// and on 18 Dec: 8 hours = the table
const HC_PREV = { 30: { alch: 20 }, 60: { profit: 30, cons: 10, cheap: 30, speed: 40, alch: 20, persist: 30, crash: 0, buyAct1: 5, sellTight: 30 }, 120: {}, 480: {} };
const WORLD_W = { hc: {
  30: HC_FIT_1216,
  60: HC_FIT_1216,
  120: HC_FIT_1216,
  240: HC_FIRST,
  480: HC_FIT_1218_8H
} };
// the set for the gap nearest the time to the next check (in hours; default CHECKIN_H), nearest by ratio
function weightGap(world, checkH) {
  const by = WORLD_W[world]; if (!by) return null;
  const m = (+checkH > 0 ? +checkH : CHECKIN_H) * 60;
  return Object.keys(by).map(Number).reduce((a, g) => (a == null || Math.abs(Math.log(g / m)) < Math.abs(Math.log(a / m)) ? g : a), null);
}
function defaultWeights(world, checkH) {
  const w = {}; FACTORS.forEach(([k, , d]) => w[k] = d);
  const g = weightGap(world, checkH); return g == null ? w : Object.assign(w, WORLD_W[world][g]);
}
// Dec 23 (Sam: 40m across two accounts; "Yes" to switching): an account with BIG_BANK or more (coins + open offers) uses
// its own weights at checks of 2 hours or less: no "Profit per 4h cycle", "Margin persistence" at 20 (replayed 9-22 Dec,
// two accounts at 20m each: +16% at 1 hour, +15% at 30 min; at 5m and under it did a little worse). null = the usual set
const BIG_BANK = 12e6, BIG_CHANGE = { profit: 0, persist: 20 };
function bankWeights(world, checkH, bank) {
  const g = weightGap(world, checkH);
  return world === "hc" && g != null && g <= 120 && bank >= BIG_BANK ? Object.assign(defaultWeights(world, checkH), BIG_CHANGE) : null;
}
// an analysed row's score under other weights, from its factor ranks
function scoreWith(r, w) { let s = 0, t = 0; for (const [k] of FACTORS) if (w[k] > 0) { t += w[k]; s += w[k] * (r["f_" + k] == null ? 0.5 : r["f_" + k]); } return t ? s / t * 100 : 0; }
// constants for the new-factors spec
const NF = { TOD_MIN: 0.25, TOD_MAX: 2.0, N_REF: 12, DUMP_SHARE: 0.5, PERSIST_TAG: 0.25, IMB_MIN_UNITS: 20, CRASH_TAG: 0.2, INDEX_BASKET: 300 };
// market index (spec F2): each hour, the gp-weighted mean change in log mid of the 300 items with the most gp traded
// over the last 24h (two-sided hours only), chained from 100 at the start. h7 = { ts: [hour starts, oldest first],
// items: { id: [lows, highs, lowVols, highVols] } }
function marketIndex(h7, basket) {
  if (!h7 || !h7.ts || h7.ts.length < 2) return null;
  const n = h7.ts.length, last24 = Math.max(0, n - 24), gpOf = {};
  for (const id in h7.items) { const [lo, hi, lv, hv] = h7.items[id]; let g = 0; for (let i = last24; i < n; i++) g += (lo[i] || 0) * (lv[i] || 0) + (hi[i] || 0) * (hv[i] || 0); if (g > 0) gpOf[id] = g; }
  const ids = Object.keys(gpOf).sort((a, b) => gpOf[b] - gpOf[a]).slice(0, basket || NF.INDEX_BASKET);
  const v = [100];
  for (let i = 1; i < n; i++) { let num = 0, den = 0;
    for (const id of ids) { const [lo, hi] = h7.items[id]; if (lo[i] && hi[i] && lo[i - 1] && hi[i - 1]) { num += gpOf[id] * Math.log((lo[i] + hi[i]) / (lo[i - 1] + hi[i - 1])); den += gpOf[id]; } }
    v.push(v[i - 1] * Math.exp(den ? num / den : 0)); }
  return { ts: h7.ts.slice(), v, basket: ids.length };
}
// percentile of a sorted array, linear between points
const pctl = (a, q) => { if (!a.length) return null; const x = (a.length - 1) * q, i = Math.floor(x); return i + 1 < a.length ? a[i] + (x - i) * (a[i + 1] - a[i]) : a[i]; };

const gp = (n) => { if (n == null || !isFinite(n)) return "–"; const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1e7) return s + (a / 1e6).toFixed(1) + "m"; if (a >= 1e6) return s + (a / 1e6).toFixed(2) + "m"; if (a >= 1e5) return s + Math.round(a / 1e3) + "k"; if (a >= 1e4) return s + (a / 1e3).toFixed(1) + "k"; return s + Math.round(a).toLocaleString("en-GB"); };
const full = (n) => n == null || !isFinite(n) ? "–" : Math.round(n).toLocaleString("en-GB");
const pct = (n, d) => n == null || !isFinite(n) ? "–" : (n * 100).toFixed(d == null ? (Math.abs(n) < 0.1 ? 1 : 0) : d) + "%";
const sgn = (n, d) => n == null || !isFinite(n) ? "–" : (n > 0 ? "+" : "") + n.toFixed(d);
const hrs = (h) => !isFinite(h) ? "–" : h < 1 ? Math.max(1, Math.round(h * 60)) + "m" : h.toFixed(1) + "h";

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y), h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };
// Theil–Sen slope of [x, y] points: the median of the slopes between every pair
const theilSen = (p) => { const s = []; for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j][0] !== p[i][0]) s.push((p[j][1] - p[i][1]) / (p[j][0] - p[i][0])); return median(s); };
// unsold listings are re-priced at each check-in: to the buyers' price now, then this far into the gap to the
// sellers' price at each later check-in, then sold to buyers (tune from the backtest)
const CHECKIN_H = 2, LADDER = [0, 0.25, 0.5, 0.75];
const SHORT_H = 6, SHORT_MIN = 5;
const MAX_PICK_SHARE = 0.25;   // Sam, Dec 9: no item takes more than 25% of cash (was a third, or a slot's share if bigger)
const DUMP_FRESH_W = 0.5;
// price break (logged only): looked for in the 4h window; each side of the break needs 30 minutes and trades on both
// sides in 3 five-minute blocks (1 for buyers after it); the move is at least 2% and 3 gp
const LVL = { WIN: 4 * 3600, MIN_SIDE: 1800, MIN_BLOCKS: 3, MIN_GAP: 0.02, MIN_GP: 3, STRAY: 0.1 };
const PICK_POOL = 30;          // picks come from this many top-scored items (Dec 7)      // a one-off dump's volume counts at this weight when fresh, falling to 0 at 4h old   // Sam, Dec 6: one pick may take up to a third of cash (or one slot's share, if bigger)   // check 13's short window: hours, and two-sided hours needed
// price at which cumulative volume reaches `need`, walking cheapest-first (buy) or dearest-first (sell)
// the price at which `need` units would have traded over the 4h window: trades sorted cheapest first (buying) or
// dearest first (selling), interpolating between neighbouring prices by how far into each block's volume we reach
function walk(pts, need, asc) {
  const s = pts.slice().sort((a, b) => asc ? a[0] - b[0] : b[0] - a[0]);
  // "previous price" for the first block is that block's own price, so a need that falls inside it returns its price
  // (spec change 8, row 1)
  let cum = 0, prev = s.length ? s[0][0] : null;
  for (const [p, v] of s) {
    if (cum + v >= need) return prev + (p - prev) * Math.max(0, need - cum) / v;
    cum += v; prev = p;
  }
  return s.length ? s[s.length - 1][0] : null;
}


// rank in [0, 1] by position, tied values sharing the average position of their run; a single value ranks 0.5
// (spec change 8: ties were ordered arbitrarily, and n = 1 must not divide by zero)
function fractionalRanks(values) {
  const s = values.slice().sort((a, b) => a.v - b.v), n = s.length, out = new Map();
  if (n === 1) { out.set(s[0].r, 0.5); return out; }
  for (let i = 0; i < n; ) {
    let j = i; while (j + 1 < n && s[j + 1].v === s[i].v) j++;
    const rank = ((i + j) / 2) / (n - 1);
    for (let k = i; k <= j; k++) out.set(s[k].r, rank);
    i = j + 1;
  }
  return out;
}
function engine(S, O) {
  S = S || {}; O = O || {};
  const isMain = () => S.world === "main";
  // Dec 12 (Sam approved): Hardcore leaves out items whose buyers' side was thin in the past hour (fix-test.js: 20.64m
  // vs 18.74m over 8-12 Dec, more at every check gap). O.thinHi overrides ("" for off, "anchor", "last" for tests).
  const THIN_HI = O.thinHi !== undefined ? O.thinHi : isMain() ? "" : "skip";
  // Dec 16 (Sam: "switch it on now"): Hardcore leaves out checks 9 (spike), 10 (sharp jump), 11 (crash), 12 (swings),
  // 13 (sliding), 14 (expected loss) and 16 (thin buyers), now judged by factors, and ranks items costing up to the 25%
  // cap, not just cash per slot. settings skipChecks / afford override ([] / "slot" for the old behaviour).
  if (O.skipChecks === undefined && !isMain()) O.skipChecks = [9, 10, 11, 12, 13, 14, 16];
  if (O.afford === undefined && !isMain()) O.afford = "cap";
  // Dec 16 (Sam: "Yeh add it"): Hardcore bids 1 gp above the latest instant-sell when it is above the market, under 30
  // minutes old, and less than 1% above our bid (fix-test.js: about even overall, a little better at 30% share)
  if (O.latestUp === undefined && !isMain()) O.latestUp = 0.01;
  const DEFAULT_W = defaultWeights(S.world || "hc", O.checkH);
  const WT = Object.assign({}, DEFAULT_W, O.weights || {});
  const cache = { byName: null, nat: null };
  let all = {}, rows = [], combos = [], noWeights = false;
  const BOND = "13190";
  const tax = (p, id) => !isMain() || (S.exempt && S.exempt.has(String(id))) ? 0 : Math.min(Math.floor(p * 0.02), 5e6);
  const net = (p, id) => p - tax(p, id);
  // a bond bought on the GE is untradeable until you pay 10% of its value to convert it, so that comes off any resale
  // ref stands in for the GE guide price: the guide price lags the market and isn't in the API, and ref tracks what a
  // bond actually trades at now (spec change 8, limitation 6)
  const fee = (id, ref) => String(id) === BOND ? Math.round(ref * 0.1) : 0;

  function ctx() {
    const cash = (+O.cash || 0), slots = +O.slots || 4;
    // Dec 10 (Sam): the 25% limit is of everything Edd has: cash free plus what his open GE offers hold (capBase, from
    // the page). Without it, of cash (the backtest and tests).
    const capBase = Math.max(cash, +O.capBase || 0);
    const share = Math.min(1, Math.max(0.01, (+O.share || 100) / 100));
    // Dec 16 (Sam): Hardcore needs only 3 sold and 3 bought in 4h (settings minVol can still ask for fewer)
    const minQty = Math.max(1, +O.minQty || 1), minVol = Math.max(0, S.world === "main" ? +O.minVol || 0 : Math.min(3, O.minVol != null && O.minVol !== "" ? +O.minVol : 3)), minGp = (+O.minGp || 0);
    const maxFill = +O.maxFill || 4, f2p = !!O.f2p;
    // Dec 10 (Sam): hours until Edd's next check (the page's "Next check in"); listings are judged on selling before
    // it. Without it, the old 2-hour check-in (the backtest and the tests).
    const checkH = Math.max(0.5, +O.checkH || CHECKIN_H);
    const per = cash / slots, now = O.now || Date.now() / 1000;
    const fiveE = [...S.five.entries()], lastFive = Math.max(...S.five.keys()), fives = fiveE.map((x) => x[1]);
    const recent = fiveE.filter((x) => x[0] > lastFive - 3600).map((x) => x[1]), hoursE = [...S.hour.entries()].sort((a, b) => a[0] - b[0]), hours = hoursE.map((x) => x[1]);
    const recent2 = fiveE.filter((x) => x[0] > lastFive - 7200).map((x) => x[1]);
    // spec measure 1, version A: how busy the same clock hours were yesterday vs the last 4 hours, market-wide, per side.
    // The buy leg runs over the next check-in interval [0, C); the sell leg, listed at the check-in, over [C, 2C).
    const tot = (b) => { let l = 0, h = 0; for (const id in b) { const x = b[id]; l += x.lowPriceVolume || 0; h += x.highPriceVolume || 0; } return [l, h]; };
    const hv = hoursE.map(([t, b]) => [t, ...tot(b)]), lastH = hv.length ? hv[hv.length - 1][0] : 0;
    const rate = (a, b, side) => { const xs = hv.filter((x) => x[0] >= a && x[0] < b); return xs.length ? xs.reduce((s_, x) => s_ + x[side], 0) / xs.length : null; };
    const ahead = (aH, bH, side) => { const r0 = rate(lastH + 3600 - 86400 + aH * 3600, lastH + 3600 - 86400 + bH * 3600, side), r1 = rate(lastH - 3 * 3600, lastH + 3600, side);
      return r0 != null && r1 ? Math.min(NF.TOD_MAX, Math.max(NF.TOD_MIN, r0 / r1)) : null; };
    const rhoL = ahead(0, checkH, 1), rhoH = ahead(checkH, 2 * checkH, 2);
    return { cash, capBase, slots, share, minQty, minVol, minGp, maxFill, checkH, f2p, per, now, fives, fiveE, lastFive, recent, recent2, hours, hoursE, rhoL, rhoH };
  }
  // everything about one item, sized for a given cash budget
  function evalItem(id, budget, C, forceQ) {
      const { share, minQty, minVol, minGp, maxFill, checkH, f2p, now, fives, recent, recent2, hours, hoursE } = C;
      const it = S.map[id], L = S.latest[id]; if (!it || !L || !L.high || !L.low) return null;
      // one-off dumps (Dec 6): when one 5-minute block holds over half of a side's 4h volume, that block counts at
      // half its volume when fresh, falling to nothing at 4h old, in every volume, VWAP and price walk below. A single
      // dump hours ago says little about what will fill now (Bow string: 47k sold at 79 3.5h earlier, 86-87 since).
      const dumpW = (k) => { let V = 0, mx = 0, mt = null;
        for (const [t, b] of C.fiveE) { const v = (b[id] && b[id][k]) || 0; V += v; if (v > mx) { mx = v; mt = t; } }
        if (!V || mx <= NF.DUMP_SHARE * V) return null;
        return { t: mt, w: Math.max(0, DUMP_FRESH_W * (1 - (C.lastFive - mt) / (4 * 3600))) }; };
      const dL = dumpW("lowPriceVolume"), dH = dumpW("highPriceVolume");
      const wL = (t) => dL && t === dL.t ? dL.w : 1, wH = (t) => dH && t === dH.t ? dH.w : 1;
      const lo = [], hi = [], loT = [], hiT = []; let VL = 0, VH = 0;
      for (const [t, b] of C.fiveE) { const x = b[id]; if (!x) continue;
        const vl = (x.lowPriceVolume || 0) * wL(t), vh = (x.highPriceVolume || 0) * wH(t);
        if (x.avgLowPrice && vl > 0) { lo.push([x.avgLowPrice, vl]); VL += vl; loT.push([t, x.avgLowPrice]); }
        if (x.avgHighPrice && vh > 0) { hi.push([x.avgHighPrice, vh]); VH += vh; hiT.push([t, x.avgHighPrice, vh]); } }
      loT.sort((a, b) => a[0] - b[0]); hiT.sort((a, b) => a[0] - b[0]);
      if (!lo.length || !hi.length) return null;
      const mids = [], mids2 = [], highs = [], hHi = [], hLo = []; let sh = 0, sv = 0, lh = 0, lv = 0;
      for (const b of hours) { const x = b[id]; hHi.push(x && x.avgHighPrice || null); hLo.push(x && x.avgLowPrice || null); if (!x) continue;
        const m = x.avgHighPrice && x.avgLowPrice ? (x.avgHighPrice + x.avgLowPrice) / 2 : (x.avgHighPrice || x.avgLowPrice); if (m) mids.push(m);
        if (x.avgHighPrice && x.avgLowPrice) mids2.push(m);
        if (x.avgHighPrice) { highs.push(x.avgHighPrice); sh += x.avgHighPrice * x.highPriceVolume; sv += x.highPriceVolume; }
        if (x.avgLowPrice) { lh += x.avgLowPrice * x.lowPriceVolume; lv += x.lowPriceVolume; } }
      const ref = (L.high + L.low) / 2;
      // 24h drift: the hourly change in log price, from the hours where both sides traded (Theil–Sen: the median of the
      // slopes between every pair of hours, so one spiky hour can't tilt it). Needs 8 such hours.
      const pts = []; for (const [t, b] of hoursE) { const x = b[id]; if (x && x.avgHighPrice && x.avgLowPrice) pts.push([t / 3600, Math.log((x.avgHighPrice + x.avgLowPrice) / 2)]); }
      let slope = pts.length >= 8 ? theilSen(pts) : null;
      // only a real trend counts: the fall over the day has to stand out from the hour-to-hour noise around the line
      // (at least 2 residual std devs), so a quiet daily cycle on a flat item isn't read as a decline
      const trendOf = (p) => { let s = theilSen(p); const span = p[p.length - 1][0] - p[0][0], c0 = median(p.map((q) => q[1] - s * q[0])), rsd = sd(p.map((q) => q[1] - c0 - s * q[0])) || 0;
        return Math.abs(s) * span < 2 * rsd ? 0 : s; };
      if (slope != null) slope = trendOf(pts);
      // the last 6 hours too: a fall that started this afternoon after a morning rise reads as flat over 24h (Amulet of
      // air, 240k → 218k). Needs 5 two-sided hours in the window. The steeper fall counts (Dec 7: overnight, items
      // falling over 6h did worse, main game 8h −1.6% vs 0.0%).
      const lastPt = pts.length ? pts[pts.length - 1][0] : 0, pts6 = pts.filter((q) => q[0] > lastPt - SHORT_H);
      const slope6 = pts6.length >= SHORT_MIN ? trendOf(pts6) : null, slope24 = slope;
      if (slope6 != null && slope6 < 0 && (slope == null || slope6 < slope)) slope = slope6;
      const slopeWin = slope != null && slope < 0 && slope === slope6 && slope6 !== slope24 ? "6h" : "24h";
      // anchor to the market now: a bid far below where it trades this hour won't fill, an ask far above won't sell
      let rl = 0, rlv = 0, rh = 0, rhv = 0, rlb = 0, rhb = 0; const pl = [], ph = [];
      for (const [t, b] of C.fiveE) { if (t <= C.lastFive - 3600) continue; const x = b[id]; if (!x) continue;
        const vl = (x.lowPriceVolume || 0) * wL(t), vh = (x.highPriceVolume || 0) * wH(t);
        if (x.avgLowPrice && vl > 0) { rl += x.avgLowPrice * vl; rlv += vl; rlb++; pl.push(x.avgLowPrice); }
        if (x.avgHighPrice && vh > 0) { rh += x.avgHighPrice * vh; rhv += vh; rhb++; ph.push(x.avgHighPrice); } }
      // "the market" on each side is the past hour's VWAP, unless the past hour was thin on that side (trades in fewer
      // than 3 five-minute windows, or under a quarter of a typical hour's volume): then the 4-hour VWAP, so one or two
      // stray trades can't set it
      const vw4Lo = lo.reduce((s_, x) => s_ + x[0] * x[1], 0) / VL, vw4Hi = hi.reduce((s_, x) => s_ + x[0] * x[1], 0) / VH;
      const thinLo = rlb < 3 || rlv < 0.25 * VL / 4, thinHi = rhb < 3 || rhv < 0.25 * VH / 4;
      // test (settings mkt: "median"): the middle of the past hour's five-minute prices, each window once, so one dump
      // window can't drag "the market" (Dec 12, Hardcore coal: 32k dumped at ~107 at 09:00 set buyers' VWAP to 175)
      const med_ = O.mkt === "median";
      let mkt = thinLo ? vw4Lo : med_ ? median(pl) : rl / rlv;
      let mktHi = thinHi ? vw4Hi : med_ ? median(ph) : rh / rhv;
      // test (settings flipLevel, Dec 16, Sam, Adamantite ore 15 Dec: a flipper held sellers at 650-651 for 45 minutes,
      // but the past hour's average still held a cheap batch at 558, so the bid was 588): when the last 3 windows with
      // trades on a side are all in the past 45 minutes and within 1 gp (or 0.2%) of each other, that is the market
      const flat = (arr) => { const xs = arr.slice(-3); if (xs.length < 3 || xs[0][0] < C.lastFive - 2700) return null;
        const ps = xs.map((x) => x[1]), lo_ = Math.min(...ps), hi_ = Math.max(...ps); return hi_ - lo_ <= Math.max(1, 0.002 * hi_) ? median(ps) : null; };
      if (O.flipLevel) { const fl = flat(loT), fh = flat(hiT); if (fl != null) mkt = fl; if (fh != null) mktHi = fh; }
      // Dec 27 (Sam, Prayer potion(4): "This list price looks clearly wrong", list 13,021 under a 13,167 bid: ten minutes at
      // 12,508 held the past hour's average down after buyers had paid 13,300-13,405 for half an hour): when the middle of
      // the last 30 minutes' buyers' prices (3+ windows, 15%+ of the hour's volume) is over 0.3% above the hour's average, it
      // is the buyers' market. Only upward: downward sold for less (SPEC Dec 27). Hardcore only (settings recentHi: 0 off)
      const RH = O.recentHi !== undefined ? O.recentHi : isMain() ? 0 : 0.003, rec30 = RH ? hiT.filter((x) => x[0] > C.lastFive - 1800) : [];
      if (rec30.length >= 3 && rec30.reduce((q, x) => q + x[2], 0) >= 0.15 * rhv) { const m30 = median(rec30.map((x) => x[1])); if (m30 > mktHi * (1 + RH)) mktHi = m30; }
      // test (settings decay, Dec 16, Sam: "assume buy and sell prices converge to a mid point over a four hour period"):
      // a side that hasn't traded lately is pulled toward the middle of the two latest prices, all the way after 4 hours
      if (O.decay) { const lastL = loT.length ? loT[loT.length - 1] : null, lastH = hiT.length ? hiT[hiT.length - 1] : null;
        if (lastL && lastH) { const mid = (lastL[1] + lastH[1]) / 2, kOf = (t) => Math.min(1, Math.max(0, (C.lastFive - t) / (4 * 3600)));
          mkt = mkt + (Math.max(mkt, mid) - mkt) * kOf(lastL[0]); mktHi = mktHi - (mktHi - Math.min(mktHi, mid)) * kOf(lastH[0]); } }
      // test (settings thinHi, Dec 12, Hardcore Infinity boots: nobody bought for an hour, so the 4h buyers' VWAP of
      // 820-848k set the listing while sellers were dumping at 750-785k): "last" = the latest buyers' price in the 4h
      // window; "anchor" = no higher than the latest sellers' price plus the 24h average spread
      if (thinHi && THIN_HI === "last") mktHi = hi[hi.length - 1][0];
      else if (thinHi && THIN_HI === "anchor" && sv && lv) mktHi = Math.min(mktHi, Math.min(mkt, L.low) + Math.max(0, sh / sv - lh / lv));
      // buys stay at or above the market (you want them filled); listings no higher than the market for buyers
      const nowLo = mkt, nowHi = mktHi;
      const s24 = sd(mids), m24 = mids.length ? mean(mids) : null, vol = s24 && m24 ? s24 / m24 : null;
      const sigma = s24 || ref * 0.005;
      // only list above the limit price when buyers back it up, and by at most 2 std devs
      const upHi = Math.min(L.high, mktHi);
      // "now" = the same market VWAPs, so one stray print doesn't set current ROI
      const curHi = mktHi, curLo = mkt;
      // has the past hour moved well away from the rest of the 4h window?
      const medLo4 = median(lo.map((x) => x[0])), medHi4 = median(hi.map((x) => x[0])), jumpTol = Math.max(3 * sigma, 0.1 * ref);
      const jump = (rlv && Math.abs(curLo - medLo4) > jumpTol) || (rhv && Math.abs(curHi - medHi4) > jumpTol);
      const jumpSize = Math.max(rlv ? Math.abs(curLo - medLo4) : 0, rhv ? Math.abs(curHi - medHi4) : 0) / ref;
      // hour-by-hour over the 4h window: a collapse in the selling price, or prices swinging hour to hour
      const bk = [0, 1, 2, 3].map(() => ({ l: 0, lv: 0, h: 0, hv: 0 }));
      for (const [t, b] of C.fiveE) { const x = b[id], k = Math.floor((C.lastFive - t) / 3600); if (!x || k < 0 || k > 3) continue;
        if (x.avgLowPrice && x.lowPriceVolume) { bk[k].l += x.avgLowPrice * x.lowPriceVolume; bk[k].lv += x.lowPriceVolume; }
        if (x.avgHighPrice && x.highPriceVolume) { bk[k].h += x.avgHighPrice * x.highPriceVolume; bk[k].hv += x.highPriceVolume; } }
      const hl = bk.map((b) => b.lv ? b.l / b.lv : null), hh = bk.map((b) => b.hv ? b.h / b.hv : null);
      const oldLo = hl[3] ?? hl[2], crash = hl[0] && oldLo && oldLo - hl[0] >= 5 ? 1 - hl[0] / oldLo : 0;
      // ignore moves of under 5 gp: on cheap items a tick or two is a big percentage but not a real swing
      const swingOf = (a) => { const v = a.filter((x) => x); if (v.length < 2) return 0; const hi_ = Math.max(...v), lo_ = Math.min(...v); return hi_ - lo_ < 5 ? 0 : (hi_ - lo_) / lo_; };
      const swing = Math.max(swingOf(hl), swingOf(hh));
      const prices = (Q) => {
        const wb = walk(lo, Q / share, true), ws = walk(hi, Q / share, false);
        const ibuy = Math.round(Math.max(wb, nowLo)), isell = Math.round(Math.min(ws, nowHi));
        // buy offer: when the market is already below our limit price, go 75% of the way down to it rather than overpay
        const buy = mkt < ibuy ? Math.max(Math.ceil(mkt), Math.min(ibuy, Math.round(ibuy - 0.75 * (ibuy - mkt)))) : ibuy;
        // listing: if buyers are paying more than our limit price right now, list most of the way up to them
        const sell = upHi > isell ? Math.max(isell, Math.round(Math.min(L.high - 1, isell + 2 * sigma, isell + 0.75 * (upHi - isell)))) : isell;
        // 1 gp better than the level we worked out, so the offer sits at the front of the queue (not on cheap items,
        // where 1 gp is a big slice of the price)
        // the margin floor (check 6) is applied to these stepped prices, so a list − 1 ≤ buy + 1 pair always fails it
        // (spec change 8, row 2)
        let bid = buy >= 100 ? buy + 1 : buy;
        // last trade below the market (Dec 7): when the latest instant-sell is below the past-hour sell VWAP, the bid
        // that sold at the VWAP has gone, so bid 1 gp above that trade instead. Backtested on Dec 6-7's records: better on
        // about 4 in 5, Hardcore 8h +0.0% -> +0.9%, main 4h -1.5% -> -0.7%; buys fill a little less often.
        // test (settings latestCap, Dec 16: one cheap trade pulled Soft clay's bid from ~135 to 117): the latest trade may
        // pull the bid at most this far under the market (0.03 = 3%)
        if (buy >= 100 && L.low < mkt && L.low + 1 < bid) bid = O.latestCap != null ? Math.max(L.low + 1, Math.min(bid, Math.ceil(mkt * (1 - O.latestCap)))) : L.low + 1;
        // test (settings latestUp, Dec 16, Sam, Raw karambwan: past-hour sellers' average 503 so bid 504, but sellers had
        // just sold at 505-509 into bids above ours): when the latest instant-sell is above the market and under 30
        // minutes old, bid 1 gp above it
        // (latestUp a number, Dec 16, Sam: "just one gp above if the latest is very marginally above, eg less than 1%":
        // only when it is at most that share above our bid)
        if (O.latestUp && buy >= 100 && L.low > mkt && now - (L.lowTime || 0) < 1800 && L.low + 1 > bid &&
          (O.latestUp === true || L.low + 1 - bid <= O.latestUp * bid)) bid = L.low + 1;
        // "not filling": each tap on the page moves the bid a quarter of the way up to what buyers are paying
        // (O.bumps[id] = taps); the margin shrinks with it, and once it's gone the item drops out of the picks
        const bump = O.bumps && O.bumps[id];
        if (bump > 0 && mktHi > bid) bid = Math.round(bid + Math.min(1, 0.25 * bump) * (mktHi - bid));
        // never bid at or above what sellers are asking right now (the latest instant-buy, if in the last hour): the
        // GE would fill you at their lower price straight away, so that isn't a flip at your bid
        if (L.high && now - (L.highTime || 0) < 3600 && bid >= L.high) bid = L.high >= 100 ? L.high - 1 : L.high;
        return { wb, ws, ibuy, isell, buy: bid, sell: sell >= 100 ? sell - 1 : sell };
      };
      // size: buy limit, cash at the actual buy price, and what your share of volume fills within the max fill time
      // test (settings tod, Dec 15, Sam's time-of-day study: Hardcore trades ~30% less in the 4h after 05:00-08:00 than the
      // 4h before, ~15% more after 12:00-17:00): scale the volume expected to fill by how busy the same hours were
      // yesterday vs the last 4h (C.rhoL our buy leg, C.rhoH our sell leg; spec measure 1), clamped by NF.TOD_MIN/MAX
      const tL = O.tod && C.rhoL ? C.rhoL : 1, tH = O.tod && C.rhoH ? C.rhoH : 1, VLf = VL * tL, VHf = VH * tH;
      const fillCap = share * Math.min(VLf, VHf) * maxFill / 4;
      // Dec 10 (Sam): an offer above the buy limit keeps filling each time the limit resets (every 4h), so a longer
      // horizon allows the limit once per 4 hours started (8h: 2×, overnight 10h: 3×)
      const limitH = (it.l || Infinity) * Math.max(1, Math.ceil(maxFill / 4 - 1e-9));
      const sizeQ = (price) => Math.floor(Math.min(limitH, budget / price, fillCap));
      let Q, P;
      if (forceQ) { Q = forceQ; P = prices(Q); }   // a quantity you already hold: price for exactly that many
      else {
        Q = sizeQ(ref); P = prices(Q);
        const Q2 = sizeQ(P.buy); if (Q2 !== Q) { Q = Q2; P = prices(Q); }
        Q = Math.max(0, Math.min(Q, Math.floor(budget / P.buy)));
      }
      // Dec 27 (Sam: "got caught out by a red chinchompa pump", 3,413 bought at 1,001, usually ~870): the bid against the
      // item's usual price, the middle of its hourly sellers' prices from 24h to 4h ago. At 8%+ above it a pick is as good on
      // average but loses over 5% four times as often (17% v 4%; a third of them past 20%), so it's bought at half size.
      // Hardcore only (settings pumpHalf: the share above, 0 off)
      const PH = O.pumpHalf !== undefined ? O.pumpHalf : isMain() ? 0 : 0.08, usualP = [];
      if (PH) for (const [t, b] of hoursE) { const x = t <= C.lastFive - 5 * 3600 ? b[id] : null; if (x && x.avgLowPrice && x.lowPriceVolume !== 0) usualP.push(x.avgLowPrice); }
      const usual = usualP.length >= 5 ? median(usualP) : null, pump = usual && P.buy > usual * (1 + PH) && P.buy - usual >= 5 ? P.buy / usual - 1 : 0;
      if (pump && !forceQ && Q > 1) { Q = Math.floor(Q / 2); P = prices(Q); }
      const { wb, ws, ibuy, isell, buy, sell } = P;
      const anchored = wb < nowLo || ws > nowHi;
      const conv = fee(id, ref), margin = net(sell, id) - conv - buy, roi = (net(isell, id) - conv - ibuy) / ibuy;
      // what fills within the horizon (max fill hours: 4 unless the next check is further off)
      const fillQ = Math.floor(Math.min(Q, share * VLf * maxFill / 4, share * VHf * maxFill / 4));
      const fillH = Q > 0 ? Math.max(Q / (share * VLf / 4), Q / (share * VHf / 4)) : Infinity;
      const margin24 = sv && lv ? sh / sv - lh / lv : null;
      // a falling price eats the margin while you hold: project the 24h drift over the expected hold (your buy fills,
      // then the stock waits for the next check-in and sells, roughly fill time + 1h, at least 2h). Rising prices add
      // nothing, so we don't chase pumps. Profit, ROI and margin ÷ std dev use the margin after this.
      const holdH = Math.max(2, fillH + 1), drift = slope != null && slope < 0 && isFinite(holdH) ? Math.round(-slope * holdH * sell) : 0;
      const drift6 = slope6 != null && slope6 < 0 && isFinite(holdH) ? Math.round(-slope6 * holdH * sell) : 0;   // logged only
      const adjMargin = margin - drift;
      // the listing may not sell. Then, at each 2h check-in, you re-list at the price buyers are paying now and step
      // further into the gap to the sellers' price each time (LADDER: 0%, 25%, 50%, 75% of the way), never raising it,
      // and finally sell to buyers at the instant-sell price. Each step's chance of selling within its 2h comes from
      // your share of the last 4h's buyer volume at or above that price (the rule the backtest uses):
      // 1 − e^(−2h ÷ time to sell Q). Tax is taken at each price, so this matters most on the main game.
      const volAt = (p) => hi.reduce((s_, x) => s_ + (x[0] >= p ? x[1] : 0), 0);
      const chance = (p) => { const v = volAt(p); return Q > 0 && v > 0 ? 1 - Math.exp(-checkH * share * v / 4 / Q) : 0; };
      const VHat = volAt(sell), sellH = Q > 0 && VHat > 0 ? Q / (share * VHat / 4) : Infinity, pSell = chance(sell);
      let left = 1, got = 0, px = sell;
      for (const f of LADDER) { px = Math.min(px, Math.round(curHi - f * (curHi - curLo))); const q = chance(px); got += left * q * net(px, id); left *= 1 - q; }
      got += left * net(Math.round(curLo), id);
      const exitIfNot = got, unwind = Math.max(0, buy + conv - exitIfNot);
      const evMargin = pSell * adjMargin + (1 - pSell) * (exitIfNot - conv - buy - drift);
      const medHi = median(highs), sdHi = sd(highs);
      const age = now - Math.min(L.highTime || 0, L.lowTime || 0);
      const main = S.main24[id], mainRef = main ? (main.avgHighPrice && main.avgLowPrice ? (main.avgHighPrice + main.avgLowPrice) / 2 : (main.avgHighPrice || main.avgLowPrice)) : null;
      const r = { ibuy, isell, id, name: it.n, limit: it.l, members: it.m, dose: it.d, low: L.low, high: L.high, ref, Q, buy, sell, margin, roi, fillQ, fillH, VL, VH,
        // factor 11 uses hours in which both sides traded, and needs 8 of them (spec change 8)
        trend: mids2.length >= 8 ? (mean(mids2.slice(-4)) - mean(mids2.slice(0, 4))) / mean(mids2.slice(0, 4)) : null,
        bal: VH / VL, liq: Math.min(VL, VH) * ref, nowMargin: net(curHi, id) - conv - curLo, nowRoi: (net(curHi, id) - conv - curLo) / curLo, taxEach: tax(sell, id), conv, curHi, curLo, lastHi: L.high, lastHiAt: L.highTime, jump, jumpDown: !!jump && (curHi + curLo) / 2 < (medHi4 + medLo4) / 2, medHi4, medLo4, hHi, hLo, crash, swing, p4h: fillQ * evMargin, cost: Q * buy, vol, sigma, msig: adjMargin / sigma, slope, slope6, slopeWin, drift6, holdH, drift, adjMargin, sellH, pSell, exitIfNot, unwind, evMargin, entry: (ibuy - L.low) / sigma, margin24, cons: margin24 != null && margin > 0 ? Math.min(2, Math.max(-1, margin24 / margin)) : null,
        z: s24 && m24 ? (ref - m24) / s24 : null, zBasis: "24h", gap: mainRef && !isMain() ? ref / mainRef - 1 : null, mainRef, hist: mids, age, usual, pump, chips: [] };
      if (pump) r.chips.push([pump > 0.2 ? "bad" : "warn", Math.round(100 * pump) + "% above its usual price: half size"]);
      if (sdHi && medHi && (isell - medHi) / sdHi > 2) { r.spike = 1; r.chips.push(["bad", "sell spike"]); }
      if (jump) r.chips.push(["bad", (curHi + curLo) / 2 > (medHi4 + medLo4) / 2 ? "jumped up in the last hour" : "dropped in the last hour"]);
      else if (L.high - isell > 2 * sigma && now - L.highTime < 1800) r.chips.push(["warn", "latest sell above range"]);
      if (anchored && (ibuy - wb > sigma || ws - isell > sigma)) r.chips.push(["warn", "moved in 4h"]);
      if (VH / VL < 0.5) r.chips.push(["warn", "more sellers than buyers"]); else if (VH / VL > 2) r.chips.push(["warn", "more buyers than sellers"]);
      if (mids.length < 8) r.chips.push(["warn", "thin history"]);
      if (margin / buy > 0.4) r.chips.push(["bad", "margin over 40%, check in game"]);
      r.roi = roi - (margin - evMargin) / ibuy;   // limit ROI after drift and the unwind risk
      if (drift > 0 && drift >= 0.2 * margin) r.chips.push(["warn", "falling ~" + (-slope * 100).toFixed(1) + "%/h (last " + slopeWin + "), costs ~" + gp(drift) + " each over a " + hrs(holdH) + " hold"]);
      else if (r.trend != null && r.trend < -0.05) r.chips.push(["warn", "falling " + Math.round(-r.trend * 100) + "% in 24h"]);
      newMeasures(r, id, C, conv);
      levelBreak(r, id, C, buy, sell);
      if (f2p && it.m) { r.why = ["Members item (F2P only is on)"]; r.failed = [1]; r.ok = false; return r; }
      const why = r.why = [], failed = r.failed = [];
      // spec check numbers kept with each reason so logged records stay comparable across versions
      // settings skipChecks (tests, Dec 16): check numbers to leave out
      const fail = (n, msg) => { if (O.skipChecks && O.skipChecks.includes(n)) return; why.push(msg); failed.push(n); };
      if (budget < buy) fail(2, "One costs more than your cash per slot");
      else if (Q < minQty) fail(3, "Only " + Q + " fit your cash, buy limit and fill time (min " + minQty + ")");
      if (Math.min(VL, VH) * ref < minGp) fail(4, "Only " + gp(Math.min(VL, VH) * ref) + " gp traded on the quieter side in 4h (min " + gp(minGp) + ")");
      if (VL < minVol || VH < minVol) fail(5, "Thin: " + full(VL) + " sold / " + full(VH) + " bought in 4h (min " + minVol + " each)");
      if (margin < 2 || margin / buy < 0.005) fail(6, "Margin too small");
      if (Q >= 1 && (fillQ < 1 || fillH > maxFill)) fail(7, "Takes ~" + hrs(fillH) + " to fill, over your " + maxFill + "h limit");
      if (age >= 7200) fail(8, "One side hasn't traded in the last 2 hours");
      // a margin far wider than the item's typical spread over the day is usually a spike or a dead market
      if (r.cons != null && r.cons < 0.5) fail(9, "Margin is over twice its 24h average spread (" + full(margin24) + " gp), likely a spike");
      if (jump) fail(10, "Price moved sharply in the last hour, wait for it to settle");
      if (crash > 0.25) fail(11, "Selling price down " + Math.round(crash * 100) + "% in the last 3–4 hours");
      if (swing > 0.25) fail(12, "Hourly prices swung " + Math.round(swing * 100) + "% over the last 4 hours");
      // logged only: the tag shows where the 6h fall would have failed check 13
      if (drift > 0.5 * margin && margin > 0) fail(13, "Falling ~" + (-slope * 100).toFixed(1) + "% an hour over the last " + slopeWin + ": over a ~" + hrs(holdH) + " hold that eats " + Math.round(100 * drift / margin) + "% of the margin");
      if (margin > 0 && evMargin <= 0 && !failed.includes(13)) fail(14, "Expected to lose money: " + pct(1 - pSell, 0) + " chance the listing doesn't sell in " + hrs(checkH) + ", and cutting the price to get out then costs ~" + gp(unwind) + " each");
      // tests, off by default (Dec 12, Hardcore Iron ore: picked at 15:45 while down 19% over the day; it kept falling
      // from 77 to 47 by the next morning): fall24 = the most a 24h fall may be (0.1 = 10%); thinHi "skip" = leave out
      // items nobody has bought in the past hour
      if (O.fall24 != null && r.trend != null && r.trend < -O.fall24) fail(15, "Down " + Math.round(-r.trend * 100) + "% over 24h");
      if (THIN_HI === "skip" && thinHi) fail(16, "Hardly anyone bought it in the last hour");
      // test (settings thinLo "skip", off; Dec 15, Edd: "not buying items a lot of the time"): leave out items whose
      // sellers' side was thin in the past hour (about half of his bids that got nothing in 30 minutes were on items
      // where no seller traded at all in that time)
      if (O.thinLo === "skip" && thinLo) fail(17, "Hardly anyone sold it in the last hour");
      // Dec 13 (Sam's testing plan, step 3), logged only and only when a test asks (settings.logNear): how close the item
      // came to each filter line, as value ÷ line, so the test can see what sits just past it. Over 1 fails checks 7, 8,
      // 11, 12, 13; under 1 fails checks 3, 4, 5, 6, 9, 14 (14: expected margin ÷ margin, fails at 0 or less)
      if (O.logNear) r.near = { 3: Q / minQty, 4: Math.min(VL, VH) * ref / minGp, 5: Math.min(VL, VH) / minVol, 6: margin / buy / 0.005,
        7: fillH / maxFill, 8: age / 7200, 9: r.cons == null ? null : r.cons / 0.5, 10: jump ? 1 : 0, 11: crash / 0.25, 12: swing / 0.25,
        13: margin > 0 ? drift / (0.5 * margin) : null, 14: margin > 0 ? evMargin / margin : null };
      r.jumpSize = jumpSize; r.swingF = swing; r.slideF = margin > 0 ? Math.max(0, drift) / margin : null; r.evF = margin > 0 ? evMargin / margin : null;
      r.ok = !why.length;
      return r;
  }
  // ---- price break (Dec 7, logged only, no effect on the ranking or prices yet) ----
  // A "break" is when both sides of the market moved to a new level inside the 4h window and stayed there: every
  // trade since the break sits on the other side of where sellers (for a fall) or buyers (for a rise) traded before it.
  // Bucket of sand: buyers paid 280–285 until a 32.6k dump at 16:15, then both sides sat at 248–250, but a thin last
  // hour sent the listing back to the 4h average (275), mostly pre-dump prices. Logged: where the break was, the
  // levels either side, and the prices the screener would use if it anchored to the trades since the break
  // (lvlBuy / lvlSell), so the backtest can score that against the current prices before anything changes.
  function levelBreak(r, id, C, buy, sell) {
    r.lvlDir = 0; r.lvlAge = null; r.lvlGap = null; r.lvlBuy = null; r.lvlSell = null; r.lvlPost = null;
    const bl = []; for (const [t, b] of C.fiveE) { const x = b[id]; if (x && t > C.lastFive - LVL.WIN) bl.push([t, x]); }
    if (bl.length < 2 * LVL.MIN_BLOCKS) return;
    bl.sort((a, b) => a[0] - b[0]);
    const side = (arr, p, v) => { let s_ = 0, n = 0, V = 0; for (const [, x] of arr) if (x[p] && x[v]) { s_ += x[p] * x[v]; V += x[v]; n++; } return { p: V ? s_ / V : null, n, V }; };
    let best = null;
    for (let i = 1; i < bl.length; i++) {
      const t = bl[i][0]; if (t - bl[0][0] < LVL.MIN_SIDE || C.lastFive - t < LVL.MIN_SIDE - 300) continue;
      const pre = bl.slice(0, i), post = bl.slice(i);
      const pL = side(pre, "avgLowPrice", "lowPriceVolume"), pH = side(pre, "avgHighPrice", "highPriceVolume");
      const qL = side(post, "avgLowPrice", "lowPriceVolume"), qH = side(post, "avgHighPrice", "highPriceVolume");
      if (pL.n < LVL.MIN_BLOCKS || pH.n < LVL.MIN_BLOCKS || qL.n < LVL.MIN_BLOCKS || qH.n < 1) continue;
      // nearly every post-break trade on the far side of the old level, not just the average (one stray print allowed
      // in ten)
      const postPx = post.flatMap(([, x]) => [x.avgLowPrice, x.avgHighPrice]).filter((p) => p), ok = Math.ceil((1 - LVL.STRAY) * postPx.length);
      const preMid = (pL.p + pH.p) / 2, postMid = (qL.p + qH.p) / 2, gap = postMid / preMid - 1;
      let dir = 0;
      if (postPx.filter((p) => p <= pL.p).length >= ok && gap <= -LVL.MIN_GAP && preMid - postMid >= LVL.MIN_GP) dir = -1;
      else if (postPx.filter((p) => p >= pH.p).length >= ok && gap >= LVL.MIN_GAP && postMid - preMid >= LVL.MIN_GP) dir = 1;
      if (dir && (!best || Math.abs(gap) > Math.abs(best.gap))) best = { dir, t, gap, qL, qH };
    }
    if (!best) return;
    r.lvlDir = best.dir; r.lvlAge = (C.lastFive - best.t) / 60; r.lvlGap = best.gap; r.lvlPost = [best.qL.p, best.qH.p];
    // anchored prices: never above the current ones (a rise leaves them as they are; only the fall is the risk)
    const step = (p) => p >= 100 ? 1 : 0;
    r.lvlBuy = Math.min(buy, Math.round(best.qL.p) + step(best.qL.p));
    r.lvlSell = Math.min(sell, Math.round(best.qH.p) - step(best.qH.p));
  }
  // ---- new-factors spec, measures 1–5 and F2: computed and logged, no effect on the ranking yet ----
  function newMeasures(r, id, C, conv) {
    const { fives, recent, recent2, hours, share } = C;
    // Dec 7 measures (logged only): buyer activity, how steady sellers' prices are, buyers' direction, stack vs demand
    let a4 = 0, a1 = 0; const sp = [], bp = [];
    for (const [t, b] of C.fiveE) { const x = b[id]; if (!x) continue;
      if (x.highPriceVolume) { a4++; if (t > C.lastFive - 3600) a1++; if (x.avgHighPrice && t > C.lastFive - 3 * 3600) bp.push([t / 3600, Math.log(x.avgHighPrice)]); }
      if (x.lowPriceVolume && x.avgLowPrice) sp.push([x.avgLowPrice, x.lowPriceVolume]); }
    r.buyAct = a4; r.buyAct1 = a1;
    const L = S.latest[id]; r.buyAge = L && L.highTime ? Math.max(0, (C.now - L.highTime) / 60) : null;
    if (sp.length >= 3) { const V = sp.reduce((q, x) => q + x[1], 0), m = sp.reduce((q, x) => q + x[0] * x[1], 0) / V;
      r.sellSpread = Math.sqrt(sp.reduce((q, x) => q + x[1] * (x[0] - m) ** 2, 0) / V) / m; } else r.sellSpread = null;
    r.buyDir = bp.length >= 4 ? theilSen(bp) : null;
    r.sizeH = r.Q > 0 && r.VH > 0 ? r.Q / (r.VH / 4) : null;
    // measure 1 (version A, market-wide): expected volume over each leg's window ÷ the last 4 hours
    r.rhoL = C.rhoL; r.rhoH = C.rhoH;
    // measure 2: steadiness. N_eff = 1 ÷ Σ(share of each 5-minute block)²; 48 = perfectly even, 1 = all in one block
    const conc = (k) => { let V = 0; const vs = []; for (const b of fives) { const v = (b[id] && b[id][k]) || 0; vs.push(v); V += v; }
      if (!V) return null; let h = 0, mx = 0; for (const v of vs) { const q = v / V; h += q * q; mx = Math.max(mx, q); } return { neff: 1 / h, max: mx }; };
    const cL = conc("lowPriceVolume"), cH = conc("highPriceVolume");
    r.neffL = cL ? cL.neff : null; r.neffH = cH ? cH.neff : null; r.maxL = cL ? cL.max : null; r.maxH = cH ? cH.max : null;
    r.steady = cL && cH ? Math.min(cL.neff, cH.neff) / 48 : null;
    r.veffL = cL ? r.VL * Math.min(1, cL.neff / NF.N_REF) : null; r.veffH = cH ? r.VH * Math.min(1, cH.neff / NF.N_REF) : null;
    if ((cL && cL.max > NF.DUMP_SHARE) || (cH && cH.max > NF.DUMP_SHARE)) r.chips.push(["warn", "one-off dump"]);
    // measure 4: flow imbalance. I = (buys − sells) ÷ (buys + sells), last hour (or 2) vs the 24h mix
    const units = (bs) => { let h = 0, l = 0; for (const b of bs) { const x = b[id]; if (!x) continue; h += x.highPriceVolume || 0; l += x.lowPriceVolume || 0; } return [h, l]; };
    let [h1, l1] = units(recent); if (h1 + l1 < NF.IMB_MIN_UNITS) [h1, l1] = units(recent2);
    const [h24, l24] = units(hours);
    r.flowNow = h1 + l1 >= NF.IMB_MIN_UNITS ? (h1 - l1) / (h1 + l1) : null; r.flow24 = h24 + l24 > 0 ? (h24 - l24) / (h24 + l24) : null;
    r.flow = r.flowNow != null && r.flow24 != null ? r.flowNow - r.flow24 : null;
    // measure 3: margin persistence. Share of two-sided hours where avg instant-buy (after tax and fee) − avg instant-sell ≥ margin
    const persistOf = (pairs, need) => { if (!(r.margin > 0)) return null; let n = 0, ok = 0; for (const [lo, hi] of pairs) if (lo && hi) { n++; if (net(hi, id) - conv - lo >= r.margin) ok++; } return n >= need ? ok / n : null; };
    r.persist24 = persistOf(hours.map((b) => [b[id] && b[id].avgLowPrice, b[id] && b[id].avgHighPrice]), 8);
    const h7 = S.hist7 && S.hist7.items && S.hist7.items[id];
    r.persist = h7 ? persistOf(h7[0].map((lo, i) => [lo, h7[1][i]]), 24) : null;
    if (r.persist != null && r.persist < NF.PERSIST_TAG) r.chips.push(["warn", "margin rarely seen"]);
    // measure 5: crash risk from 7 days of two-sided hourly mids, over the hold H = buy time + sell time (2–24h)
    r.crash = r.q05 = r.worst = r.worstAt = null; r.crashH = null;
    if (h7 && r.margin > 0 && r.Q > 0) {
      const tb = r.Q / (share * r.VL / 4), ts_ = r.Q / (share * r.VH / 4), H = Math.min(24, Math.max(2, Math.round(tb + ts_)));
      const mid = new Map(); S.hist7.ts.forEach((t, i) => { if (h7[0][i] && h7[1][i]) mid.set(t, Math.log((h7[0][i] + h7[1][i]) / 2)); });
      const rets = []; let worst = null;
      for (const [t, m] of mid) { const m2 = mid.get(t + H * 3600); if (m2 != null) { const x = m2 - m; rets.push(x); if (!worst || x < worst[0]) worst = [x, t]; } }
      r.crashH = H;
      if (rets.length >= 20) { rets.sort((a, b) => a - b); r.q05 = pctl(rets, 0.05); r.crash = Math.max(0, -r.q05) * r.buy / r.margin; r.worst = worst[0]; r.worstAt = worst[1]; }
      if (worst && Math.exp(worst[0]) - 1 < -NF.CRASH_TAG) r.chips.push(["bad", "crashed this week"]);
    }
    // Dec 20 (Sam, from a "quant models" chart): three measures from the same 7 days of two-sided hourly mids, weight 0
    // until tested (tools/analysis/factor-table.js, factor-curves.js).
    //  snapH (Ornstein-Uhlenbeck): hours for a move away from the week's average to halve; from the hour-to-hour pull back
    //    phi (x(t+1) ≈ phi·x(t), x = log mid − the week's mean log mid), half-life = ln ½ ÷ ln phi; phi ≤ 0 → ½ hour,
    //    phi ≥ 1 (no pull back) → 168 (a week)
    //  ewmaRisk (EWMA volatility, λ 0.94 an hour): recent-weighted hourly swing × √(hold hours) × buy ÷ margin, like crash
    //  impact (square-root market impact): the daily swing × √(quantity ÷ the quieter side's 24h units) × buy ÷ margin,
    //    the share of the margin an order that size is expected to move the price against you
    r.snapH = r.ewmaRisk = r.impact = null;
    if (h7) {
      const lm = []; S.hist7.ts.forEach((t, i) => { lm.push(h7[0][i] && h7[1][i] ? Math.log((h7[0][i] + h7[1][i]) / 2) : null); });
      const have = lm.filter((x) => x != null);
      if (have.length >= 48) {
        const mu = mean(have); let sxy = 0, sxx = 0, n = 0, v = null, sr = 0, sr2 = 0, nr = 0;
        for (let i = 0; i + 1 < lm.length; i++) { if (lm[i] == null || lm[i + 1] == null) continue;
          const a = lm[i] - mu, b = lm[i + 1] - mu, ret = lm[i + 1] - lm[i]; sxy += a * b; sxx += a * a; n++;
          v = v == null ? ret * ret : 0.94 * v + 0.06 * ret * ret; sr += ret; sr2 += ret * ret; nr++; }
        if (n >= 24 && sxx > 0) { const phi = sxy / sxx; r.snapH = phi <= 0 ? 0.5 : phi >= 1 ? 168 : Math.min(168, Math.max(0.5, Math.log(0.5) / Math.log(phi))); }
        const H = r.crashH || 4;
        if (v != null && r.margin > 0) r.ewmaRisk = Math.sqrt(v) * Math.sqrt(H) * r.buy / r.margin;
        const daySd = nr >= 24 ? Math.sqrt(Math.max(0, sr2 / nr - (sr / nr) ** 2)) * Math.sqrt(24) : null, side24 = Math.min(h24, l24);
        if (daySd != null && r.margin > 0 && r.Q > 0 && side24 > 0) r.impact = daySd * Math.sqrt(r.Q / side24) * r.buy / r.margin;
      }
    }
    // F2: cheapness relative to the market index (logged next to factor 8, which stays absolute for now)
    r.zRel = null; const ix = cache.index;
    if (h7 && ix) { const xs = []; ix.ts.forEach((t, i) => { const lo = h7[0][i], hi = h7[1][i]; if (lo && hi) xs.push(Math.log((lo + hi) / 2) - Math.log(ix.v[i])); });
      const s7 = sd(xs); if (xs.length >= 24 && s7) r.zRel = (Math.log(r.ref) - Math.log(ix.v[ix.v.length - 1]) - mean(xs)) / s7; }
  }
  function analyse() {
    if (S.hist7 && cache.index === undefined) cache.index = S.index || marketIndex(S.hist7);
    const C = ctx(), out = []; all = {};
    // settings afford "cap" (test, Dec 16, Sam): rank items costing up to the 25% cap, not just cash per slot
    const rankBudget = O.afford === "cap" ? Math.max(C.per, (C.capBase || C.cash) * MAX_PICK_SHARE) : C.per;
    for (const id in S.latest) { const r = evalItem(id, rankBudget, C); if (!r) continue; all[id] = r; if (r.ok) out.push(r); }
    const nat = all[561] ? all[561].buy : S.latest[561] && S.latest[561].high; cache.nat = nat || null;
    // alch floor: what high-alching returns as a share of the buy price, minus 1 (0 = alching gets your money back)
    for (const id in all) { const r = all[id], ha = S.map[id] && S.map[id].ha; r.alchFloor = ha && nat ? (ha - nat) / r.buy - 1 : -1; }
    applySeries();
    combos = makeCombos(C);
    score(out.concat(combos));
    rows = out;
    return out;
  }
  // fill the buy slots; each pick gets an even share of the cash still unspent, so money a limit-capped or
  // volume-capped item can't use rolls on to the next slot, then any remainder tops up the picks
  // decants and set unpacks as single picks: both legs must pass the same liquidity and stability checks as items
  function legOk(r, C) { return r && r.age < 7200 && !r.spike && !r.jump && r.swing <= 0.25 && r.crash <= 0.25 && Math.min(r.VL, r.VH) * r.ref >= C.minGp && r.VL >= C.minVol && r.VH >= C.minVol; }
  function sizeCombo(c, budget, C) {
    const share = C.share;
    if (c.kind === "decant") {
      const a = c.a, b = c.b, pdBuy = a.buy / a.doses;
      const doses = Math.floor(Math.min((a.limit || Infinity) * a.doses, share * a.VL * a.doses, share * b.VH * b.doses, budget / pdBuy));
      const nA = Math.floor(doses / a.doses), nB = Math.floor(nA * a.doses / b.doses); if (nB < 1) return null;
      const p4h = nB * net(b.sell, b.id) - nA * a.buy, fillH = Math.max(nA / (share * a.VL / 4), nB / (share * b.VH / 4));
      if (p4h <= 0 || fillH > C.maxFill || nA < C.minQty) return null;
      return Object.assign({}, c, { Q: nA, nB, buy: a.buy, sell: b.sell, p4h, fillH, ok: true,
        meta: "Decant to (" + b.doses + ") at Bob Barter, list " + full(nB) + " × (" + b.doses + ")" });
    }
    const st = c.set, pcs = c.pieces;
    const n = Math.floor(Math.min(st.limit || Infinity, share * st.VL, ...pcs.map((x) => share * x.VH), budget / st.buy)); if (n < Math.max(1, C.minQty)) return null;
    const gets = pcs.reduce((s_, x) => s_ + net(x.sell, x.id), 0), p4h = n * (gets - st.buy);
    const fillH = Math.max(n / (share * st.VL / 4), ...pcs.map((x) => n / (share * x.VH / 4)));
    if (p4h <= 0 || fillH > C.maxFill) return null;
    return Object.assign({}, c, { Q: n, buy: st.buy, sell: pcs.reduce((s_, x) => s_ + x.sell, 0), p4h, fillH, ok: true,
      meta: "Unpack at the GE clerk, list " + pcs.map((x) => x.name + " @ " + full(x.sell)).join(", ") });
  }
  function makeCombos(C) {
    const out = [], f2p = C.f2p;
    for (const d of decant()) {
      if (!legOk(d.a, C) || !legOk(d.b, C)) continue;
      const c = sizeCombo({ kind: "decant", id: "dec:" + d.base, legId: d.a.id, name: d.base + " (" + d.a.doses + ") → (" + d.b.doses + ")", a: d.a, b: d.b, roi: d.roi,
        liq: Math.min(d.a.liq, d.b.liq), trend: Math.min(d.a.trend ?? 0, d.b.trend ?? 0) }, C.per, C);
      if (c) out.push(c);
    }
    if (S.sets) {
      if (!cache.byName) { cache.byName = {}; for (const id in S.map) cache.byName[S.map[id].n.toLowerCase()] = id; }
      for (const name in S.sets) {
        const st = all[cache.byName[name.toLowerCase()]], pcs = S.sets[name].map((n) => all[cache.byName[n.toLowerCase()]]);
        if (!legOk(st, C) || pcs.some((x) => !legOk(x, C)) || (f2p && [st, ...pcs].some((x) => x.members))) continue;
        const gets = pcs.reduce((s_, x) => s_ + net(x.sell, x.id), 0); if (gets <= st.buy) continue;
        const c = sizeCombo({ kind: "set", id: "set:" + name, legId: st.id, name: name + " → pieces", set: st, pieces: pcs, roi: (gets - st.buy) / st.buy,
          liq: Math.min(st.liq, ...pcs.map((x) => x.liq)), trend: Math.min(st.trend ?? 0, ...pcs.map((x) => x.trend ?? 0)) }, C.per, C);
        if (c) out.push(c);
      }
    }
    return out;
  }
  function makePlan(ov) {
    // ov (Dec 17, Sam: two accounts): plan for one account: { cash, slots, capBase, locks } replace the settings' cash,
    // slots and 25% base, items leaves out decants and sets (the board's slots can't show them: Dec 22), weights ranks the items with that
    // set instead (bankWeights: Dec 23), and locks adds items to leave out (the other account's offers and picks)
    const C = ctx(); if (ov) { if (ov.cash != null) C.cash = +ov.cash || 0; if (ov.slots != null) C.slots = +ov.slots || 0;
      C.capBase = Math.max(C.cash, +ov.capBase || 0); C.per = C.slots ? C.cash / C.slots : 0; }
    const picks = []; let left = C.cash;
    const carry = (c, r) => Object.assign(r, { score: c.score, z: c.z, zBasis: c.zBasis, gapTrend: c.gapTrend, hist30: c.hist30 });
    // each slot takes the most profitable item at the cash it would get, from the top PICK_POOL by score only (Dec 7:
    // score × profit put the cash into big, expensive items with inflated profit estimates; overnight, choosing by
    // profit among the top 30 made Hardcore 8h +88k a run vs +27k, main game +95k vs −3.4m)
    const held = new Set((S.locks || []).concat((ov && ov.locks) || []).map(String)), elig = rows.filter((r) => !r.spike && !r.jump && !held.has(String(r.id)))
      .map((r) => [ov && ov.weights ? scoreWith(r, ov.weights) : r.score, r]).sort((a, b) => b[0] - a[0]).map((x) => x[1]).slice(0, PICK_POOL);
    const cut = elig.length ? elig[elig.length - 1].score : -Infinity, pool = ov && ov.items ? elig : elig.concat(combos.filter((c) => c.score >= cut)), used = new Set();
    const ev = (c, budget) => c.kind ? sizeCombo(c, budget, C) : evalItem(c.id, budget, C);
    const cap = (C.capBase || C.cash) * MAX_PICK_SHARE;
    while (picks.length < C.slots && left >= 1) {
      // the per-pick cap (Sam, Dec 9): no pick costs more than 25% of cash, top-ups included
      const budget = Math.min(cap, left / (C.slots - picks.length)); let best = null;
      for (const c of pool) { if (used.has(c.id)) continue;
        // afford "cap": an item one of which costs more than the even share may take up to the cap
        const b = O.afford === "cap" && c.buy > budget ? Math.min(cap, left) : budget;
        const r = ev(c, b); if (!r || !r.ok) continue;
        const val = r.p4h; if (!best || val > best.val) best = { c, r, val }; }
      if (!best) break;
      used.add(best.c.id); picks.push(carry(best.c, best.r)); left -= best.r.Q * best.r.buy;
    }
    for (let i = 0; i < picks.length && left >= 1; i++) {
      const p = picks[i], room = Math.min(left, cap - p.Q * p.buy); if (room < 1) continue;
      const r = ev(p, p.Q * p.buy + room);
      if (r && r.ok && r.Q > p.Q) { left -= r.Q * r.buy - p.Q * p.buy; picks[i] = carry(p, r); }
    }
    picks.forEach((p) => { if (!p.kind) all[p.id] = p; });
    return { picks, left };
  }
  // enrich with 7-day history and the HC-vs-main trend where we have the series
  function applySeries() {
    for (const id in S.series) { const r = all[id], s = S.series[id]; if (!r || !s.hc.length) continue;
      const last7 = s.hc.slice(-28).map((p) => p[1]), sd7 = sd(last7);
      if (sd7 && last7.length >= 8) { r.z = (r.ref - mean(last7)) / sd7; r.zBasis = "7d"; }
      r.hist30 = s.hc;
      if (s.main.length) { const mm = new Map(s.main), gaps = s.hc.filter((p) => mm.has(p[0])).map((p) => [p[0], p[1] / mm.get(p[0]) - 1]);
        if (gaps.length > 4) { const g = gaps[gaps.length - 1][1], g7 = (gaps.find((p) => p[0] >= gaps[gaps.length - 1][0] - 7 * 86400) || gaps[0])[1];
          r.gapTrend = Math.abs(g) < Math.abs(g7) ? "closing" : "widening"; } }
    }
  }
  function score(list) {
    const val = { profit: (r) => r.p4h, roi: (r) => r.roi, nowroi: (r) => r.nowRoi, msig: (r) => r.msig, entry: (r) => r.entry, cons: (r) => r.cons, cheap: (r) => r.z == null ? null : -r.z,
      main: (r) => r.gap == null ? null : -r.gap, speed: (r) => -r.fillH, liq: (r) => r.liq, trend: (r) => r.trend, alch: (r) => r.alchFloor,
      steady: (r) => r.steady, persist: (r) => r.persist, flow: (r) => r.flow, crash: (r) => r.crash == null ? null : -r.crash,
      buyAct: (r) => r.buyAct, buyAct1: (r) => r.buyAct1, buyFresh: (r) => r.buyAge == null ? null : -r.buyAge,
      sellTight: (r) => r.sellSpread == null ? null : -r.sellSpread, buyDir: (r) => r.buyDir, gpMargin: (r) => r.margin,
      sizeFit: (r) => r.sizeH == null ? null : -r.sizeH, volLim: (r) => r.limit > 0 && r.VL != null && r.VH != null ? Math.min(r.VL, r.VH) / r.limit : null,
      jumpF: (r) => r.jumpSize == null ? null : -r.jumpSize, swingF: (r) => r.swingF == null ? null : -r.swingF, slideF: (r) => r.slideF == null ? null : -r.slideF, evF: (r) => r.evF,
      snapF: (r) => r.snapH == null ? null : -r.snapH, ewmaF: (r) => r.ewmaRisk == null ? null : -r.ewmaRisk, impactF: (r) => r.impact == null ? null : -r.impact };
    const tot = FACTORS.reduce((s, [k]) => s + WT[k], 0);
    noWeights = !(tot > 0);
    list.forEach((r) => r.score = 0);
    for (const [k] of FACTORS) {
      const ranks = fractionalRanks(list.map((r) => ({ r, v: val[k](r) })).filter((x) => x.v != null && isFinite(x.v)));
      list.forEach((r) => { r["f_" + k] = ranks.has(r) ? ranks.get(r) : 0.5; r.score += WT[k] * r["f_" + k]; });
    }
    // every weight 0: no score (the page shows a settings warning). A sell spike is tagged and kept out of picks, but
    // its score is no longer halved (spec change 8)
    list.forEach((r) => { r.score = noWeights ? 0 : r.score / tot * 100; });
  }

  // ---- decanting ----
  function decant() {
    const cash = (+O.cash || 0), per = cash / (+O.slots || 4);
    const share = Math.min(1, Math.max(0.01, (+O.share || 100) / 100)), f2p = !!O.f2p;
    const groups = {};
    for (const id in all) { const r = all[id]; if (!r.dose || / mix/i.test(r.name)) continue;
      const m = r.name.match(/^(.*?)\s*\(([1-4])\)$/); if (!m) continue;
      (groups[m[1]] = groups[m[1]] || []).push(Object.assign({ doses: +m[2] }, r)); }
    const out = [];
    for (const base in groups) { const g = groups[base]; if (g.length < 2 || (f2p && g[0].members)) continue;
      let best = null;
      for (const a of g) for (const b of g) { if (a === b) continue;
        if (a.age > 3 * 3600 || b.age > 3 * 3600) continue;
        const pdBuy = a.buy / a.doses, pdSell = net(b.sell, b.id) / b.doses, each = pdSell - pdBuy; if (each <= 0) continue;
        const doses = Math.floor(Math.min((a.limit || Infinity) * a.doses, share * a.VL * a.doses, share * b.VH * b.doses, per / pdBuy));
        if (doses < b.doses) continue;
        const p4h = doses * each;
        if (!best || p4h > best.p4h) best = { base, a, b, pdBuy, pdSell, each, doses, p4h, cost: doses * pdBuy, roi: each / pdBuy };
      }
      if (best) out.push(best);
    }
    return out;
  }

  // ---- rendering ----

  function alchRows(maxPrice) {
    const nr = all[561] ? all[561].buy : S.latest[561] && S.latest[561].high; cache.nat = nr || null; if (!nr) return [];
    const C = ctx(), maxP = (+maxPrice || Infinity), VL = {};
    for (const b of C.fives) for (const id in b) { const x = b[id]; if (x.lowPriceVolume) VL[id] = (VL[id] || 0) + x.lowPriceVolume; }
    const out = [];
    for (const id in S.latest) {
      const it = S.map[id], L = S.latest[id]; if (!it || !it.ha || !L.low || (C.f2p && it.m) || C.now - L.lowTime > 3 * 3600) continue;
      const r = all[id], buy = r ? r.buy : L.low; if (buy > maxP) continue;
      const each = it.ha - buy - nr; if (each <= 0) continue;
      const n = Math.floor(Math.min(it.l || Infinity, C.share * (VL[id] || 0), C.cash / buy)); if (n < 1) continue;
      out.push({ id, name: it.n, buy, ha: it.ha, each, limit: it.l, n, p4h: n * each, cost: n * buy, hrs: n / 1200, thin: !r });
    }
    return out;
  }

  function sidePx(id, side) {
    const r = all[id], L = S.latest[id], now = Date.now() / 1000; if (!L) return null;
    let v24 = 0; for (const b of S.hour.values()) { const x = b[id]; if (x) v24 += (side === "buy" ? x.lowPriceVolume : x.highPriceVolume) || 0; }
    if (r && r.age < 3 * 3600) return { id, p: side === "buy" ? r.buy : r.sell, vol: side === "buy" ? r.VL : r.VH, age: now - (side === "buy" ? L.lowTime : L.highTime), limit: r.limit, name: r.name };
    const p = side === "buy" ? L.low : L.high, t = side === "buy" ? L.lowTime : L.highTime;
    if (!p || now - t > 86400) return null;
    return { id, p, vol: v24 / 6, age: now - t, limit: S.map[id].l, name: S.map[id].n };
  }
  function itemSets() {
    if (!S.sets) return [];
    const cash = (+O.cash || 0), slots = +O.slots || 4, per = cash / slots;
    const share = Math.min(1, Math.max(0.01, (+O.share || 100) / 100)), f2p = !!O.f2p;
    if (!cache.byName) { cache.byName = {}; for (const id in S.map) cache.byName[S.map[id].n.toLowerCase()] = id; }
    const out = [];
    for (const name in S.sets) {
      const sid = cache.byName[name.toLowerCase()], pids = S.sets[name].map((n) => cache.byName[n.toLowerCase()]);
      if (!sid || pids.some((x) => !x) || (f2p && [sid, ...pids].some((x) => S.map[x].m))) continue;
      // pack: buy every piece, sell the set
      { const pcs = pids.map((x) => sidePx(x, "buy")), st = sidePx(sid, "sell");
        if (st && pcs.every((x) => x) && pids.length <= slots) {
          const cost = pcs.reduce((s, x) => s + x.p, 0), each = net(st.p, sid) - cost;
          const n = Math.floor(Math.min(...pcs.map((x) => Math.min(x.limit || Infinity, share * x.vol)), share * st.vol, per * pids.length / cost));
          if (each > 0 && n >= 1) out.push({ name, dir: "Pieces → set", cost, gets: st.p, each, n, slotsUsed: pids.length, age: Math.max(st.age, ...pcs.map((x) => x.age)),
            how: "Buy " + pcs.map((x) => x.name + " @ " + full(x.p)).join(", ") + "; list set @ " + full(st.p) }); } }
      // unpack: buy the set, sell every piece
      { const st = sidePx(sid, "buy"), pcs = pids.map((x) => sidePx(x, "sell"));
        if (st && pcs.every((x) => x)) {
          const gets = pcs.reduce((s, x) => s + net(x.p, x.id), 0), each = gets - st.p;
          const n = Math.floor(Math.min(st.limit || Infinity, share * st.vol, ...pcs.map((x) => share * x.vol), per / st.p));
          if (each > 0 && n >= 1) out.push({ name, dir: "Set → pieces", cost: st.p, gets, each, n, slotsUsed: 1, age: Math.max(st.age, ...pcs.map((x) => x.age)),
            how: "Buy set @ " + full(st.p) + "; list " + pcs.map((x) => x.name + " @ " + full(x.p)).join(", ") }); } }
    }
    out.forEach((o) => { o.roi = o.each / o.cost; o.p4h = o.n * o.each; });
    return out;
  }

  function idByName(name) { if (!cache.byName) { cache.byName = {}; for (const id in S.map) cache.byName[S.map[id].n.toLowerCase()] = id; } return cache.byName[String(name).toLowerCase()]; }
  return {
    analyse, makePlan, evalItem, ctx, decant, itemSets, alchRows, idByName, tax, net, fee, isMain,
    get noWeights() { return noWeights; }, get all() { return all; }, get rows() { return rows; }, get combos() { return combos; }, get nat() { return cache.nat; }, get index() { return cache.index || null; }
  };
}
return { engine, fractionalRanks, FACTORS, WORLD_W, HC_PREV, defaultWeights, bankWeights, scoreWith, BIG_BANK, weightGap, NF, marketIndex, CHECKIN_H, LADDER, MAX_PICK_SHARE, LVL, BOND: "13190", walk, mean, sd, median, theilSen, gp, full, pct, sgn, hrs };
});
