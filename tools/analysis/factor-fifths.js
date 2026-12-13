#!/usr/bin/env node
/* Testing plan step 2, scoring (Dec 13): for each factor, in each 4-hour window of start times, the trades (trade-test.js)
   are split into fifths by the factor's rank; the gap = top fifth's gp per slot-hour minus the bottom fifth's, shown per
   4 hours of one slot. "Windows won" = share of windows where the top fifth beat the bottom. Also each factor's rank
   correlation with gp per slot-hour across all trades.

   Usage: node tools/analysis/factor-fifths.js <out.json> <trades-*.json ...> */
"use strict";
const fs = require("fs");
const [out, ...files] = process.argv.slice(2);
const rank = (a) => { const ix = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]), r = new Array(a.length);
  for (let i = 0; i < ix.length;) { let j = i; while (j + 1 < ix.length && ix[j + 1][0] === ix[i][0]) j++; for (let k = i; k <= j; k++) r[ix[k][1]] = (i + j) / 2; i = j + 1; } return r; };
const corr = (x, y) => { const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let s = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) { s += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return sx && sy ? s / Math.sqrt(sx * sy) : 0; };
const res = {};
for (const f of files) {
  const d = JSON.parse(fs.readFileSync(f, "utf8")), K = d.keys, base = 7, rows = d.rows.filter((r) => r[3] > 0);
  const rate = (rs) => { const P = rs.reduce((s, r) => s + r[2], 0), H = rs.reduce((s, r) => s + r[3], 0); return H ? P / H : 0; };
  const wins = new Map(); for (const r of rows) { const w = Math.floor(r[0] / 14400); (wins.get(w) || wins.set(w, []).get(w)).push(r); }
  const all = rate(rows), fac = {};
  for (let k = 0; k < K.length; k++) {
    let gapSum = 0, n = 0, won = 0;
    for (const rs of wins.values()) {
      const xs = rs.filter((r) => r[base + k] != null); if (xs.length < 20) continue;
      xs.sort((a, b) => a[base + k] - b[base + k]); const m = Math.floor(xs.length / 5);
      const lo = xs.slice(0, m), hi = xs.slice(xs.length - m);
      if (lo[lo.length - 1][base + k] === hi[0][base + k]) continue;   // the factor doesn't separate items in this window
      const g = rate(hi) - rate(lo); gapSum += g; n++; if (g > 0) won++;
    }
    const xs = rows.filter((r) => r[base + k] != null);
    const rho = xs.length > 50 ? corr(rank(xs.map((r) => r[base + k])), rank(xs.map((r) => r[2] / r[3]))) : null;
    fac[K[k]] = { gap4h: n ? Math.round(4 * gapSum / n) : null, windows: n, won: n ? +(won / n).toFixed(2) : null, rho: rho == null ? null : +rho.toFixed(3) };
  }
  res[d.gap] = { trades: rows.length, gpPerSlot4h: Math.round(4 * all), factors: fac };
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
for (const g in res) {
  const fs_ = Object.entries(res[g].factors).filter(([, v]) => v.gap4h != null).sort((a, b) => b[1].gap4h - a[1].gap4h);
  console.log("\n" + g + "m: " + res[g].trades + " trades, " + res[g].gpPerSlot4h + " gp per slot per 4h");
  for (const [k, v] of fs_) console.log("  " + k.padEnd(10) + String(v.gap4h).padStart(7) + "  won " + Math.round(v.won * 100) + "% of " + v.windows + "  rho " + v.rho);
}
