#!/usr/bin/env node
/* Dec 12 (Sam: solve the main game using little of its 900m). main-capacity.js found ~20 items a check that pass every
   check and could each take 20m+ (≈1.1b in all), ranked ~100–400 by score, so never in the top-30 shortlist that fills
   the 8 slots with small trades. This plays Edd's day (checks every 30 min 08:00–23:00, 900m, 8 slots, the live advice,
   all of the trading at our price, GE tax) with different shortlists, each day from a fresh start, unsold stock valued
   at the buyers' price at midnight:
     base     top 30 by score, best profit per 4h first (live)
     top100   top 100 by score
     bigN     up to N slots kept for "big" items (bid × quantity ≥ 20m) ranked in the top 150 by score, best profit per
              4h first; the rest as base
     bigNq    as bigN, but a big item also needs ≥1% margin after tax and crash risk in the safer half
     bigNall  as bigN from every passing item, any rank
   Usage: node tools/analysis/main-deploy.js <data-dir> [days...] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js");
const args = process.argv.slice(2), dir = args[0], days = args.slice(1).length ? args.slice(1) : ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
const ctx = R.load(dir, "main"), BIG = 20e6;
const base = (L) => L.sort((a, b) => b.score - a.score).slice(0, 30).sort((a, b) => (b.p4h || 0) - (a.p4h || 0));
const bigPick = (N, rankMax, quality) => (L, run) => {
  const byScore = L.slice().sort((a, b) => b.score - a.score), rank = new Map(byScore.map((r, i) => [r, i + 1]));
  const big = byScore.filter((r) => r.Q * r.buy >= BIG && rank.get(r) <= rankMax && (!quality || quality(r, run))).sort((a, b) => (b.p4h || 0) - (a.p4h || 0)).slice(0, N);
  const small = base(L.filter((r) => !big.includes(r)));
  return big.concat(small);
};
const q = (r, run) => { const row = run.byId && run.byId.get(String(r.ids[0])); const net = run.net(r.list, r.ids[0]);
  return (net - r.buy) / r.buy >= 0.01 && row && row.f.crash != null && row.f.crash >= 0.5; };
const V = { base: null, top100: (L) => L.sort((a, b) => b.score - a.score).slice(0, 100).sort((a, b) => (b.p4h || 0) - (a.p4h || 0)),
  big2: bigPick(2, 150), big4: bigPick(4, 150), big2q: bigPick(2, 150, q), big4q: bigPick(4, 150, q), big4all: bigPick(4, 1e9), big4allq: bigPick(4, 1e9, q) };
const res = {};
// --continuous: one run from the first day's 08:00 to the end of the data, stock carried overnight as Edd does
if (args.includes("--continuous")) {
  const t0 = Date.parse(days[0] + "T08:00:00Z") / 1000, tEnd = ctx.own.ts[ctx.own.ts.length - 1] + 300;
  const S2 = require("../sim.js"), times = S2.checkTimes(t0, tEnd, Object.assign({}, S2.DEFAULTS, { checkMin: 30, dayStart: 8, dayEnd: 23 }));
  const runs = []; for (const t of times) { const r = R.runAt(ctx, t, { cash: 900e6, slots: 8, checkH: 0.5, maxFill: 4 }, true); if (r) runs.push(r); }
  const blocks = ctx.own.ts.filter((t) => t >= t0 - 300).map((t) => ({ t, d: ctx.own.five[t] }));
  const name = (id) => (ctx.meta.map[id] && ctx.meta.map[id].n) || id;
  // "+floor": listings are never cut below what they cost after tax (rule.sellFloor), so a slow big item waits instead
  for (const n of ["base", "big1", "big2", "base+floor", "big1+floor", "big2+floor"]) {
    const k = n.split("+")[0], pick = k === "base" ? null : bigPick(+k.slice(3), 150), fillLog = [];
    const rule = n.endsWith("+floor") ? Object.assign({}, T.RAISE_RULE, { sellFloor: 0.0001 }) : T.RAISE_RULE;
    const r = S.simulate(runs, blocks, { cash: 900e6, geSlots: 8, share: 1, grid: true, checkMin: 30, dayStart: 8, dayEnd: 23, staleMin: 5, raiseRule: rule, net: runs[0].net, fillLog, pickPool: pick || undefined });
    const by = {}; for (const f of r.flipList) { const b = by[f.id] || (by[f.id] = { p: 0, c: 0 }); b.p += f.profit; b.c += f.qty * f.buy; }
    const bigs = Object.entries(by).filter(([, b]) => b.c >= 20e6).sort((a, b) => b[1].c - a[1].c);
    console.log(n.padEnd(11), "sales", (r.realised / 1e6).toFixed(2) + "m", "| with unsold at buyers' price", (r.endWorst / 1e6).toFixed(2) + "m", "| at list price", (r.endBest / 1e6).toFixed(2) + "m",
      "| held at end", (r.heldAtEnd / 1e6).toFixed(0) + "m", "| by day", JSON.stringify(Object.fromEntries(Object.entries(r.byDay).map(([d, v]) => [d.slice(5), +(v / 1e6).toFixed(2)]))),
      "| cash in market", (r.inMarket * 100).toFixed(1) + "%");
    if (bigs.length) console.log("      big trades:", bigs.slice(0, 12).map(([id, b]) => name(id) + " " + (b.c / 1e6).toFixed(0) + "m → " + (b.p >= 0 ? "+" : "") + (b.p / 1e6).toFixed(2) + "m").join("; "));
  }
  process.exit(0);
}
for (const day of days) {
  const t0 = Date.parse(day + "T08:00:00Z") / 1000, t1 = t0 + 15 * 3600, tEnd = t0 + 16 * 3600;
  const runs = []; for (let t = t0; t < t1; t += 1800) { const r = R.runAt(ctx, t, { cash: 900e6, slots: 8, checkH: 0.5, maxFill: 4 }, true); if (r) runs.push(r); }
  const blocks = ctx.own.ts.filter((t) => t >= t0 - 300 && t < tEnd).map((t) => ({ t, d: ctx.own.five[t] }));
  for (const [n, pick] of Object.entries(V)) {
    const trace = [], r = S.simulate(runs, blocks, { cash: 900e6, geSlots: 8, share: 1, grid: true, checkMin: 30, dayStart: 8, dayEnd: 23, staleMin: 5,
      raiseRule: T.RAISE_RULE, net: runs[0].net, trace, pickPool: pick || undefined });
    let placed = 0, peak = 0; for (const c of trace) { for (const a of c.acts) if (a.do === "buy") placed += a.qty * a.price; peak = Math.max(peak, c.after.reduce((s, x) => s + x.asked * x.price, 0)); }
    (res[n] = res[n] || []).push({ day, realised: r.realised, end: r.endWorst, best: r.endBest, flips: r.flips, win: r.winRate, inMarket: r.inMarket, placed, peak });
  }
  console.error(day + " done");
}
for (const [n, L] of Object.entries(res)) {
  const s = (k) => L.reduce((a, x) => a + x[k], 0);
  console.log(n.padEnd(9), "with unsold", (s("end") / 1e6).toFixed(2) + "m", "| by day", L.map((x) => (x.end / 1e6).toFixed(2)).join(" / "), "| sales", (s("realised") / 1e6).toFixed(2) + "m",
    "| bought/day", (s("placed") / L.length / 1e6).toFixed(0) + "m", "| peak in GE", (Math.max(...L.map((x) => x.peak)) / 1e6).toFixed(0) + "m", "| flips", s("flips"));
}
require("fs").writeFileSync("/home/claude/main-deploy.json", JSON.stringify(res));
