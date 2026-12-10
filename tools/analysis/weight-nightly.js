#!/usr/bin/env node
/* Nightly weight comparison (Dec 10, Sam): once a UTC day has finished, replay it for every check gap with each
   candidate weight set and add the totals to results/weights-daily-hc.json, so the sets can be compared on days none
   of them was chosen with. Edd's game is simulated as in weight-study.js (fresh at 00:00 UTC with 10m and 8 slots, every
   gap from up to 4 start times, 30% and all of the trading, incl. unsold at the day's end). Totals only, no item names.

   Sets: live (Hardcore's weights for the gap, core.js), table (the old weights), smooth and fixed (weight-candidates.js).
   Days up to 10 Dec were used to choose the live sets (chosen: true); 11 Dec is the first fresh day.

   Run by the backtest workflow after each log; it scores at most one day per run, the oldest unscored finished day
   (from 10 Dec, the last 7 days at most), and does nothing otherwise.
   Usage: node tools/analysis/weight-nightly.js <data-dir> [--day 2026-12-11] [--force] */
"use strict";
const fs = require("fs"), path = require("path");
const R = require("./replay.js"), WS = require("./weight-study.js"), WC = require("./weight-candidates.js"), Core = require("../../core.js");

const GAPS = [30, 60, 120, 240, 480], FIRST_DAY = "2026-12-10", LAST_CHOSEN = "2026-12-10";
const day0 = (d) => Date.parse(d + "T00:00:00Z") / 1000;
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);

function scoreDay(dir, day, log) {
  const ctx = R.load(dir, "hc"), lo = day0(day), hi = lo + 86400, out = {};
  const lastBlock = ctx.own.ts[ctx.own.ts.length - 1];
  if (lastBlock + 300 < hi) throw new Error(day + " has not finished in the data (last block " + new Date(lastBlock * 1000).toISOString() + ")");
  for (const g of GAPS) {
    WS.setGaps([g]);
    const S0 = WS.setup(dir, "hc", hi, { ctx, from: lo, to: hi });
    const sets = { live: Core.defaultWeights("hc", g / 60), table: WS.OLD_W, smooth: WC.SMOOTH[g], fixed: Object.assign({}, Core.defaultWeights("hc", g / 60), WC.FIXES[g]) };
    out[g] = {};
    for (const [name, W] of Object.entries(sets)) out[g][name] = Math.round(WS.evalW(S0, W, lo, hi).sum);
    if (log) log(day + " " + g + "m " + JSON.stringify(out[g]));
  }
  return out;
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const file = path.join(dir, "results", "weights-daily-hc.json");
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { about: "Hardcore weight sets compared per finished UTC day (tools/analysis/weight-nightly.js); gp made incl. unsold, summed over the gap's start times and 30%/all trading", days: {} };
  const now = Date.now() / 1000;
  let day = opt("day");
  if (!day) {
    // the oldest finished day (30 minutes after midnight UTC) not yet scored, within the last 7 days
    for (let t = Math.max(day0(FIRST_DAY), day0(iso(now)) - 7 * 86400); t + 86400 + 1800 <= now; t += 86400) if (!store.days[iso(t)]) { day = iso(t); break; }
  }
  if (!day || (store.days[day] && !args.includes("--force"))) { console.log("weight-nightly: nothing to score"); process.exit(0); }
  const started = Date.now();
  const res = scoreDay(dir, day, (s) => console.log(s));
  store.days[day] = { gaps: res, chosen: day <= LAST_CHOSEN, scoredAt: new Date().toISOString() };
  store.updated = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 1));
  console.log("weight-nightly: scored " + day + " in " + Math.round((Date.now() - started) / 1000) + "s");
}
module.exports = { scoreDay, GAPS };
