#!/usr/bin/env node
/* Dec 16 (Sam: fit weights on the 5-minute table, check them on days left out). Reads factor-table.js output (items
   passing the checks only). At each moment every factor becomes a 0-1 rank (missing = 0.5), as the page scores it.
   Weights are judged by what the page would pick: the average profit of the top 8 items by score at each moment.
     1. ridge: least squares of profit (clipped at the 1st and 99th percentiles) on the ranks, train days only; negative
        coefficients set to 0 (a factor whose low end is good is already scored the right way round, or is left out).
     2. search: from the ridge weights, nudge one weight at a time (0, ±5, ±10) while the train days' top-8 profit rises.
     3. pairs: for every two factors, the top-third-on-both items vs the top third on each alone, train days.
   Compared on the test days with today's live 30-minute weights, profit alone, and equal weights on the 9/9 factors.
   Usage: node tools/analysis/fit-table.js <table.jsonl.gz> <out.json> <first test day YYYY-MM-DD> */
"use strict";
const fs = require("fs"), zlib = require("zlib"), readline = require("readline");
const Core = require("../../core.js");
const [inFile, outFile, testFrom] = process.argv.slice(2);
const TOP = 8;
(async () => {
  const moments = []; let keys;
  const rl = readline.createInterface({ input: fs.createReadStream(inFile).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue; const m = JSON.parse(line); keys = keys || m.keys; const K = keys.length;
    const rows = m.rows.filter((r) => r[1] === 1); if (rows.length < TOP * 2) continue;
    const n = rows.length, F = new Float32Array(n * K), P = new Float64Array(n);
    for (let k = 0; k < K; k++) {
      const v = []; for (let j = 0; j < n; j++) { const x = rows[j][5 + k]; if (x != null && isFinite(x)) v.push([x, j]); else F[j * K + k] = 0.5; }
      v.sort((a, b) => a[0] - b[0]); let i = 0;
      while (i < v.length) { let e = i; while (e + 1 < v.length && v[e + 1][0] === v[i][0]) e++; const rk = v.length > 1 ? ((i + e) / 2) / (v.length - 1) : 0.5; for (let q = i; q <= e; q++) F[v[q][1] * K + k] = rk; i = e + 1; }
    }
    for (let j = 0; j < n; j++) P[j] = rows[j][7 + K];
    moments.push({ day: new Date(m.t * 1000).toISOString().slice(0, 10), n, F, P });
  }
  const K = keys.length, train = moments.filter((m) => m.day < testFrom), test = moments.filter((m) => m.day >= testFrom);
  // value of a weight vector: average profit of the top 8 by score, per moment; also per day
  function value(set, w) { let s = 0, c = 0; const byDay = {};
    for (const m of set) { const sc = new Float64Array(m.n); for (let j = 0; j < m.n; j++) { let t = 0; for (let k = 0; k < K; k++) if (w[k]) t += w[k] * m.F[j * K + k]; sc[j] = t; }
      const idx = Array.from({ length: m.n }, (_, j) => j).sort((a, b) => sc[b] - sc[a]).slice(0, TOP); let p = 0; for (const j of idx) p += m.P[j]; p /= TOP;
      s += p; c++; const d = byDay[m.day] || (byDay[m.day] = [0, 0]); d[0] += p; d[1]++; }
    return { avg: s / c, byDay: Object.fromEntries(Object.entries(byDay).map(([d, [p, n]]) => [d, p / n])) }; }
  // 1. ridge on train
  const all = []; for (const m of train) for (let j = 0; j < m.n; j++) all.push(m.P[j]);
  all.sort((a, b) => a - b); const lo = all[Math.floor(all.length * 0.01)], hi = all[Math.floor(all.length * 0.99)];
  const A = Array.from({ length: K + 1 }, () => new Float64Array(K + 1)), b = new Float64Array(K + 1);
  for (const m of train) for (let j = 0; j < m.n; j++) { const x = [1]; for (let k = 0; k < K; k++) x.push(m.F[j * K + k] - 0.5); const y = Math.min(hi, Math.max(lo, m.P[j]));
    for (let p = 0; p <= K; p++) { b[p] += x[p] * y; for (let q = 0; q <= K; q++) A[p][q] += x[p] * x[q]; } }
  const lam = all.length * 0.01; for (let p = 1; p <= K; p++) A[p][p] += lam;
  // solve A c = b (Gaussian elimination)
  const M = A.map((r, i) => [...r, b[i]]), n1 = K + 1;
  for (let i = 0; i < n1; i++) { let piv = i; for (let r = i + 1; r < n1; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r; [M[i], M[piv]] = [M[piv], M[i]];
    for (let r = 0; r < n1; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n1; c++) M[r][c] -= f * M[i][c]; } }
  const coef = M.map((r, i) => r[n1] / r[i]).slice(1);
  const maxc = Math.max(...coef);
  const ridge = coef.map((c) => c > 0 ? Math.round(40 * c / maxc / 5) * 5 : 0);
  // 2. search from ridge on train
  let best = ridge.slice(), bestV = value(train, best).avg;
  for (let pass = 0; pass < 3; pass++) { let improved = false;
    for (let k = 0; k < K; k++) for (const d of [-10, -5, 5, 10]) { const w = best.slice(); w[k] = Math.max(0, Math.min(40, w[k] + d)); if (w[k] === best[k]) continue;
      const v = value(train, w).avg; if (v > bestV * 1.002) { best = w; bestV = v; improved = true; } }
    if (!improved) break; }
  // 3. pairs on train: average profit of items in the top third of both vs top third of each alone
  const pairs = [];
  for (let a = 0; a < K; a++) for (let c = a + 1; c < K; c++) { let sb = 0, nb = 0, sa = 0, na = 0, sc_ = 0, nc = 0;
    for (const m of train) for (let j = 0; j < m.n; j++) { const fa = m.F[j * K + a] >= 2 / 3, fc = m.F[j * K + c] >= 2 / 3; if (fa) { sa += m.P[j]; na++; } if (fc) { sc_ += m.P[j]; nc++; } if (fa && fc) { sb += m.P[j]; nb++; } }
    if (nb < 500) continue; const both = sb / nb, best1 = Math.max(sa / na, sc_ / nc); pairs.push([keys[a], keys[c], Math.round(both), Math.round(best1), +(both / best1).toFixed(2)]); }
  pairs.sort((p, q) => q[4] - p[4]);
  // comparisons
  const W = (o) => keys.map((k) => o[k] || 0);
  const live30 = Core.defaultWeights(process.env.WORLD || "hc", 0.5);
  const sets = { live30: W(live30), profitOnly: W({ profit: 1 }), nineOfNine: W({ profit: 10, nowroi: 10, liq: 10, entry: 10, speed: 10, steady: 10, crash: 10, gpMargin: 10, volLim: 10 }), ridge, searched: best };
  const out = { keys, train: [...new Set(train.map((m) => m.day))], test: [...new Set(test.map((m) => m.day))], sets: {}, pairs: pairs.slice(0, 15), pairsWorst: pairs.slice(-5) };
  for (const [name, w] of Object.entries(sets)) { const tr = value(train, w), te = value(test, w);
    out.sets[name] = { weights: Object.fromEntries(keys.map((k, i) => [k, w[i]]).filter(([, x]) => x)), train: Math.round(tr.avg), test: Math.round(te.avg), testByDay: Object.fromEntries(Object.entries(te.byDay).map(([d, v]) => [d, Math.round(v)])), trainByDay: Object.fromEntries(Object.entries(tr.byDay).map(([d, v]) => [d, Math.round(v)])) }; }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  for (const [name, s] of Object.entries(out.sets)) console.log(name.padEnd(11), "top-8 avg profit per trade: train", s.train, "test", s.test, "| test by day", JSON.stringify(s.testByDay), "|", JSON.stringify(s.weights));
  console.log("pairs that work best together:", out.pairs.slice(0, 8).map((p) => p[0] + "+" + p[1] + " " + p[4] + "x").join(", "));
})();
