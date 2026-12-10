#!/usr/bin/env node
/* Weight study (Dec 10, Sam: "get Hardcore as good as possible"): which factor weights pick the best shortlist for the
   way Edd plays (checks about every 30 minutes; his saved views say "next check 0.5h").

   Every check is replayed once with each item's factor ranks (tools/analysis/replay.js runAt withRows); a weight set
   then only re-scores those ranks (score = Σ weight × rank ÷ Σ weights, as core.js does), so many sets are cheap to try.
   Edd's play is simulated (tools/sim.js) with Hardcore's live raise rule. The search (one weight at a time, keeping a
   change only if it helps) runs on the training days; the last day is held back and only scored at the end, so a set
   that merely fits the training days shows up there. "Incl. unsold" values stock held at the end at the sellers' price.

   Usage: node tools/analysis/weight-study.js <data-dir> [--mode hc] [--split 2026-12-10T00:00Z] [--json out.json] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), Core = require("../../core.js");

const GAPS = [30, 60], SHARES = [0.3, 1], GRID = [0, 5, 10, 20, 30, 40];
// OLD_W: the weight table (Hardcore before 10 Dec, the main game now); the search starts from the mode's live weights
const KEYS = Core.FACTORS.map(([k]) => k), OLD_W = Object.fromEntries(Core.FACTORS.map(([k, , w]) => [k, w]));
let NOW_W = OLD_W;

function setup(dir, mode, split) {
  const ctx = R.load(dir, mode), cash = mode === "hc" ? 10e6 : 900e6;
  const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
  const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
  const sets = [];
  for (const checkMin of GAPS) {
    const o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24, raiseRule: mode === "hc" ? { rel: true } : null });
    const gapH = checkMin / 60, runs = S.checkTimes(from, to, o0).map((t) => R.runAt(ctx, t, { cash, slots: 8, checkH: gapH, maxFill: Math.max(4, gapH) }, true)).filter(Boolean);
    for (const r of runs) { delete r.rows; }   // byId keeps what's needed
    sets.push({ checkMin, o0, runs });
  }
  return { ctx, cash, blocks, from, to, split, sets };
}

// one weight set over one window: summed incl.-unsold profit across gaps and shares
function evalW(S0, W, lo, hi, detail) {
  const tot = KEYS.reduce((s, k) => s + (W[k] || 0), 0); if (!(tot > 0)) return { sum: -Infinity };
  const runOf = new Map(), cache = new Map();
  let sum = 0; const parts = [];
  for (const { checkMin, o0, runs } of S0.sets) {
    const rs = runs.filter((r) => r.ts >= lo && r.ts < hi); for (const r of rs) runOf.set(r.ts, r);
    const bl = S0.blocks.filter((b) => b.t >= lo && b.t < hi);
    const score = (rec) => { const key = rec.ts + ":" + rec.ids[0]; let v = cache.get(key); if (v != null) return v;
      const run = runOf.get(rec.ts), row = run && run.byId.get(String(rec.ids[0]));
      v = row ? KEYS.reduce((s, k) => s + (W[k] || 0) * (row.f[k] == null ? 0.5 : row.f[k]), 0) / tot : -1; cache.set(key, v); return v; };
    for (const share of SHARES) {
      const r = S.simulate(rs, bl, Object.assign({}, o0, { share, score }));
      sum += r.endWorst; if (detail) parts.push({ checkMin, share, endWorst: r.endWorst, realised: r.realised, flips: r.flips });
    }
  }
  return { sum, parts };
}

function search(S0, log) {
  const lo = S0.from, mid = S0.split, hi = S0.to + 1;
  let W = Object.assign({}, NOW_W), best = evalW(S0, W, lo, mid).sum;
  log(`start (today's weights): train ${Math.round(best / 1e3)}k`);
  for (let pass = 1; pass <= 2; pass++) {
    let changed = false;
    for (const k of KEYS) {
      for (const v of GRID) { if (v === W[k]) continue;
        const W2 = Object.assign({}, W, { [k]: v }), s = evalW(S0, W2, lo, mid).sum;
        if (s > best * 1.002) { best = s; W = W2; changed = true; log(`pass ${pass}: ${k} → ${v}: train ${Math.round(s / 1e3)}k`); } }
    }
    if (!changed) break;
  }
  // tracking (spec v2 test 11): the live weights against the table's, on the held-back hours
  const old = { train: evalW(S0, OLD_W, lo, mid).sum, test: evalW(S0, OLD_W, mid, hi).sum, all: evalW(S0, OLD_W, lo, hi).sum };
  const out = { old, now: NOW_W, best: W,
    train: { now: evalW(S0, NOW_W, lo, mid, true), best: evalW(S0, W, lo, mid, true) },
    test: { now: evalW(S0, NOW_W, mid, hi, true), best: evalW(S0, W, mid, hi, true) },
    all: { now: evalW(S0, NOW_W, lo, hi, true), best: evalW(S0, W, lo, hi, true) } };
  return out;
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const mode = opt("mode") || "hc"; NOW_W = Core.defaultWeights(mode); const split = Date.parse(opt("split") || "2026-12-10T00:00Z") / 1000;
  const S0 = setup(dir, mode, split);
  console.error(`runs ready: ${S0.sets.map((s) => s.checkMin + "m " + s.runs.length).join(", ")}; train to ${new Date(split * 1000).toISOString()}, test to ${new Date(S0.to * 1000).toISOString()}`);
  const out = search(S0, (s) => console.error(s));
  const k = (x) => Math.round(x / 1e3).toLocaleString("en-GB") + "k";
  console.log("changed weights:", KEYS.filter((x) => out.best[x] !== out.now[x]).map((x) => `${x} ${out.now[x]}→${out.best[x]}`).join(", ") || "none");
  for (const w of ["train", "test", "all"]) console.log(`${w}: table weights ${k(out.old[w])} · today ${k(out[w].now.sum)} · new ${k(out[w].best.sum)} · ` +
    out[w].now.parts.map((p, i) => `${p.checkMin}m/${p.share}: ${k(p.endWorst)}→${k(out[w].best.parts[i].endWorst)}`).join(", "));
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(out));
}
module.exports = { setup, evalW, search };
