/* Dec 13 (Sam): weight search for one "Next check in" option, judged in Edd's whole game (as factor-game.js: 8 slots,
   10m, a check every interval around the clock, stuck bids raised and listings cut as Your offers advises, unsold at
   the buyers' price, 100% of the trading at our price). One weight at a time over GRID, starting from the live set,
   keeping a change only if the training days' total rises by more than 1%; repeated until a round changes nothing (at
   most 3). The held-back days are scored only at the end, for the live, old, smooth, fixed, vol and searched sets.
   Usage: node tools/analysis/search-game.js <data-dir> <gap-min> <train days a,b,c> <held-back days d,e> <out.json>
   A held-back day that hasn't finished is scored up to the last block. */
"use strict";
const fs = require("fs");
const R = require("./replay.js"), S = require("../sim.js"), WS = require("./weight-study.js"), WC = require("./weight-candidates.js"), Core = require("../../core.js");
const [dir, gapArg, trainArg, heldArg, out] = process.argv.slice(2);
const g = +gapArg, TRAIN = trainArg.split(","), HELD = heldArg.split(","), GRID = [0, 5, 10, 20, 30, 40];
const KEYS = Core.FACTORS.map(([k]) => k), LABEL = Object.fromEntries(Core.FACTORS.map(([k, l]) => [k, l]));
const ctx = R.load(dir, "hc"), last = ctx.own.ts[ctx.own.ts.length - 1] + 300;
function play(S0, W, lo, hi) {
  const tot = KEYS.reduce((s, k) => s + (W[k] || 0), 0); if (!(tot > 0)) return -Infinity;
  let sum = 0; const runOf = new Map(), cache = new Map();
  for (const { o0, runs } of S0.sets) {
    const rs = runs.filter((r) => r.ts >= lo && r.ts < hi); for (const r of rs) runOf.set(r.ts, r);
    const bl = S0.blocks.filter((b) => b.t >= lo && b.t < hi);
    const score = (rec) => { const key = rec.ts + ":" + rec.ids[0]; let v = cache.get(key); if (v != null) return v;
      const run = runOf.get(rec.ts), row = run && run.byId.get(String(rec.ids[0]));
      v = row ? KEYS.reduce((s, k) => s + (W[k] || 0) * (row.f[k] == null ? 0.5 : row.f[k]), 0) / tot : -1; cache.set(key, v); return v; };
    sum += S.simulate(rs, bl, Object.assign({}, o0, { share: 1, score })).endWorst;
  }
  return sum;
}
WS.setGaps([g]);
const day = (d) => { const lo = Date.parse(d + "T00:00:00Z") / 1000, hi = Math.min(lo + 86400, last); return { d, lo, hi, S0: WS.setup(dir, "hc", hi, { ctx, from: lo, to: hi }) }; };
const train = TRAIN.map(day); console.error("training days loaded");
const total = (W, days) => days.reduce((s, x) => s + play(x.S0, W, x.lo, x.hi), 0);
const live = Core.defaultWeights("hc", g / 60);
let best = Object.assign({}, live), bestV = total(best, train); const startV = bestV, steps = [];
console.error("live on training days", (bestV / 1e6).toFixed(2) + "m");
for (let round = 1; round <= 3; round++) {
  let changed = false;
  for (const k of KEYS) for (const v of GRID) {
    if ((best[k] || 0) === v) continue;
    const W = Object.assign({}, best, { [k]: v }), val = total(W, train);
    if (val > bestV * 1.01) { steps.push({ round, factor: k, label: LABEL[k], from: best[k] || 0, to: v, train_gp: Math.round(val) }); best = W; bestV = val; changed = true;
      console.error("round", round, LABEL[k], "→", v, (val / 1e6).toFixed(2) + "m"); }
  }
  if (!changed) break;
}
const held = HELD.map(day), sets = { live, table: WS.OLD_W, smooth: WC.SMOOTH[g], fixed: Object.assign({}, live, WC.FIXES[g] || {}), vol: Object.assign({}, live, { volLim: 20 }), searched: best };
const result = { gap_min: g, train: TRAIN, held: HELD.map((d) => d + (Date.parse(d + "T00:00:00Z") / 1000 + 86400 > last ? " (to " + new Date(last * 1000).toISOString().slice(11, 16) + " UTC)" : "")),
  live, searched: best, steps, train_live_gp: Math.round(startV), train_searched_gp: Math.round(bestV), scores: [] };
for (const [name, W] of Object.entries(sets)) for (const x of train.concat(held))
  result.scores.push({ set: name, day: x.d, held_back: HELD.includes(x.d), made_gp: Math.round(play(x.S0, W, x.lo, x.hi)) });
fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.error("done");
