#!/usr/bin/env node
/* Dec 12 (Sam: "how can I capture these drops when they happen rather than in advance"). A dump alarm, replayed on the
   five-minute trades: what if a phone alert went off when an item dumped, and Edd put a bid in a few minutes later?

   Reference = median of every five-minute price (both sides) in the 2h before, from at least 8 windows (as dumps.js).
   The alarm goes off in the first five-minute window where sellers sold ≥ `depth` below it, worth ≥ `size` at the
   reference (then quiet for that item for 30 minutes). Edd reacts `delay` minutes later: from then a bid sits for 30
   minutes and takes `share` of the units traded at or below it in each window (sellers selling into bids, and cheap
   listings being bought), up to the buy limit and 3m of cash, paying the bid. Bids: "dump" = the dump window's sellers'
   price; "above" = 30% of the way back up from it to the reference. Each fill is sold at the median price 30–120 minutes
   after the bid ends (or the sellers' price then if nothing traded). Hardcore, no tax. Totals only, plus the top items
   to the console.
   Usage: node tools/analysis/dump-react.js <data-dir> [--json out] */
"use strict";
const R = require("./replay.js");
const args = process.argv.slice(2), ctx = R.load(args[0], "hc"), ts = ctx.own.ts, N = ts.length, meta = ctx.meta;
const name = (id) => (meta.map[id] && meta.map[id].n) || id;
const S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { if (!a.length) return null; a.sort((p, q) => p - q); return a[a.length >> 1]; };
const prices = (s, i0, i1) => { const a = []; for (let i = Math.max(0, i0); i < Math.min(N, i1); i++) { if (!isNaN(s.lo[i])) a.push(s.lo[i]); if (!isNaN(s.hi[i])) a.push(s.hi[i]); } return a; };
const CASH = 3e6, HOLD = 6, SUDDEN = args.includes("--sudden");   // bid sits 6 windows (30 min)

function run(depth, size, delayMin, share, bidKind) {
  const lag = Math.round(delayMin / 5), out = [];
  for (const id in S) {
    const s = S[id], lim = (meta.map[id] && meta.map[id].l) || Infinity; let quiet = -1;
    for (let i = 24; i < N - HOLD - lag - 24; i++) {
      if (i <= quiet || isNaN(s.lo[i])) continue;
      const p = prices(s, i - 24, i); if (p.length < 8) continue;
      const ref = med(p);
      if (!(s.lo[i] <= ref * (1 - depth) && s.lv[i] * ref >= size)) continue;
      // Dec 12 (Avantoe seed): only sudden drops: in the 20 minutes before, prices were no more than half the depth under
      const b4 = prices(s, i - 4, i), sudden = !b4.length || med(b4) >= ref * (1 - depth / 2);
      if (SUDDEN && !sudden) continue;
      quiet = i + 6;
      const bid = Math.floor(bidKind === "dump" ? s.lo[i] : s.lo[i] + 0.3 * (ref - s.lo[i]));
      let units = 0; const cap = Math.min(lim, Math.floor(CASH / bid));
      const j0 = i + (lag === 0 ? 0 : lag);   // lag 0: Edd was there in the same five minutes
      for (let j = j0; j < j0 + HOLD && units < cap; j++) {
        let v = 0; if (!isNaN(s.lo[j]) && s.lo[j] <= bid) v += s.lv[j]; if (!isNaN(s.hi[j]) && s.hi[j] <= bid) v += s.hv[j];
        units = Math.min(cap, units + share * v);
      }
      units = Math.floor(units);
      const jx = j0 + HOLD, ex = med(prices(s, jx + 6, jx + 24)) ?? (() => { for (let k = jx + 24; k < N; k++) if (!isNaN(s.lo[k])) return s.lo[k]; return bid; })();
      out.push({ id, t: ts[i], i, ref, dumpAt: s.lo[i], dumpVol: s.lv[i], bid, units, exit: ex, profit: units * (ex - bid), sudden, before: b4.length ? med(b4) : null });
    }
  }
  return out;
}

const days = (ts[N - 1] - ts[24]) / 86400, res = [];
for (const depth of [0.25, 0.3, 0.4]) for (const size of [1e5, 2.5e5, 5e5, 1e6]) for (const delay of [0, 5, 10]) for (const bidKind of ["dump", "above"]) {
  const ev = run(depth, size, delay, 0.5, bidKind), hit = ev.filter((e) => e.units > 0), p = hit.reduce((a, e) => a + e.profit, 0);
  const lost = hit.filter((e) => e.profit < 0);
  const r = { depth, size, delay, bidKind, alarmsPerDay: ev.length / days, filledPerDay: hit.length / days, profitPerDay: p / days,
    lossPerDay: lost.reduce((a, e) => a + e.profit, 0) / days, lostShare: hit.length ? lost.length / hit.length : 0 };
  res.push(r);
  console.log(`down ${depth * 100}%+ worth ${size / 1e6}m+ | react ${delay} min | bid ${bidKind.padEnd(5)} | alarms ${r.alarmsPerDay.toFixed(0)}/day, filled ${r.filledPerDay.toFixed(1)}/day, profit ${(r.profitPerDay / 1e3).toFixed(0)}k/day (losers ${(r.lostShare * 100).toFixed(0)}%, ${(r.lossPerDay / 1e3).toFixed(0)}k/day)`);
  if (depth === 0.25 && size === 1e6 && delay === 5 && bidKind === "above") {
    const by = {}; for (const e of hit) { const b = by[e.id] || (by[e.id] = { n: 0, p: 0 }); b.n++; b.p += e.profit; }
    console.log("   by item (alarms filled, profit):", Object.entries(by).sort((a, b) => b[1].p - a[1].p).slice(0, 12).map(([id, b]) => name(id) + " " + b.n + " " + Math.round(b.p / 1e3) + "k").join(", "));
    console.log("   worst:", Object.entries(by).sort((a, b) => a[1].p - b[1].p).slice(0, 6).map(([id, b]) => name(id) + " " + b.n + " " + Math.round(b.p / 1e3) + "k").join(", "));
    const byDay = {}; for (const e of hit) { const k = new Date(e.t * 1000).toISOString().slice(5, 10); byDay[k] = (byDay[k] || 0) + e.profit; }
    console.log("   by day:", Object.entries(byDay).map(([k, v]) => k + " " + Math.round(v / 1e3) + "k").join(", "));
  }
}
// --events out.json: every alarm at 30% / 250k+ (without the sudden check), with its five-minute windows from 2h before
// to 2h after, whether the sudden check keeps it, and what bidding at the dump price 5 minutes later would have made
const ei = args.indexOf("--events");
if (ei >= 0) {
  const ev = run(0.3, 2.5e5, 5, 0.5, "dump").map((e) => { const s = S[e.id], w = [];
    for (let k = Math.max(0, e.i - 24); k < Math.min(N, e.i + 25); k++) w.push([ts[k] - e.t, isNaN(s.lo[k]) ? null : Math.round(s.lo[k]), s.lv[k], isNaN(s.hi[k]) ? null : Math.round(s.hi[k]), s.hv[k]]);
    return { id: e.id, name: name(e.id), limit: (meta.map[e.id] && meta.map[e.id].l) || null, t: e.t, ref: Math.round(e.ref), dumpAt: Math.round(e.dumpAt), dumpVol: e.dumpVol,
      before: e.before && Math.round(e.before), sudden: e.sudden, bid: e.bid, units: e.units, exit: Math.round(e.exit), profit: Math.round(e.profit), w }; });
  require("fs").writeFileSync(args[ei + 1], JSON.stringify(ev));
  console.log("events", ev.length, "kept", ev.filter((e) => e.sudden).length);
}
const j = args.indexOf("--json"); if (j >= 0) require("fs").writeFileSync(args[j + 1], JSON.stringify({ days, res }, null, 1));
