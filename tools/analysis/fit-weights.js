#!/usr/bin/env node
/* Testing plan step 4 (Dec 13): weights from all factors at once, per interval.
   1. Duplicate groups (the plan's): keep the member with the biggest top-vs-bottom-fifth gap in step 2
      (factor-fifths.js), and only if it helps in at least 2 of every 3 four-hour windows. Profit per 4h is left out.
   2. One model per interval on the 9–12 Dec trades (trade-test.js): gp per slot-hour (each trade weighted by its
      slot-hours, the 1st and 99th percentiles capped) on the kept factors' ranks, measured within each 4-hour window
      (window averages taken out), so a busy afternoon can't stand in for a factor.
   3. The same model in each window separately: a factor whose effect is positive in under 2 of 3 windows gets 0.
   4. Effects scaled so the biggest is 40, then rounded to the screener's steps (0, 5, 10, 20, 30, 40).

   Usage: node tools/analysis/fit-weights.js <fifths.json> <trades dir> <out.json> */
"use strict";
const fs = require("fs"), path = require("path");
const [fifthsF, tdir, out] = process.argv.slice(2);
const fifths = JSON.parse(fs.readFileSync(fifthsF, "utf8"));
const GROUPS = { "big margin now": ["roi", "nowroi", "msig", "crash"], "margin normal": ["cons", "persist"],
  volume: ["liq", "speed", "volLim", "sizeFit", "steady"], buyers: ["buyAct", "buyAct1", "buyFresh"], "expensive items": ["alch", "gpMargin"],
  timing: ["cheap", "entry", "trend", "buyDir", "flow", "main", "sellTight"] };
const STEPS = [0, 5, 10, 20, 30, 40];

// weighted least squares, X without an intercept (both sides already centred), small ridge for stability
function wls(X, y, w) {
  const p = X[0].length, A = Array.from({ length: p }, () => new Array(p).fill(0)), b = new Array(p).fill(0);
  for (let i = 0; i < X.length; i++) for (let j = 0; j < p; j++) { b[j] += w[i] * X[i][j] * y[i]; for (let k = 0; k < p; k++) A[j][k] += w[i] * X[i][j] * X[i][k]; }
  for (let j = 0; j < p; j++) A[j][j] += 1e-6 * (A[j][j] || 1);
  // Gauss-Jordan
  const M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < p; c++) { let piv = c; for (let r = c + 1; r < p; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r; [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c]; if (!d) continue; for (let k = c; k <= p; k++) M[c][k] /= d;
    for (let r = 0; r < p; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k <= p; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r) => r[p]);
}
const centre = (rows, fac, base, K) => {   // per window: centred y and X
  const ix = fac.map((k) => base + K.indexOf(k)), byW = new Map();
  for (const r of rows) { if (ix.some((i) => r[i] == null)) continue; const w = Math.floor(r[0] / 14400); (byW.get(w) || byW.set(w, []).get(w)).push(r); }
  return [...byW.values()].map((rs) => {
    const W = rs.map((r) => r[3]), Y = rs.map((r) => r.y), sw = W.reduce((a, b) => a + b, 0);
    const my = Y.reduce((s, v, i) => s + v * W[i], 0) / sw, mx = ix.map((c) => rs.reduce((s, r, i) => s + r[c] * W[i], 0) / sw);
    return { X: rs.map((r) => ix.map((c, j) => r[c] - mx[j])), y: Y.map((v) => v - my), w: W };
  });
};
const res = {};
for (const g of Object.keys(fifths)) {
  const F = fifths[g].factors, d = JSON.parse(fs.readFileSync(path.join(tdir, "trades-" + g + ".json"), "utf8")), K = d.keys, base = 7;
  const kept = [], groups = {};
  for (const [name, mem] of Object.entries(GROUPS)) {
    const best = mem.filter((k) => F[k] && F[k].gap4h != null).sort((a, b) => F[b].gap4h - F[a].gap4h)[0];
    const ok = best && F[best].gap4h > 0 && F[best].won >= 2 / 3;
    groups[name] = { best, gap4h: best ? F[best].gap4h : null, won: best ? F[best].won : null, kept: !!ok };
    if (ok) kept.push(best);
  }
  const rows = d.rows.filter((r) => r[3] > 0); for (const r of rows) r.y = r[2] / r[3];
  const ys = rows.map((r) => r.y).sort((a, b) => a - b), lo = ys[Math.floor(0.01 * ys.length)], hi = ys[Math.floor(0.99 * ys.length)];
  for (const r of rows) r.y = Math.min(hi, Math.max(lo, r.y));
  const wins = centre(rows, kept, base, K);
  const all = { X: wins.flatMap((w) => w.X), y: wins.flatMap((w) => w.y), w: wins.flatMap((w) => w.w) };
  const beta = wls(all.X, all.y, all.w);
  const pos = kept.map(() => 0); let nw = 0;
  for (const w of wins) { if (w.X.length < 40) continue; nw++; const b = wls(w.X, w.y, w.w); b.forEach((v, j) => { if (v > 0) pos[j]++; }); }
  const effect = {}, steady = {};
  kept.forEach((k, j) => { effect[k] = Math.round(4 * beta[j]); steady[k] = +(pos[j] / nw).toFixed(2); });
  const use = kept.filter((k, j) => beta[j] > 0 && pos[j] / nw >= 2 / 3), top = Math.max(...use.map((k) => effect[k]), 1);
  const weights = {}; for (const k of use) { const v = 40 * effect[k] / top; weights[k] = STEPS.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a); if (!weights[k]) delete weights[k]; }
  res[g] = { groups, effectPer4h: effect, windowsPositive: steady, windows: nw, weights };
  console.log(g + "m  kept " + kept.join(", ") + "\n   effect (gp per slot per 4h, top vs bottom rank): " + JSON.stringify(effect) + "\n   positive in windows: " + JSON.stringify(steady) + "\n   weights: " + JSON.stringify(weights));
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
