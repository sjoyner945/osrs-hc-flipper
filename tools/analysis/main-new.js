#!/usr/bin/env node
/* Dec 16 (Sam: "How does the new screener work on the main game? Does it capture larger ticket items or still
   limited?"). Edd's play on the main game (900m, 8 slots, a check every 30 minutes all day, live advice, GE tax, all
   of the trading at our price), per day from 8 Dec, two ways:
     live   the main game as it is (all checks, the weight table, cash per slot)
     hcNew  the 16 Dec Hardcore setup: checks 9-14 and 16 left out, min 3 traded, items up to the 25% cap, latest-trade
            rule within 1%, and the fitted weights (HC_FIT_1216)
     liveFit, leanFit (FITW=<fit-table output>): weights fitted on the main game's own table, with today's main checks
            or with the slimmer Hardcore-style checks and items up to the 25% cap
   Reports profit, average cash in the market, and how much of the profit came from trades of 20m or more.
   Usage: node tools/analysis/main-new.js <data-dir> <out.json> */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js"), Core = require("../../core.js");
const [dir, outFile, ONLY] = process.argv.slice(2), cash = 900e6, BIG = 20e6;
const ctx = R.load(dir, "main");
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
const days = []; for (let a = from; a < to;) { const b = Math.min(to, (Math.floor(a / 86400) + 1) * 86400); days.push([new Date(a * 1000).toISOString().slice(5, 10), a, b]); a = b; }
const FITW = process.env.FITW ? JSON.parse(require("fs").readFileSync(process.env.FITW, "utf8")) : { searched: {} };
const LEAN = { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap", latestUp: 0.01 };
const V = { live: {}, liveFit: { weights: FITW.searched }, leanFit: Object.assign({}, LEAN, { weights: FITW.searched }), hcNew: { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap", latestUp: 0.01, weights: Object.assign({}, Core.WORLD_W.hc[30]) } };
const out = {};
for (const [name, set] of Object.entries(V)) {
  const o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin: 30, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24, raiseRule: T.RAISE_RULE, fillLog: [] });
  const res = {};
  if (ONLY && name !== ONLY) continue;
  for (const [day, lo, hi] of days) {      // one day at a time (each day starts fresh), so the checks of one day only are in memory
    const rs = S.checkTimes(lo, hi, o0).map((t) => R.runAt(ctx, t, Object.assign({ cash, slots: 8, checkH: 0.5, maxFill: 4 }, set))).filter(Boolean);
    const bl = blocks.filter((b) => b.t >= lo && b.t < hi);
    const r = S.simulate(rs, bl, Object.assign({}, o0, { share: 1, fillLog: [] }));
    const fl = r.flipList || [], big = fl.filter((f) => f.qty * f.buy >= BIG);
    if (global.gc) global.gc();
    res[day] = { profit: Math.round(r.endWorst), inMarket: Math.round(r.inMarket), flips: fl.length, bigFlips: big.length,
      bigProfit: Math.round(big.reduce((s, f) => s + f.profit, 0)), biggest: Math.round(Math.max(0, ...fl.map((f) => f.qty * f.buy))) };
  }
  out[name] = res; require("fs").writeFileSync(outFile, JSON.stringify(out, null, 1));
  console.log(name.padEnd(6), Object.entries(res).map(([k, v]) => k + " " + (v.profit / 1e6).toFixed(1) + "m in " + (v.inMarket / 1e6).toFixed(0) + "m big " + v.bigFlips + "/" + v.flips).join(" | "));
}
require("fs").writeFileSync(outFile, JSON.stringify(out, null, 1));
