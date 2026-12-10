#!/usr/bin/env node
/* Horizon study (Sam, Dec 10): for each gap between checks (30 minutes, 1, 2, 4 and 8 hours, around the clock), what is
   worth buying, and how much does each way of playing make?

   1. Play: Edd's day simulated with checks every gap, day and night (tools/sim.js), the screener re-run at each check
      from archived prices (replay.js) and planned to that gap.
   2. What's worth buying: at every half-hour, every item the screener ranks (planned to the gap) gets a buy at its bid
      and quantity. Over the gap it buys from the real selling at or below the bid; at the next check what was bought is
      listed at the screener's list price then and sells over one more gap to buyers at or above it. Profit counts
      matched units only; anything unsold at the end is held at cost (no profit, no loss).
      Then, per factor: items split into fifths by the factor's rank in that run, and the profit (as % of the gp placed),
      share bought and share sold of the top fifth minus the bottom fifth.
   share: our part of the trading at our price. 1 = all of it (Edd's bid is 1 gp above the best bid, so first in the
   queue); 0.3 = the backtest's old assumption. Totals only: no item names.

   Usage: node tools/analysis/horizon-study.js <data-dir> [--mode hc|main] [--share 1] [--json out.json] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), Core = require("../../core.js");

const GAPS = [30, 60, 120, 240, 480], CASH = { hc: 10e6, main: 900e6 };
const FKEYS = Core.FACTORS.map((f) => f[0]);
const LABEL = Object.fromEntries(Core.FACTORS.map((f) => [f[0], f[1]]));

function study(dir, mode, share, log) {
  const ctx = R.load(dir, mode), cash = CASH[mode];
  const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
  const bAt = new Map(ctx.own.ts.map((t, i) => [t, i]));
  const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
  const grid = []; for (let t = Math.ceil(from / 1800) * 1800; t < to; t += 1800) grid.push(t);
  const out = { mode, cash, share, from, to, play: [], worth: [] };
  for (const gapMin of GAPS) {
    const H = gapMin * 60, settings = { cash, slots: 8, checkH: gapMin / 60, maxFill: Math.max(4, gapMin / 60) };
    // replayed runs at every half-hour, planned to this gap (each keeps its rows for the item study)
    const o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin: gapMin, offsetMin: 0, dayStart: 0, dayEnd: 24 });
    const playTimes = new Set(S.checkTimes(from, to, o0));
    const runs = new Map();
    for (const t of grid) { const r = R.runAt(ctx, t, settings, true); if (!r) continue;
      if (!playTimes.has(t)) r.recs = null;   // the simulation only needs whole runs at its check times
      runs.set(t, r); }
    if (log) log(`${mode} ${gapMin}m: ${runs.size} runs replayed`);
    // 1. play: checks every gap, around the clock
    const o = Object.assign({}, S.DEFAULTS, { cash, share, grid: true, checkMin: gapMin, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24 });
    const times = S.checkTimes(from, to, o).filter((t) => runs.has(t));
    const sim = S.simulate(times.map((t) => runs.get(t)), blocks.filter((b) => b.t >= from), o);
    out.play.push({ gapMin, checks: times.length, realised: sim.realised, endWorst: sim.endWorst, flips: sim.flips, winRate: sim.winRate, inMarket: sim.inMarket });
    // 2. what's worth buying: every ranked item at every half-hour with a full buy-then-sell cycle ahead
    const obs = [];
    for (const [t, run] of runs) {
      if (t + 2 * H > to) continue;
      const later = runs.get(t + H);
      for (const r of run.rows) {
        if (!(r.Q >= 1 && r.buy > 0 && r.sell > 0)) continue;
        let got = 0, sold = 0;
        let i = bAt.get(t); if (i == null) continue;
        for (; i < blocks.length && blocks[i].t < t + H && got < r.Q; i++) { const x = blocks[i].d[r.id];
          if (x && x[0] != null && x[1] && x[0] <= r.buy) got = Math.min(r.Q, got + share * x[1]); }
        const lr = later && later.byId.get(r.id), list = lr ? lr.sell : r.sell, net = run.net(list, r.id);
        for (; i < blocks.length && blocks[i].t < t + 2 * H && sold < got; i++) { const x = blocks[i].d[r.id];
          if (x && x[2] != null && x[3] && x[2] >= list) sold = Math.min(got, sold + share * x[3]); }
        obs.push({ f: r.f, picked: r.picked, placed: r.Q * r.buy, profit: sold * (net - r.buy), b: got / r.Q, s: got ? sold / got : 0 });
      }
    }
    const sum = (L, k) => L.reduce((a, x) => a + x[k], 0);
    const roi = (L) => { const v = sum(L, "placed"); return v ? 100 * sum(L, "profit") / v : 0; };
    const meanOf = (L, k) => L.length ? 100 * sum(L, k) / L.length : 0;
    const factors = [];
    for (const k of FKEYS) {
      const L = obs.filter((x) => x.f[k] != null);
      if (L.length < 100) continue;
      const q = [0, 1, 2, 3, 4].map((n) => L.filter((x) => Math.min(4, Math.floor(x.f[k] * 5)) === n));
      if (q.some((x) => x.length < 15)) continue;
      factors.push({ factor: k, label: LABEL[k], n: L.length, roiGap: roi(q[4]) - roi(q[0]), boughtGap: meanOf(q[4], "b") - meanOf(q[0], "b"), soldGap: meanOf(q[4], "s") - meanOf(q[0], "s"),
        roiTop: roi(q[4]), roiBottom: roi(q[0]) });
    }
    factors.sort((a, b) => b.roiGap - a.roiGap);
    const picks = obs.filter((x) => x.picked);
    out.worth.push({ gapMin, items: obs.length, roiAll: roi(obs), roiPicks: roi(picks), picks: picks.length, profitable: obs.length ? 100 * obs.filter((x) => x.profit > 0).length / obs.length : 0,
      bought: meanOf(obs, "b"), sold: meanOf(obs, "s"), factors });
    if (log) log(`${mode} ${gapMin}m: play ${Math.round(sim.realised / 1e3)}k; ${obs.length} item-checks, ROI all ${roi(obs).toFixed(2)}%, picks ${roi(picks).toFixed(2)}%`);
  }
  return out;
}

const k = (x) => (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) / 1e3).toLocaleString("en-GB") + "k";
const label = (m) => m < 60 ? m + " min" : (m / 60) + " h";
const p = (x) => (x >= 0 ? "+" : "") + x.toFixed(1);
function print(o) {
  const L = [`${o.mode === "hc" ? "Hardcore" : "Main game"}, cash ${k(o.cash).slice(1)}, share of trading ${Math.round(o.share * 100)}%, ${new Date(o.from * 1000).toISOString().slice(0, 16)} to ${new Date(o.to * 1000).toISOString().slice(0, 16)} UTC`,
    "", "Play (checks around the clock): gap | made (matched) | incl. unsold | flips | won | cash in market"];
  for (const r of o.play) L.push(`  ${label(r.gapMin).padEnd(7)} | ${k(r.realised).padStart(8)} | ${k(r.endWorst).padStart(8)} | ${r.flips} | ${Math.round((r.winRate || 0) * 100)}% | ${Math.round(r.inMarket * 100)}%`);
  for (const w of o.worth) {
    L.push("", `What's worth buying, ${label(w.gapMin)} gap: ${w.items} item-checks; profit ${w.roiAll.toFixed(2)}% of gp placed (picks ${w.roiPicks.toFixed(2)}%), ${w.profitable.toFixed(0)}% made money, bought ${w.bought.toFixed(0)}%, sold ${w.sold.toFixed(0)}%`,
      "  factor (top fifth − bottom fifth) | profit % pts | bought pts | sold pts | top fifth profit %");
    for (const f of w.factors) L.push(`  ${f.label.padEnd(26)} | ${p(f.roiGap).padStart(6)} | ${p(f.boughtGap).padStart(6)} | ${p(f.soldGap).padStart(6)} | ${f.roiTop.toFixed(2)}`);
  }
  return L.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const modes = opt("mode") ? [opt("mode")] : ["hc", "main"], share = opt("share") != null ? +opt("share") : 1, res = [];
  for (const m of modes) { const o = study(dir, m, share, (s) => console.error(s)); res.push(o); console.log(print(o) + "\n"); }
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(res));
}
module.exports = { study, GAPS };
