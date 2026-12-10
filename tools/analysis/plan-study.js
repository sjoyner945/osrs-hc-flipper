#!/usr/bin/env node
/* Plan study (Dec 10): does planning to the next check beat the old way of choosing, at each check interval?

   For each interval (15 and 30 minutes, 1, 2, 4 and 8 hours; checks from 08:00 to 23:00 London, offers left in
   overnight) the screener is re-run at every check from archived prices (replay.js), two ways:
     old: picks as before (4 hours to fill, listings judged over a fixed 2 hours)
     new: planned to the next check (listings judged over the gap to the next check; offers may take max(4, gap) hours
          to fill and size past the buy limit once per 4 hours; the last check of the day plans overnight)
   and Edd's play is simulated on each (tools/sim.js: 8 slots, his advice, the 25% limit, profit from matched trades).
   Both use the same replay, so the comparison is fair even though a replay is only close to what the page showed.

   Usage: node tools/analysis/plan-study.js <data-dir> [--mode hc|main] [--json out.json] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js");

const INTERVALS = [15, 30, 60, 120, 240, 480], CASH = { hc: 10e6, main: 900e6 };

function study(dir, mode, log) {
  const ctx = R.load(dir, mode), cash = CASH[mode];
  const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
  // the first replayed check needs a full day of hourly history behind it
  const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
  const base = { cash, slots: 8 }, cache = new Map();
  const run = (t, extra, key) => { const k = t + "|" + key; if (!cache.has(k)) cache.set(k, R.runAt(ctx, t, Object.assign({}, base, extra))); return cache.get(k); };
  const rows = [];
  for (const checkMin of INTERVALS) {
    const o = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin, offsetMin: 0, staleMin: 1 });
    const times = S.checkTimes(from, to, o);
    const out = { checkMin, checks: times.length };
    for (const arm of ["old", "new"]) {
      const runs = times.map((t, i) => {
        if (arm === "old") return run(t, {}, "old");
        const gapH = i + 1 < times.length ? (times[i + 1] - t) / 3600 : checkMin / 60;   // the last check of the day: overnight
        return run(t, { checkH: gapH, maxFill: Math.max(4, gapH) }, "new" + gapH);
      }).filter(Boolean);
      const r = S.simulate(runs, blocks.filter((b) => b.t >= from), o);
      out[arm] = { realised: r.realised, endWorst: r.endWorst, flips: r.flips, winRate: r.winRate, inMarket: r.inMarket, buys: r.counts.buys };
      if (log) log(`${mode} ${checkMin}m ${arm}: ${Math.round(r.realised / 1e3)}k from ${r.flips} flips`);
    }
    rows.push(out);
  }
  return { mode, cash, from, to, rows };
}

const k = (x) => (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) / 1e3).toLocaleString("en-GB") + "k";
const label = (m) => m < 60 ? m + " min" : (m / 60) + " h";
function print(o) {
  const L = [`${o.mode === "hc" ? "Hardcore" : "Main game"}, cash ${k(o.cash).slice(1)}, ${new Date(o.from * 1000).toISOString().slice(0, 16)} to ${new Date(o.to * 1000).toISOString().slice(0, 16)} UTC`,
    "Check every | old: made (matched) | new: made (matched) | old incl. unsold | new incl. unsold | flips old/new | won old/new"];
  for (const r of o.rows) L.push(`${label(r.checkMin).padEnd(11)} | ${k(r.old.realised).padStart(8)} | ${k(r.new.realised).padStart(8)} | ${k(r.old.endWorst).padStart(8)} | ${k(r.new.endWorst).padStart(8)} | ${r.old.flips}/${r.new.flips} | ${Math.round((r.old.winRate || 0) * 100)}%/${Math.round((r.new.winRate || 0) * 100)}%`);
  return L.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const modes = opt("mode") ? [opt("mode")] : ["hc", "main"], res = [];
  for (const m of modes) { const o = study(dir, m, (s) => console.error(s)); res.push(o); console.log(print(o) + "\n"); }
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(res));
}
module.exports = { study, INTERVALS };
