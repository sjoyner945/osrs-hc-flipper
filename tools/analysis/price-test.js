#!/usr/bin/env node
/* Dec 16 (Sam: "bid slightly above the current bid price" / follow the flipper's level, ignore one-off spikes).
   Every 5 minutes, every item the screener prices (Hardcore, 30-minute check settings, 10m cash), two ways to price
   the same quantity Q:
     today  = the page's bid and listing (past-hour average / what could have been bought over 4h, then 1 gp step);
     level  = bid 1 gp above the middle sellers' price of the last 6 windows that had sellers' trades (within 2h), list
              1 gp below the middle buyers' price of the last 6 windows with buyers' trades (no step under 100 gp).
              Not enough recent windows: no trade. Listing at or below the bid: no trade.
     floor  = today's prices, but the bid never under the level bid and the listing never over the level listing.
   Groups: all = every item priced; same = items the level rule can price (all three compared on them); pass = items
   passing the screener's checks.
   Forward from the data, nothing assumed about queues: the bid buys every unit later sold at or under it (sellers into
   bids, or listings bought at or under it) for 4 hours, up to Q. What it buys is listed straight away and sells every
   unit later bought at or above the listing, until 8 hours after the start. Unsold stock is valued at the sellers'
   price at 8 hours (what dumping it would get). Hardcore, no tax. Totals only.
   Usage: node tools/analysis/price-test.js <data-dir> <out.json> [stepMin=5] */
"use strict";
const R = require("./replay.js");
const [dir, outFile, stepArg] = process.argv.slice(2), step = +(stepArg || 5) * 60, STRICT = process.env.FILL === "strict";
const ctx = R.load(dir, "hc"), ts = ctx.own.ts, N = ts.length, at = new Map(ts.map((t, i) => [t, i]));
const S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { a = a.slice().sort((p, q) => p - q); return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
function level(arr, vol, i) {          // middle price of the last 6 windows with trades on that side, within 2h before i
  const p = []; for (let k = i; k > i - 24 && k >= 0 && p.length < 6; k--) if (vol[k]) p.push(arr[k]);
  return p.length >= 3 ? med(p) : null;
}
function play(s, i0, Q, bid, list) {    // i0 = first window after the decision
  let bought = 0, sold = 0;
  const iBuyEnd = Math.min(N, i0 + 48), iEnd = Math.min(N, i0 + 96);
  for (let i = i0; i < iEnd; i++) {
    // STRICT (env FILL=strict): a trade at exactly our price is someone else's offer ahead of us in the queue, so only
    // trades through our price count (sold under our bid, bought over our listing)
    const lt = (a, b) => STRICT ? a < b : a <= b;
    if (i < iBuyEnd && bought < Q) { let v = 0; if (s.lv[i] && lt(s.lo[i], bid)) v += s.lv[i]; if (s.hv[i] && lt(s.hi[i], bid)) v += s.hv[i]; bought = Math.min(Q, bought + v); }
    if (sold < bought) { let v = 0; if (s.hv[i] && lt(list, s.hi[i])) v += s.hv[i]; if (s.lv[i] && lt(list, s.lo[i])) v += s.lv[i]; sold = Math.min(bought, sold + v); }
  }
  let exit = null; for (let i = iEnd - 1; i >= i0 && exit == null; i--) if (s.lv[i]) exit = s.lo[i];
  if (exit == null) exit = bid;
  return { bought, sold, profit: sold * (list - bid) + (bought - sold) * (exit - bid), spend: Q * bid };
}
const out = { days: {} };
const start = ts[0] + 24 * 3600, stop = ts[N - 1] - 8 * 3600;
let n = 0;
for (let t = Math.ceil(start / step) * step; t <= stop; t += step) {
  if (!at.has(t)) continue;
  const r = R.runAt(ctx, t, { cash: 10e6, slots: 8, checkH: 0.5, maxFill: 4 }); if (!r) continue;
  const i = at.get(t), day = new Date(t * 1000).toISOString().slice(0, 10), D = out.days[day] || (out.days[day] = {});
  for (const [id, x] of r.recs) {
    const s = S[id]; if (!s || !(x.Q > 0) || !x.buy || !x.list) continue;
    const pass = !x.failedChecks || !x.failedChecks.length;
    const lb = level(s.lo, s.lv, i), ll = level(s.hi, s.hv, i);
    const lvl = lb != null && ll != null ? { bid: Math.round(lb >= 100 ? lb + 1 : lb), list: Math.round(ll >= 100 ? ll - 1 : ll) } : null;
    const today = { bid: x.buy, list: x.list };
    const lv = lvl && lvl.list > lvl.bid ? lvl : null;
    // "floor": today's prices, but never bid under the sellers' level + 1 or list over the buyers' level − 1
    const fl = lvl ? { bid: Math.max(x.buy, lvl.bid), list: Math.min(x.list, lvl.list) } : today;
    const floor = fl.list > fl.bid ? fl : null;
    const rows = [["all|today", today], ["all|floor", floor]];
    if (lv) rows.push(["same|today", today], ["same|level", lv], ["same|floor", floor]);
    if (pass) rows.push(["pass|today", today], ["pass|floor", floor]);
    for (const [k, p] of rows) {
      const a = D[k] || (D[k] = { n: 0, priced: 0, Q: 0, bought: 0, sold: 0, profit: 0, spend: 0, anyFill: 0 });
      a.n++; if (!p) continue;
      const o = play(s, i + 1, x.Q, p.bid, p.list);
      a.priced++; a.Q += x.Q; a.bought += o.bought; a.sold += o.sold; a.profit += o.profit; a.spend += o.spend; if (o.bought > 0) a.anyFill++;
    }
  }
  if (++n % 100 === 0) { require("fs").writeFileSync(outFile, JSON.stringify(out)); console.error(new Date(t * 1000).toISOString(), n); }
}
require("fs").writeFileSync(outFile, JSON.stringify(out));
console.error("done", n);
