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

// Dec 13 (Sam): 10h (the screener's "Overnight") scored too; it uses the 8h weights
// Dec 13 (Sam): the 30-minute and 2-hour sets changed, chosen with days up to 13 Dec, so fresh days start on 14 Dec
const GAPS = [30, 60, 120, 240, 480, 600], FIRST_DAY = "2026-12-10", LAST_CHOSEN = "2026-12-13", MAIN_LAST_CHOSEN = "2026-12-10";
const day0 = (d) => Date.parse(d + "T00:00:00Z") / 1000;
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);

// sets compared per mode: Hardcore (live per gap, table, smooth, fixed, vol); main game (Dec 11: live = the table, the
// gap's own search, profit 10 and the safer profit 20)
function setsFor(mode, g) {
  if (mode === "main") return { live: Core.defaultWeights("main", g / 60), search: Object.assign({}, WS.OLD_W, WC.MAIN_SEARCH[g]),
    profit10: Object.assign({}, WS.OLD_W, WC.MAIN_VARIANTS.profit10), safer20: Object.assign({}, WS.OLD_W, WC.MAIN_VARIANTS.safer20) };
  // Dec 12 (Sam): vol = the live set plus "volume vs limit" at 20, tracked at every gap (it beat live at 1h on 8–11 Dec)
  return { live: Core.defaultWeights("hc", g / 60), table: WS.OLD_W, smooth: WC.SMOOTH[g] || WC.SMOOTH[480], fixed: Object.assign({}, Core.defaultWeights("hc", g / 60), WC.FIXES[g] || WC.FIXES[480] || {}),
    vol: Object.assign({}, Core.defaultWeights("hc", g / 60), { volLim: 20 }), ...(TRACK[g] || {}) };
}
// Dec 13 (Sam): tracked beside the live set from 14 Dec: the sets replaced at 30 min and 2 h ("prev") and the
// runners-up of the review of 9–13 Dec (table weights for unnamed factors, as WORLD_W)
const T_ = (w) => Object.assign({}, WS.OLD_W, w), LEAN = { roi: 20, nowroi: 15, msig: 30, cheap: 0, speed: 0, steady: 10, crash: 10, sizeFit: 10 };
const TRACK = {
  30: { prev: T_(Core.HC_PREV[30]), searched: WC.SEARCH30, leaner_alch: T_(Object.assign({}, LEAN, { alch: 20 })) },
  60: { prev: T_(Core.HC_PREV[60]), profit_off_sizefit20: Object.assign({}, Core.defaultWeights("hc", 1), { profit: 0, sizeFit: 20 }) },
  120: { prev: T_(Core.HC_PREV[120]), c1_alch20: T_({ roi: 30, msig: 30, steady: 10, alch: 20 }) },
  240: { profit_off: Object.assign({}, Core.defaultWeights("hc", 4), { profit: 0 }) }
};
function scoreDay(dir, day, log, mode) {
  mode = mode || "hc";
  const ctx = R.load(dir, mode), lo = day0(day), hi = lo + 86400, out = {};
  const lastBlock = ctx.own.ts[ctx.own.ts.length - 1];
  if (lastBlock + 300 < hi) throw new Error(day + " has not finished in the data (last block " + new Date(lastBlock * 1000).toISOString() + ")");
  for (const g of GAPS) {
    WS.setGaps([g]);
    const S0 = WS.setup(dir, mode, hi, { ctx, from: lo, to: hi });
    const sets = setsFor(mode, g);
    out[g] = {};
    for (const [name, W] of Object.entries(sets)) out[g][name] = Math.round(WS.evalW(S0, W, lo, hi).sum);
    if (log) log(mode + " " + day + " " + g + "m " + JSON.stringify(out[g]));
  }
  return out;
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  // each mode keeps its own file; one day of one mode is scored per run, Hardcore first
  for (const mode of (opt("mode") ? [opt("mode")] : ["hc", "main"])) {
    const file = path.join(dir, "results", "weights-daily-" + mode + ".json");
    const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { about: (mode === "hc" ? "Hardcore" : "Main game") + " weight sets compared per finished UTC day (tools/analysis/weight-nightly.js); gp made incl. unsold (after GE tax in the main game), summed over the gap's start times, 100% of the trading at our price (Dec 13; 30% dropped)", days: {} };
    const now = Date.now() / 1000;
    let day = opt("day");
    if (!day) for (let t = Math.max(day0(FIRST_DAY), day0(iso(now)) - 7 * 86400); t + 86400 + 1800 <= now; t += 86400) if (!store.days[iso(t)] || store.days[iso(t)].share !== 1) { day = iso(t); break; }   // Dec 13: days scored with 30% too are scored again
    if (!day || (store.days[day] && store.days[day].share === 1 && !args.includes("--force"))) { console.log("weight-nightly " + mode + ": nothing to score"); continue; }
    const started = Date.now();
    let res; try { res = scoreDay(dir, day, (s) => console.log(s), mode); } catch (e) { console.log("weight-nightly " + mode + ": " + e.message); continue; }
    store.days[day] = { share: 1, gaps: res, chosen: day <= (mode === "hc" ? LAST_CHOSEN : MAIN_LAST_CHOSEN), scoredAt: new Date().toISOString() };
    store.updated = new Date().toISOString();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(store, null, 1));
    console.log("weight-nightly " + mode + ": scored " + day + " in " + Math.round((Date.now() - started) / 1000) + "s");
    break;   // one day per run keeps the step short
  }
}
module.exports = { scoreDay, GAPS };
