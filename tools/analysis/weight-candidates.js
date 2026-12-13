#!/usr/bin/env node
/* Weight candidates (Dec 10, Sam: "how shall we change the weightings for each interval?"). Scores named weight sets
   for one check gap on Edd's simulated game (as weight-study.js: every gap from up to 4 start times, 30% and all of the
   trading, incl. unsold), on 8 Dec 18:05 to 10 Dec 00:00, on 10 Dec, and on 10 Dec after 15:30 (after every set here
   was chosen), so a set that only fits one stretch shows up.

     live    Hardcore's weights for this gap now (core.js)
     table   the old weight table
     smooth  one set per gap that changes gradually from 30 minutes to 8 hours, read off the factor-by-gap results
             (horizon-study.js): margin factors grow with the gap, "trading right now" factors shrink, factors that
             point the wrong way at every gap get 0, and the fill-helping ones keep a little weight
     fixed   the live set with the clashes fixed (see FIXES)
     vol     the live set plus volume vs limit at 20 (Dec 12)

   Usage: node tools/analysis/weight-candidates.js <data-dir> --gap 60 [--json out.json] */
"use strict";
const WS = require("./weight-study.js"), Core = require("../../core.js");
const T = (o) => Object.assign(Object.fromEntries(Core.FACTORS.map(([k]) => [k, 0])), o);
const SMOOTH = {
  30: T({ nowroi: 15, roi: 20, msig: 20, profit: 30, crash: 30, entry: 0, steady: 10, cheap: 5, gpMargin: 0, buyAct: 5, buyFresh: 5, cons: 10, persist: 5, speed: 5 }),
  60: T({ nowroi: 20, roi: 20, msig: 20, profit: 30, crash: 30, entry: 5, steady: 10, cheap: 10, gpMargin: 0, buyAct: 5, buyFresh: 5, cons: 10, persist: 5, speed: 5 }),
  120: T({ nowroi: 25, roi: 25, msig: 20, profit: 30, crash: 30, entry: 10, steady: 5, cheap: 10, gpMargin: 5, buyAct: 0, buyFresh: 5, cons: 5, persist: 0, speed: 0 }),
  240: T({ nowroi: 30, roi: 25, msig: 20, profit: 30, crash: 30, entry: 10, steady: 5, cheap: 10, gpMargin: 5, buyAct: 0, buyFresh: 0, cons: 5, persist: 0, speed: 0 }),
  480: T({ nowroi: 30, roi: 20, msig: 20, profit: 30, crash: 20, entry: 15, steady: 0, cheap: 10, gpMargin: 5, buyAct: 0, buyFresh: 0, cons: 0, persist: 0, speed: 0 })
};
// the clashes on the side-by-side table: big weights on factors that point the wrong way, none on ones that clearly help
const FIXES = {
  30: {},
  60: { crash: 30, alch: 0, sellTight: 0, speed: 10, persist: 10 },
  120: { entry: 10, steady: 5, nowroi: 25 },
  240: { entry: 10, nowroi: 25, cons: 10 },
  480: { entry: 10, profit: 30, nowroi: 25 }
};

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0], opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const gap = +opt("gap"); WS.setGaps([gap]);
  const S0 = WS.setup(dir, "hc", Date.parse("2026-12-10T00:00Z") / 1000);
  const table = Object.fromEntries(Core.FACTORS.map(([k, , w]) => [k, w])), live = Core.defaultWeights("hc", gap / 60);
  const sets = { live, table, smooth: SMOOTH[gap], fixed: Object.assign({}, live, FIXES[gap]), vol: Object.assign({}, live, { volLim: 20 }) };
  const cuts = { "8-9 Dec": [S0.from, Date.parse("2026-12-10T00:00Z") / 1000], "10 Dec": [Date.parse("2026-12-10T00:00Z") / 1000, S0.to + 1],
    "10 Dec after 15:30": [Date.parse("2026-12-10T15:30Z") / 1000, S0.to + 1] };
  const out = { gap, to: S0.to, sets, results: {} };
  for (const [name, W] of Object.entries(sets)) { out.results[name] = {};
    for (const [c, [lo, hi]] of Object.entries(cuts)) out.results[name][c] = WS.evalW(S0, W, lo, hi).sum; }
  const k = (x) => (x / 1e6).toFixed(2) + "m";
  console.log(`gap ${gap} min (data to ${new Date(S0.to * 1000).toISOString().slice(0, 16)})`);
  for (const [name, r] of Object.entries(out.results)) console.log(name.padEnd(7), Object.entries(r).map(([c, v]) => c + " " + k(v)).join(" · "));
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(out));
}
// main game (Dec 11): each gap's own weight search (weight-study.js --mode main --start both, searched 8 Dec 18:05 to
// 10 Dec), as changes to the table, and gp-profit variants that put more of the cash to work (main-cash-study.js)
const MAIN_SEARCH = {
  30: { profit: 40, roi: 5, nowroi: 10, msig: 0, cheap: 10, steady: 20, flow: 10 },
  60: { profit: 40, nowroi: 5, speed: 10, flow: 30, crash: 5 },
  120: { profit: 30, roi: 30, nowroi: 10, trend: 10, flow: 10, crash: 0, buyAct1: 5, buyFresh: 10, sizeFit: 10 },
  240: { roi: 5, steady: 40, crash: 10, buyAct: 30 },
  480: { profit: 20, msig: 10, speed: 20, alch: 20, steady: 40 }
};
const MAIN_VARIANTS = { profit10: { profit: 10 }, safer20: { profit: 20, crash: 30, msig: 30 } };
// Dec 13 (Sam): the 30-minute set searched in Edd's whole game at 100% of the trading (tools/analysis/search-game.js),
// trained on 9–11 Dec: 6.08m → 8.01m there, 3.15m → 3.39m on 12 Dec and 13 Dec to 15:00 (old table 3.32m). Tracked nightly.
const SEARCH30 = {profit: 10, roi: 30, nowroi: 40, msig: 30, cons: 20, cheap: 5, speed: 5, steady: 5, persist: 40, crash: 20};
module.exports = { SMOOTH, FIXES, MAIN_SEARCH, MAIN_VARIANTS, SEARCH30 };
