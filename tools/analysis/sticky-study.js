#!/usr/bin/env node
/* Dec 11 (Sam), second question: items whose traded volume is much bigger than their buy limit ("vol ÷ limit" = the
   smaller side's units over the last 4h divided by the 4h buy limit) are run through the same tests (--key vl).
   Dec 11 (Sam): are items that trade at the same prices over and over (lots of flippers sitting on fixed prices) better
   or worse to flip than ones whose buyers and sellers are spread over many prices? The wiki gives 5-minute averages, not
   single trades, so "sticky" = how often an item's 5-minute average price repeats its most common value over the last
   4h (buy side and sell side, averaged; at least 6 blocks a side). 1 = every block at the same price, near 0 = never.
   Same test as factor-time.js: buy at our bid over one check gap, list at the next check's price, sell over the gap
   after; strength = profit % of the top fifth by stickiness minus the bottom fifth. Also: within the top-30 shortlist,
   sticky half vs the rest, and how stickiness lines up with the existing factors. Totals only.
   Usage: node tools/analysis/sticky-study.js <data-dir> [hc|main] [gapMin ...] */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js");
const args = process.argv.slice(2), KEY = args.includes("--key") ? args[args.indexOf("--key") + 1] : "st";
const pos = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--key");
const dir = pos[0], mode = pos[1] || "hc", gaps = pos.slice(2).map(Number).filter(Boolean);
const ctx = R.load(dir, mode), cash = mode === "hc" ? 10e6 : 900e6;
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] })), bAt = new Map(ctx.own.ts.map((t, i) => [t, i]));
const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
function volLimit(id, t) {
  const i1 = bAt.get(t), lim = ctx.meta.map[id] && ctx.meta.map[id].l; if (i1 == null || !lim) return null;
  let a = 0, b = 0; for (let i = i1 - 1; i >= 0 && blocks[i].t >= t - 4 * 3600; i--) { const x = blocks[i].d[id]; if (x) { a += x[1] || 0; b += x[3] || 0; } }
  return Math.min(a, b) / lim;
}
function sticky(id, t) { if (KEY === "vl") return volLimit(id, t);
  const i1 = bAt.get(t); if (i1 == null) return null;
  const lo = new Map(), hi = new Map(); let nl = 0, nh = 0;
  for (let i = i1 - 1; i >= 0 && blocks[i].t >= t - 4 * 3600; i--) { const x = blocks[i].d[id]; if (!x) continue;
    if (x[0] != null && x[1]) { lo.set(x[0], (lo.get(x[0]) || 0) + 1); nl++; }
    if (x[2] != null && x[3]) { hi.set(x[2], (hi.get(x[2]) || 0) + 1); nh++; } }
  if (nl < 6 || nh < 6) return null;
  return (Math.max(...lo.values()) / nl + Math.max(...hi.values()) / nh) / 2;
}
const rank = (L, key) => { const v = L.filter((x) => x[key] != null).sort((a, b) => a[key] - b[key]); v.forEach((x, i) => { x[key + "R"] = v.length > 1 ? i / (v.length - 1) : 0.5; }); };
const roi = (L) => { let v = 0, p = 0; for (const x of L) { v += x.placed; p += x.profit; } return v ? 100 * p / v : 0; };
const strength = (L, k) => { L = L.filter((x) => x[k] != null); if (L.length < 100) return null;
  const q = [0, 4].map((n) => L.filter((x) => Math.min(4, Math.floor(x[k] * 5)) === n)); return +(roi(q[1]) - roi(q[0])).toFixed(3); };
const spear = (L, a, b) => { L = L.filter((x) => x[a] != null && x[b] != null); const n = L.length; if (n < 30) return null;
  const ma = L.reduce((s, x) => s + x[a], 0) / n, mb = L.reduce((s, x) => s + x[b], 0) / n; let c = 0, va = 0, vb = 0;
  for (const x of L) { c += (x[a] - ma) * (x[b] - mb); va += (x[a] - ma) ** 2; vb += (x[b] - mb) ** 2; } return +(c / Math.sqrt(va * vb)).toFixed(2); };
const out = { mode, from, to, gaps: {} };
for (const gapMin of gaps.length ? gaps : [30, 120, 240]) {
  const H = gapMin * 60, settings = { cash, slots: 8, checkH: gapMin / 60, maxFill: Math.max(4, gapMin / 60) }, runs = new Map();
  for (let t = Math.ceil(from / 1800) * 1800; t < to; t += 1800) { const r = R.runAt(ctx, t, settings, true); if (r) runs.set(t, r); }
  const obs = [];
  for (const [t, run] of runs) {
    if (t + 2 * H > to) continue;
    const later = runs.get(t + H), here = [];
    for (const r of run.rows) {
      if (!(r.Q >= 1 && r.buy > 0 && r.sell > 0)) continue;
      let got = 0, sold = 0, i = bAt.get(t); if (i == null) continue;
      for (; i < blocks.length && blocks[i].t < t + H && got < r.Q; i++) { const x = blocks[i].d[r.id]; if (x && x[0] != null && x[1] && x[0] <= r.buy) got = Math.min(r.Q, got + x[1]); }
      const lr = later && later.byId.get(r.id), list = lr ? lr.sell : r.sell, net = run.net(list, r.id);
      for (; i < blocks.length && blocks[i].t < t + 2 * H && sold < got; i++) { const x = blocks[i].d[r.id]; if (x && x[2] != null && x[3] && x[2] >= list) sold = Math.min(got, sold + x[3]); }
      here.push({ t, id: r.id, score: r.score, f: r.f, st: sticky(r.id, t), placed: r.Q * r.buy, profit: sold * (net - r.buy), boughtAll: got >= r.Q, soldAll: got > 0 && sold >= got });
    }
    rank(here, "st"); rank(here, "score");
    const pool = here.filter((x) => x.score != null).sort((a, b) => b.score - a.score).slice(0, Core.PICK_POOL || 30);
    pool.forEach((x) => { x.pool = true; }); rank(pool, "st"); pool.forEach((x) => { x.poolStR = x.stR; });
    rank(here, "st");
    obs.push(...here);
  }
  const g = { items: obs.length, withSticky: obs.filter((x) => x.st != null).length };
  g.medianSticky = (() => { const v = obs.filter((x) => x.st != null).map((x) => x.st).sort((a, b) => a - b); return +v[v.length >> 1].toFixed(2); })();
  g.strength = strength(obs, "stR");
  g.byFifth = [0, 1, 2, 3, 4].map((n) => { const L = obs.filter((x) => x.stR != null && Math.min(4, Math.floor(x.stR * 5)) === n);
    return { n: L.length, roi: +roi(L).toFixed(2), filled: +(L.filter((x) => x.boughtAll).length / L.length * 100).toFixed(0), soldAll: +(L.filter((x) => x.soldAll).length / Math.max(1, L.filter((x) => x.profit !== 0 || x.soldAll).length) * 100).toFixed(0) }; });
  const P = obs.filter((x) => x.pool && x.poolStR != null);
  g.pool = { n: P.length, stickyHalf: +roi(P.filter((x) => x.poolStR >= 0.5)).toFixed(2), otherHalf: +roi(P.filter((x) => x.poolStR < 0.5)).toFixed(2) };
  const days = [...new Set(obs.map((x) => new Date(x.t * 1000).toISOString().slice(0, 10)))];
  g.byDay = days.map((d) => { const L = obs.filter((x) => new Date(x.t * 1000).toISOString().slice(0, 10) === d), Pd = P.filter((x) => new Date(x.t * 1000).toISOString().slice(0, 10) === d);
    return { d, strength: strength(L, "stR"), poolSticky: +roi(Pd.filter((x) => x.poolStR >= 0.5)).toFixed(2), poolOther: +roi(Pd.filter((x) => x.poolStR < 0.5)).toFixed(2) }; });
  g.corr = Object.fromEntries(Core.FACTORS.map(([k]) => [k, spear(obs.filter((x) => x.f[k] != null).map((x) => ({ a: x.st, b: x.f[k] })), "a", "b")]).filter(([, v]) => v != null));
  out.gaps[gapMin] = g;
  console.error(gapMin + "m done: " + JSON.stringify({ strength: g.strength, pool: g.pool }));
}
require("fs").writeFileSync("/home/claude/" + (KEY === "vl" ? "vollimit-" : "sticky-") + mode + ".json", JSON.stringify(out, null, 1));
