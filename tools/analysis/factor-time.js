#!/usr/bin/env node
/* Factor strength over time, Hardcore 30-min gap. Same test as horizon-study.js "what's worth buying",
   but each item-check is kept with its time, then split into windows. Strength = profit % of the top fifth by the
   factor minus the bottom fifth, within each window. Totals only. */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js");
const dir = process.argv[2], mode = process.argv[3] || "hc", gapMin = +(process.argv[4] || 30), share = 1;
const ctx = R.load(dir, mode), cash = mode === "hc" ? 10e6 : 900e6, H = gapMin * 60;
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] })), bAt = new Map(ctx.own.ts.map((t, i) => [t, i]));
const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
const settings = { cash, slots: 8, checkH: gapMin / 60, maxFill: Math.max(4, gapMin / 60) };
const runs = new Map();
for (let t = Math.ceil(from / 1800) * 1800; t < to; t += 1800) { const r = R.runAt(ctx, t, settings, true); if (r) runs.set(t, r); }
console.error(runs.size + " runs");
const obs = [];
for (const [t, run] of runs) {
  if (t + 2 * H > to) continue;
  const later = runs.get(t + H);
  for (const r of run.rows) {
    if (!(r.Q >= 1 && r.buy > 0 && r.sell > 0)) continue;
    let got = 0, sold = 0, i = bAt.get(t); if (i == null) continue;
    for (; i < blocks.length && blocks[i].t < t + H && got < r.Q; i++) { const x = blocks[i].d[r.id];
      if (x && x[0] != null && x[1] && x[0] <= r.buy) got = Math.min(r.Q, got + share * x[1]); }
    const lr = later && later.byId.get(r.id), list = lr ? lr.sell : r.sell, net = run.net(list, r.id);
    for (; i < blocks.length && blocks[i].t < t + 2 * H && sold < got; i++) { const x = blocks[i].d[r.id];
      if (x && x[2] != null && x[3] && x[2] >= list) sold = Math.min(got, sold + share * x[3]); }
    obs.push({ t, f: r.f, placed: r.Q * r.buy, profit: sold * (net - r.buy) });
  }
}
const roi = (L) => { let v = 0, p = 0; for (const x of L) { v += x.placed; p += x.profit; } return v ? 100 * p / v : 0; };
function strength(L, k) {
  L = L.filter((x) => x.f[k] != null); if (L.length < 100) return null;
  const q = [0, 4].map((n) => L.filter((x) => Math.min(4, Math.floor(x.f[k] * 5)) === n));
  if (q.some((x) => x.length < 15)) return null;
  return +(roi(q[1]) - roi(q[0])).toFixed(3);
}
const FK = Core.FACTORS.map((f) => [f[0], f[1]]);
const out = { mode, gapMin, from, to, items: obs.length, factors: FK.map(([k, l]) => ({ k, l })), windows: {} };
for (const win of [6, 24]) {
  const W = win * 3600, rows = [];
  // windows aligned to London/UTC midnight (UTC+0 in Dec)
  for (let s = Math.floor(from / 86400) * 86400; s < to; s += W) {
    const L = obs.filter((x) => x.t >= s && x.t < s + W); if (L.length < 300) continue;
    const row = { start: s, n: L.length, checks: new Set(L.map((x) => x.t)).size, roiAll: +roi(L).toFixed(3) };
    for (const [k] of FK) row[k] = strength(L, k);
    rows.push(row);
  }
  out.windows[win] = rows;
}
out.overall = Object.fromEntries(FK.map(([k]) => [k, strength(obs, k)]));
require("fs").writeFileSync(process.argv[5] || "/home/claude/factor-time.json", JSON.stringify(out, null, 1));
console.error("done " + obs.length);
