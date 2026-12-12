#!/usr/bin/env node
/* Dec 12 (Sam, after Hardcore coal's 09:00 dump: 32k sold at ~107, 16k bought at ~60, back to 214 in ten minutes).
   Scans every item's five-minute trades for dumps and what came after. Reference = median of every five-minute price
   (both sides) in the 2h before, from at least 8 windows. A dump window: a side's average price ≥ `minDepth` below the
   reference, worth ≥ 100k at the reference. Back-to-back windows of one item are one event. After the event: the
   median price 15, 30, 60 and 120 minutes on, against the reference. A standing bid d below the reference (set before,
   so no hindsight) catches the units that sellers sold into bids at or below it (capped at the 4h buy limit), sold at
   the median price 30–60 minutes after (Hardcore, no tax); the sellers' side only, as a cheap listing is bought by
   whoever's bid is best. Averages per window, so it is an upper bound on what one trader gets.
   Usage: node tools/analysis/dumps.js <data-dir> [hc|main] [--json out] */
"use strict";
const R = require("./replay.js");
const args = process.argv.slice(2), dir = args[0], mode = args[1] && !args[1].startsWith("--") ? args[1] : "hc";
const ctx = R.load(dir, mode), ts = ctx.own.ts, meta = ctx.meta, N = ts.length, minDepth = 0.2;
const name = (id) => (meta.map[id] && meta.map[id].n) || id;
const S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { if (!a.length) return null; a.sort((p, q) => p - q); return a[a.length >> 1]; };
const prices = (s, i0, i1) => { const a = []; for (let i = Math.max(0, i0); i < Math.min(N, i1); i++) { if (!isNaN(s.lo[i])) a.push(s.lo[i]); if (!isNaN(s.hi[i])) a.push(s.hi[i]); } return a; };
const events = [];
for (const id in S) {
  const s = S[id], lim = (meta.map[id] && meta.map[id].l) || null; let ev = null;
  for (let i = 24; i < N; i++) {
    const p = prices(s, i - 24, i); if (p.length < 8) { ev = null; continue; }
    const ref = ev ? ev.ref : med(p);
    const dl = !isNaN(s.lo[i]) && s.lo[i] <= ref * (1 - minDepth) && s.lv[i] * ref >= 1e5, dh = !isNaN(s.hi[i]) && s.hi[i] <= ref * (1 - minDepth) && s.hv[i] * ref >= 1e5;
    if (dl || dh) {
      if (!ev) { ev = { id, name: name(id), start: ts[i], ref, lim, low: Infinity, lv: 0, hv: 0, win: [] }; events.push(ev); }
      ev.end = ts[i]; ev.iEnd = i; ev.low = Math.min(ev.low, dl ? s.lo[i] : Infinity, dh ? s.hi[i] : Infinity);
      if (dl) ev.lv += s.lv[i]; if (dh) ev.hv += s.hv[i]; ev.win.push([ts[i], dl ? s.lo[i] : null, dl ? s.lv[i] : 0, dh ? s.hi[i] : null, dh ? s.hv[i] : 0]);
    } else ev = null;
  }
}
for (const e of events) {
  const s = S[e.id], i = e.iEnd + 1;
  const after = (m0, m1) => med(prices(s, i + m0 / 5, i + m1 / 5));
  e.after = { m15: after(0, 15), m30: after(15, 30), m60: after(30, 60), m120: after(60, 120) };
  e.depth = 1 - e.low / e.ref; e.gp = (e.lv + e.hv) * e.ref;
  const exit = after(30, 60) || after(15, 30);
  e.catch = {};
  for (const d of [0.1, 0.2, 0.3, 0.5]) { const bid = Math.floor(e.ref * (1 - d)); let units = 0;
    for (const w of e.win) if (w[1] != null && w[1] <= bid) units += w[2];
    if (e.lim) units = Math.min(units, e.lim);
    e.catch[d] = { units, bid, profit: exit == null ? null : units * (exit - bid) }; }
  e.recovered = e.after.m30 != null ? (e.after.m30 - e.low) / (e.ref - e.low) : null;
  delete e.iEnd;
}
const done = events.filter((e) => e.after.m60 != null);
const days = (ts[N - 1] - ts[24]) / 86400;
console.log(`${events.length} dump events in ${days.toFixed(1)} days (${(events.length / days).toFixed(0)}/day), ${new Set(events.map((e) => e.id)).size} items`);
const bucket = (L, f) => { const m = {}; for (const e of L) { const k = f(e); m[k] = (m[k] || 0) + 1; } return m; };
console.log("depth:", JSON.stringify(bucket(events, (e) => e.depth >= 0.5 ? "50%+" : e.depth >= 0.3 ? "30-50%" : "20-30%")));
console.log("size at normal price:", JSON.stringify(bucket(events, (e) => e.gp >= 10e6 ? "10m+" : e.gp >= 1e6 ? "1-10m" : "100k-1m")));
console.log("length:", JSON.stringify(bucket(events, (e) => e.win.length === 1 ? "5 min" : e.win.length <= 3 ? "10-15 min" : "20 min+")));
console.log("by hour (London):", JSON.stringify(bucket(events, (e) => new Date(e.start * 1000).getUTCHours())));
console.log("by day:", JSON.stringify(bucket(events, (e) => new Date(e.start * 1000).toISOString().slice(5, 10))));
const q = (a, p) => { a = a.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.floor(p * (a.length - 1))] : null; };
for (const k of ["m15", "m30", "m60", "m120"]) { const r = done.map((e) => e.after[k] == null ? null : e.after[k] / e.ref);
  console.log(`price ${k.slice(1)} min after, vs normal: median ${(q(r, 0.5) * 100).toFixed(0)}%, quarter of events below ${(q(r, 0.25) * 100).toFixed(0)}%, tenth below ${(q(r, 0.1) * 100).toFixed(0)}%`); }
for (const d of [0.1, 0.2, 0.3, 0.5]) { const C = done.filter((e) => e.catch[d].units > 0 && e.catch[d].profit != null);
  const p = C.reduce((a, e) => a + e.catch[d].profit, 0), lost = C.filter((e) => e.catch[d].profit < 0);
  console.log(`standing bid ${d * 100}% under normal: caught ${C.length} events, ${(p / 1e6).toFixed(1)}m in all (${(p / days / 1e6).toFixed(1)}m a day), ${lost.length} lost ${(lost.reduce((a, e) => a + e.catch[d].profit, 0) / 1e6).toFixed(1)}m`); }
const by = {}; for (const e of done) { const b = by[e.name] || (by[e.name] = { n: 0, gp: 0, p30: 0 }); b.n++; b.gp += e.gp; b.p30 += e.catch[0.3].profit || 0; }
console.log("most dumped (events, size, what a bid 30% under made):");
for (const [n, b] of Object.entries(by).sort((a, b) => b[1].p30 - a[1].p30).slice(0, 20)) console.log("  " + n.padEnd(26), b.n, (b.gp / 1e6).toFixed(1) + "m", (b.p30 / 1e6).toFixed(2) + "m");
const j = args.indexOf("--json"); if (j >= 0) require("fs").writeFileSync(args[j + 1], JSON.stringify({ from: ts[24], to: ts[N - 1], days, events }));
