#!/usr/bin/env node
/* Dec 12: standing low bids on Hardcore, played with real slots. Items are chosen from dumps.js events before
   `split` (most profit for a bid `d` under normal, at least 3 events), then played after it: each chosen item holds one
   GE slot. At Edd's checks (every 30 min, 08:00–23:00 London; offers stay in overnight) an unfilled bid is moved to
   the current normal × (1 − d) (normal = median five-minute price of the past 2h); bought stock is listed at normal
   (the past 2h median) and the bid comes back once it has sold; a listing still unsold after 6h is sold to buyers at the
   sellers' last price. Fills from the real five-minute trades: a bid from sellers at or below it (all of their volume),
   a listing from buyers at or above it; the 4h buy limit caps each bid. Cash per bid: buy limit × bid (or `--cap`).
   Usage: node tools/analysis/dump-bids.js <data-dir> <dumps.json> [--split 2026-12-11] [--d 0.2] [--k 4] */
"use strict";
const R = require("./replay.js");
const args = process.argv.slice(2), opt = (k, v) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : v; };
const ctx = R.load(args[0], "hc"), ts = ctx.own.ts, N = ts.length, meta = ctx.meta, H = 3600;
const EV = JSON.parse(require("fs").readFileSync(args[1], "utf8")).events, split = Date.parse(opt("split", "2026-12-11") + "T00:00:00Z") / 1000;
const idx = new Map(ts.map((t, i) => [t, i])), S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { if (!a.length) return null; a.sort((p, q) => p - q); return a[a.length >> 1]; };
const normal = (s, i) => { const a = []; for (let k = Math.max(0, i - 24); k < i; k++) { if (!isNaN(s.lo[k])) a.push(s.lo[k]); if (!isNaN(s.hi[k])) a.push(s.hi[k]); } return a.length >= 8 ? med(a) : null; };
function play(id, d, from, to) {
  const s = S[id], lim = (meta.map[id] && meta.map[id].l) || 1e9, cap = +opt("cap", 0) || Infinity; let of = null, held = 0, cost = 0, profit = 0, trades = 0, lost = 0, cashPeak = 0;
  const buys = []; const checks = new Set(); for (let day = Math.floor(from / 86400) * 86400; day < to; day += 86400) for (let t = day + 8 * H; t < day + 23 * H + 1; t += 1800) if (t >= from && t < to) checks.add(t);
  for (let i = idx.get(from) || 0; i < N && ts[i] < to; i++) {
    const t = ts[i];
    if (checks.has(t)) {
      const n = normal(s, i);
      if (of && of.buy && of.qty > 0) { held += of.qty; cost += of.qty * of.price; of = null; }            // collect what filled
      if (of && !of.buy && t - of.start >= 6 * H) { // listing too old: sell the rest to buyers
        let p = NaN; for (let k = i - 1; k >= 0 && isNaN(p); k--) p = s.lo[k];
        const rest = of.asked - of.qty; profit += rest * p - rest * of.cost; if (rest * (p - of.cost) < 0) lost++; held = 0; cost = 0; of = null; trades++; }
      if (of && !of.buy && of.qty >= of.asked) { of = null; }
      if (!of && held > 0 && n) { of = { buy: false, price: Math.max(Math.round(n), 1), asked: held, qty: 0, start: t, cost: cost / held }; held = 0; cost = 0; }
      if ((!of || of.buy) && n && held === 0) { // (re)place the standing bid
        const used4 = buys.filter((b) => b.t > t - 4 * H).reduce((a, b) => a + b.n, 0), q = Math.floor(Math.min(lim - used4, cap / (n * (1 - d))));
        of = q > 0 ? { buy: true, price: Math.floor(n * (1 - d)), asked: q, qty: 0, start: t } : null; if (of) cashPeak = Math.max(cashPeak, q * of.price); }
    }
    if (of && of.buy && of.qty < of.asked && !isNaN(s.lo[i]) && s.lo[i] <= of.price) { const n = Math.min(of.asked - of.qty, s.lv[i]); of.qty += n; buys.push({ t, n }); }
    if (of && !of.buy && of.qty < of.asked && !isNaN(s.hi[i]) && s.hi[i] >= of.price) { const n = Math.min(of.asked - of.qty, s.hv[i]); of.qty += n; const pr = n * (of.price - of.cost); profit += pr;
      if (of.qty >= of.asked) { trades++; if (profit < 0) {} } if (pr < 0) lost++; }
  }
  return { profit, trades, lost, cashPeak };
}
const d = +opt("d", 0.2), K = +opt("k", 4);
if (opt("item")) { const id = opt("item"), r = play(id, d, ts[24], ts[N - 1] + 300); console.log((meta.map[id] || {}).n, "bid " + d * 100 + "% under, whole period: " + (r.profit / 1e6).toFixed(2) + "m, " + r.trades + " trades, bid size up to " + (r.cashPeak / 1e6).toFixed(1) + "m"); process.exit(0); }
const score = {}; for (const e of EV) { if (e.start >= split || !e.catch || !e.catch[d] || e.catch[d].profit == null) continue; const s = score[e.id] || (score[e.id] = { name: e.name, n: 0, p: 0 }); s.n++; s.p += e.catch[d].profit; }
const pick = Object.entries(score).filter(([, s]) => s.n >= 3 && s.p > 0).sort((a, b) => b[1].p - a[1].p).slice(0, K);
const end = ts[N - 1] + 300, testDays = (end - split) / 86400, trainFrom = ts[24];
console.log(`bid ${d * 100}% under normal, top ${K} items chosen on ${new Date(trainFrom * 1000).toISOString().slice(5, 10)} to ${new Date(split * 1000).toISOString().slice(5, 10)}, tested over ${testDays.toFixed(1)} days:`);
let tot = 0, totTrain = 0;
for (const [id, s] of pick) { const r = play(id, d, split, end), rt = play(id, d, trainFrom, split); tot += r.profit; totTrain += rt.profit;
  console.log("  " + s.name.padEnd(24), "choosing days " + (rt.profit / 1e6).toFixed(2).padStart(6) + "m", "| test days " + (r.profit / 1e6).toFixed(2).padStart(6) + "m (" + r.trades + " trades, " + r.lost + " losing)", "| bid size up to " + (r.cashPeak / 1e6).toFixed(1) + "m"); }
console.log(`  total: choosing days ${(totTrain / 1e6).toFixed(2)}m (${(totTrain / ((split - trainFrom) / 86400) / 1e6).toFixed(2)}m a day) | test days ${(tot / 1e6).toFixed(2)}m (${(tot / testDays / 1e6).toFixed(2)}m a day)`);
