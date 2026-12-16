#!/usr/bin/env node
/* Dec 12 (Sam): two fixes after Edd's iron ore and Infinity boots losses, in the play-like-Edd simulation.
     fall24: leave out items down more than X over 24h (iron ore was picked while down 19% and kept falling);
     thinHi: when nobody bought in the past hour, "anchor" lists no higher than the latest sellers' price plus the 24h
             average spread, "skip" leaves the item out (boots were listed at the 4h buyers' average while sellers dumped).
   Each variant replays every check with those settings (live weights), and Edd's play is simulated per day, at all of
   the trading (share 1) and at 30% of it. Profit includes stock held at the end, valued at the sellers' price. Totals only.
   Usage: node tools/analysis/fix-test.js <data-dir> <out.json> <variant> ...   (variants: base fall05 fall10 fall15
   fall20 anchor skip fall10anchor fall10skip) */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js");
const [dir, outFile, ...names] = process.argv.slice(2);
const FITW = process.env.FITW ? JSON.parse(require("fs").readFileSync(process.env.FITW, "utf8")) : { searched: {}, nine: {} };
const VARIANTS = { base: {}, off: { thinHi: "" }, tod: { tod: true }, skipLo: { thinLo: "skip" },
  // Dec 16 (Sam): slimmer checks, afford up to the cap, and weights fitted on the 5-minute table (fit-table.js)
  lean: { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap" },
  leanFit: { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap", weights: FITW.searched },
  leanNine: { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap", weights: FITW.nine },
  // Dec 16 (Sam): price and stuck-bid fixes on top of the live settings (o.* go to the simulation, the rest to the engine)
  hold: { sim: { hold: true } }, flipLevel: { flipLevel: true }, latestCap: { latestCap: 0.03 }, decay: { decay: true }, latestUp: { latestUp: true }, latestUp1: { latestUp: 0.01 },
  leanClean: { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap", weights: FITW.clean }, fall05: { fall24: 0.05 }, fall10: { fall24: 0.1 }, fall15: { fall24: 0.15 }, fall20: { fall24: 0.2 },
  anchor: { thinHi: "anchor" }, skip: { thinHi: "skip" }, fall10anchor: { fall24: 0.1, thinHi: "anchor" }, fall10skip: { fall24: 0.1, thinHi: "skip" } };
const ctx = R.load(dir, "hc"), cash = 10e6, d = (s) => Date.parse(s) / 1000;
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
const days = []; for (let a = from; a < to;) { const b = Math.min(to, (Math.floor(a / 86400) + 1) * 86400);
  days.push([new Date(a * 1000).toISOString().slice(5, 10), a, b]); a = b; }
const out = {};
for (const name of names) {
  out[name] = {};
  for (const checkMin of (process.env.GAPS || "30,60,120,240").split(",").map(Number)) {
    const gapH = checkMin / 60, o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24, raiseRule: T.RAISE_RULE });
    const V = Object.assign({}, VARIANTS[name]), simO = V.sim || {}; delete V.sim;
    const runs = S.checkTimes(from, to, o0).map((t) => R.runAt(ctx, t, Object.assign({ cash, slots: 8, checkH: gapH, maxFill: Math.max(4, gapH) }, V))).filter(Boolean);
    const res = {};
    for (const [day, lo, hi] of days) {
      const rs = runs.filter((r) => r.ts >= lo && r.ts < hi), bl = blocks.filter((b) => b.t >= lo && b.t < hi);
      res[day] = [1, 0.3].map((share) => Math.round(S.simulate(rs, bl, Object.assign({}, o0, simO, { share })).endWorst));
    }
    out[name][checkMin] = res;
    console.log(name.padEnd(12), (checkMin + "m").padEnd(5), Object.entries(res).map(([k, v]) => k + " " + (v[0] / 1e6).toFixed(2) + "/" + (v[1] / 1e6).toFixed(2)).join("  "));
    require("fs").writeFileSync(outFile, JSON.stringify(out, null, 1));
  }
}
