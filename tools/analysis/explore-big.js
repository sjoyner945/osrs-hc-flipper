#!/usr/bin/env node
/* Dec 12 (Sam: "there must be profitable ways to trade" big items, main game). From the raw five-minute prices, not the
   screener: every 30 minutes, every item whose buy limit × price is 20m+ and that traded on both sides in at least 6 of
   the last 48 five-minute blocks. Trading styles (per unit, all of the trading at our price):
     bid  = the last hour's sellers' VWAP × (1 − d), d = 0, 1, 2, 3, 5%  (lower = wait for a dump)
     list = bid × (1 + m), m = 3, 4, 6, 8%  or  "mkt" = the last hour's buyers' VWAP at fill (what the screener lists at)
     the bid has 4h to fill; the listing then has 8h or 20h to sell; unsold is valued at the sellers' price at the end
   GE tax on the sale (2%, max 5m, exempt items free). Per entry it also records new measures for the factor study.
   Writes /home/claude/explore-big.json. Usage: node tools/analysis/explore-big.js <data-dir> */
"use strict";
const R = require("./replay.js");
const dir = process.argv[2], ctx = R.load(dir, "main"), ts = ctx.own.ts, meta = ctx.meta, exempt = new Set(meta.exempt.map(String));
const net = (p, id) => exempt.has(String(id)) ? p : p - Math.min(Math.floor(p * 0.02), 5e6);
const B = 300, H = 3600;
// per item series: arrays aligned to ts
const idx = new Map(ts.map((t, i) => [t, i])), S = {};
for (let i = 0; i < ts.length; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) { s = S[id] = { lo: new Float64Array(ts.length).fill(NaN), lv: new Float64Array(ts.length), hi: new Float64Array(ts.length).fill(NaN), hv: new Float64Array(ts.length) }; }
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const vwap = (s, k, kv, i0, i1) => { let a = 0, v = 0; for (let i = Math.max(0, i0); i < i1; i++) if (!isNaN(s[k][i])) { a += s[k][i] * s[kv][i]; v += s[kv][i]; } return v ? a / v : null; };
const sum = (s, kv, i0, i1) => { let v = 0; for (let i = Math.max(0, i0); i < i1; i++) v += s[kv][i]; return v; };
const cnt = (s, k, i0, i1) => { let n = 0; for (let i = Math.max(0, i0); i < i1; i++) if (!isNaN(s[k][i])) n++; return n; };
const median = (a) => { a = a.filter((x) => x != null && isFinite(x)).sort((p, q) => p - q); return a.length ? a[a.length >> 1] : null; };
const D = [0, 0.01, 0.02, 0.03, 0.05], M = [0.03, 0.04, 0.06, 0.08, "mkt"], WB = 4 * H, WS = [8 * H, 20 * H];
const t0 = ts[0] + 24 * H, out = [];
for (let t = Math.ceil(t0 / 1800) * 1800; t + WB + 8 * H <= ts[ts.length - 1] + B; t += 1800) {
  const i = idx.get(t); if (i == null) continue;
  const i4 = i - 48, i1 = i - 12, i24 = i - 288;
  for (const id in S) {
    if (id === "13190") continue;   // bonds: a GE-bought bond needs a 10% fee before resale
    const it = meta.map[id]; if (!it || !it.l) continue; const s = S[id];
    const lo1 = vwap(s, "lo", "lv", i1, i), hi1 = vwap(s, "hi", "hv", i1, i); if (!lo1 || !hi1) continue;
    if (it.l * lo1 < 20e6) continue;
    const both4 = (() => { let n = 0; for (let k = Math.max(0, i4); k < i; k++) if (!isNaN(s.lo[k]) && !isNaN(s.hi[k])) n++; return n; })();
    if (cnt(s, "lo", i4, i) < 6 || cnt(s, "hi", i4, i) < 6) continue;
    // measures at t
    const lo24 = [], hi24 = [], hourly = [];
    for (let k = Math.max(0, i24); k < i; k++) { if (!isNaN(s.lo[k])) lo24.push(s.lo[k]); if (!isNaN(s.hi[k])) hi24.push(s.hi[k]); }
    for (let h = 0; h < 24; h++) { const a = i - (h + 1) * 12, b = i - h * 12, l = vwap(s, "lo", "lv", a, b), x = vwap(s, "hi", "hv", a, b); if (l && x) hourly.push({ h, l, x, m: (l + x) / 2, sp: (x - l) / l, sv: sum(s, "lv", a, b), bv: sum(s, "hv", a, b) }); }
    const med24lo = median(lo24), min24 = Math.min(...lo24.concat(hi24)), max24 = Math.max(...lo24.concat(hi24)), mid = (lo1 + hi1) / 2;
    const mids = hourly.map((x) => x.m), mm = mids.length ? mids.reduce((a, b) => a + b, 0) / mids.length : null;
    const sd = mids.length > 3 ? Math.sqrt(mids.reduce((a, b) => a + (b - mm) ** 2, 0) / (mids.length - 1)) / mm : null;
    const slope = (P) => { if (P.length < 4) return null; const mx = P.reduce((a, p) => a + p[0], 0) / P.length, my = P.reduce((a, p) => a + p[1], 0) / P.length; let c = 0, v = 0; for (const p of P) { c += (p[0] - mx) * (p[1] - my); v += (p[0] - mx) ** 2; } return v ? c / v / my : null; };
    const pts = hourly.map((x) => [-x.h, x.m]);
    const sv1 = sum(s, "lv", i1, i), bv1 = sum(s, "hv", i1, i), sv24 = sum(s, "lv", i24, i) / 24, bv24 = sum(s, "hv", i24, i) / 24;
    const f = {
      dip1h: med24lo ? (med24lo - lo1) / med24lo : null,                 // sellers' price now below its 24h median (+ = dipped)
      pos24: max24 > min24 ? (mid - min24) / (max24 - min24) : null,      // where the price sits in its 24h range (0 = low)
      sellSurge: sv24 ? sv1 / sv24 : null, buySurge: bv24 ? bv1 / bv24 : null,
      spreadNow: (hi1 - lo1) / lo1, spreadVsUsual: median(hourly.map((x) => x.sp)) ? ((hi1 - lo1) / lo1) / median(hourly.map((x) => x.sp)) : null,
      netSpread: (net(hi1, id) - lo1) / lo1, swing24: sd, spreadVsSwing: sd ? (net(hi1, id) - lo1) / lo1 / sd : null,
      both4: both4 / 48, trades4: (cnt(s, "lo", i4, i) + cnt(s, "hi", i4, i)) / 96, price: Math.log(lo1),
      trend6: slope(pts.filter((p) => p[0] > -6)), trend24: slope(pts), hour: new Date(t * 1000).getUTCHours(),
      gpLimit: Math.log(it.l * lo1), taxCapped: lo1 >= 250e6 ? 1 : 0
    };
    // outcomes
    const res = {};
    for (const d of D) {
      const bid = Math.floor(lo1 * (1 - d)) + 1; let fi = -1;
      for (let k = i; k < ts.length && ts[k] < t + WB; k++) if (!isNaN(s.lo[k]) && s.lo[k] <= bid) { fi = k; break; }
      for (const m of M) for (const ws of WS) {
        const key = d + "|" + m + "|" + ws / H;
        if (fi < 0) { res[key] = null; continue; }
        const list = m === "mkt" ? Math.max(bid + 1, Math.round(vwap(s, "hi", "hv", fi - 12, fi + 1) || hi1)) : Math.ceil(bid * (1 + m));
        let si = -1, last = bid, end = ts[fi] + ws;
        for (let k = fi + 1; k < ts.length && ts[k] < end; k++) { if (!isNaN(s.lo[k])) last = s.lo[k]; if (!isNaN(s.hi[k]) && s.hi[k] >= list) { si = k; break; } }
        if (ts[ts.length - 1] + B < end && si < 0) { res[key] = undefined; continue; }   // window not over in the data
        res[key] = si >= 0 ? (net(list, id) - bid) / bid : (net(last, id) - bid) / bid;
        res[key + "|s"] = si >= 0 ? 1 : 0;
      }
    }
    out.push({ t, id, f, r: res });
  }
}
require("fs").writeFileSync("/home/claude/explore-big.json", JSON.stringify(out));
console.log(out.length + " item-entries, " + new Set(out.map((x) => x.id)).size + " items, " + new Set(out.map((x) => x.t)).size + " entry times");
