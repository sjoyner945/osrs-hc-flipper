#!/usr/bin/env node
/* Dec 12 (Sam: "coal is a great example of what we're looking for"). Every Hardcore dump window (sellers sold ≥ 20%
   under the 2h median, worth ≥ 100k), described by features, with what bidding at the dump price 5 minutes later would
   have made (as dump-react.js: 30 minutes, half of what trades at or under the bid, buy limit, 3m, sold at the median
   30-120 minutes later). Features:
     volX     the dump window's units ÷ the median units per window over the 2h before (how unusual the selling was)
     live     share of the 24 windows before with trades on both sides (how liquid the item normally is)
     gap      the usual gap between the two sides before, as a share of the median (wide = two-tier item)
     wobble   how far prices moved around before (median absolute change window to window, as a share)
     slide    how far under the median the 20 minutes before already were
     depth    how far under the median the dump went
     back30   where the price was 30 minutes later, as a share of the median
   Usage: node tools/analysis/dump-features.js <data-dir> <out.json> */
"use strict";
const R = require("./replay.js");
const [dir, outFile] = process.argv.slice(2), ctx = R.load(dir, "hc"), ts = ctx.own.ts, N = ts.length, meta = ctx.meta;
const S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { if (!a.length) return null; a = a.slice().sort((p, q) => p - q); return a[a.length >> 1]; };
const prices = (s, i0, i1) => { const a = []; for (let i = Math.max(0, i0); i < Math.min(N, i1); i++) { if (!isNaN(s.lo[i])) a.push(s.lo[i]); if (!isNaN(s.hi[i])) a.push(s.hi[i]); } return a; };
const out = [];
for (const id in S) {
  const s = S[id], lim = (meta.map[id] && meta.map[id].l) || Infinity; let quiet = -1;
  for (let i = 24; i < N - 31; i++) {
    if (i <= quiet || isNaN(s.lo[i])) continue;
    const p = prices(s, i - 24, i); if (p.length < 8) continue;
    const ref = med(p);
    if (!(s.lo[i] <= ref * 0.8 && s.lv[i] * ref >= 1e5)) continue;
    quiet = i + 6;
    const vols = [], gaps = [], moves = []; let live = 0, prev = null;
    for (let k = i - 24; k < i; k++) { const v = s.lv[k] + s.hv[k]; vols.push(v);
      if (!isNaN(s.lo[k]) && !isNaN(s.hi[k])) { live++; gaps.push((s.hi[k] - s.lo[k]) / ref); }
      const m = !isNaN(s.lo[k]) ? s.lo[k] : !isNaN(s.hi[k]) ? s.hi[k] : null; if (m != null && prev != null) moves.push(Math.abs(m - prev) / ref); if (m != null) prev = m; }
    const b4 = prices(s, i - 4, i), after = prices(s, i + 5, i + 8);
    const bid = Math.floor(s.lo[i]); let units = 0; const cap = Math.min(lim, Math.floor(3e6 / bid));
    for (let j = i + 1; j < i + 7 && units < cap; j++) { let v = 0; if (!isNaN(s.lo[j]) && s.lo[j] <= bid) v += s.lv[j]; if (!isNaN(s.hi[j]) && s.hi[j] <= bid) v += s.hv[j]; units = Math.min(cap, units + 0.5 * v); }
    units = Math.floor(units);
    const ex = med(prices(s, i + 13, i + 31)) ?? bid;
    out.push({ id, name: (meta.map[id] && meta.map[id].n) || id, t: ts[i], ref: Math.round(ref), dumpAt: Math.round(s.lo[i]), units: s.lv[i], value: Math.round(s.lv[i] * ref),
      volX: +(s.lv[i] / Math.max(1, med(vols))).toFixed(1), live: +(live / 24).toFixed(2), gap: gaps.length ? +med(gaps).toFixed(3) : null, wobble: moves.length ? +med(moves).toFixed(3) : null,
      slide: b4.length ? +(1 - med(b4) / ref).toFixed(2) : null, depth: +(1 - s.lo[i] / ref).toFixed(2), back30: after.length ? +(med(after) / ref).toFixed(2) : null,
      bid, filled: units, exit: Math.round(ex), profit: Math.round(units * (ex - bid)) });
  }
}
require("fs").writeFileSync(outFile, JSON.stringify(out));
console.log(out.length, "dumps");
