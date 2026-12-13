/* Dec 13 (Sam: "the 30m interval should test every 30 mins and adjust sell and buy prices as per Edd's behaviour, and
   the same for the longer ones"). Each factor's worth in Edd's whole game, per finished UTC day and per "Next check in"
   option (30m, 1h, 2h, 4h, 8h, 10h). The game is tools/sim.js as in the nightly weight comparison (weight-nightly.js):
   8 slots, 10m, checks around the clock at the interval (long ones from up to 4 start times, summed), stuck bids raised
   and unsold listings cut as Your offers advises, unsold stock counted at the buyers' price; here only 100% of the
   trading at our price (Edd's fills confirmed it). The live weights for that interval are the base. A factor with
   weight: effect = base − the same game with it at 0 (above zero: it earns its place). A factor at 0: effect = the game
   with it at 20 − base (above zero: switching it on would help). Ranks are scored as core.js does.
   Usage: node tools/analysis/factor-game.js <data-dir> <out.json> [days 2026-12-09,…] [gaps 30,60,…] */
"use strict";
const fs = require("fs");
const R = require("./replay.js"), S = require("../sim.js"), WS = require("./weight-study.js"), Core = require("../../core.js");
const dir = process.argv[2], out = process.argv[3];
const DAYS = (process.argv[4] || "2026-12-09,2026-12-10,2026-12-11,2026-12-12").split(",");
const GAPS = (process.argv[5] || "30,60,120,240,480,600").split(",").map(Number);
const KEYS = Core.FACTORS.map(([k]) => k), LABEL = Object.fromEntries(Core.FACTORS.map(([k, l]) => [k, l]));
const ctx = R.load(dir, "hc");
const res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : { about: "factor-game.js: each factor's worth in Edd's simulated game, gp incl. unsold, 100% share", rows: [] };
const done = new Set(res.rows.map((r) => r.day + ":" + r.gap_min));
function play(S0, W, lo, hi) {   // weight-study.js evalW, 100% share only
  const tot = KEYS.reduce((s, k) => s + (W[k] || 0), 0); if (!(tot > 0)) return NaN;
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
for (const day of DAYS) for (const g of GAPS) {
  if (done.has(day + ":" + g)) continue;
  const t0 = Date.now(), lo = Date.parse(day + "T00:00:00Z") / 1000, hi = lo + 86400;
  WS.setGaps([g]);
  const S0 = WS.setup(dir, "hc", hi, { ctx, from: lo, to: hi });
  const live = Core.defaultWeights("hc", g / 60), base = play(S0, live, lo, hi);
  for (const k of KEYS) {
    const on = (live[k] || 0) > 0, W = Object.assign({}, live, { [k]: on ? 0 : 20 }), test = play(S0, W, lo, hi);
    res.rows.push({ day, gap_min: g, factor: k, label: LABEL[k], weight_now: live[k] || 0, test: on ? "switched off" : "switched on at 20",
      base_gp: Math.round(base), test_gp: Math.round(test), effect_gp: Math.round(on ? base - test : test - base) });
  }
  res.updated = new Date().toISOString(); fs.writeFileSync(out, JSON.stringify(res));
  console.log(day, g + "m", "base", (base / 1e6).toFixed(2) + "m", ((Date.now() - t0) / 1000).toFixed(0) + "s");
}
