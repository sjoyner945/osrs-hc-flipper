#!/usr/bin/env node
/* Spec v2 test 1 (Dec 9): how often should Edd check? Plays the "play like Edd" simulation (tools/sim.js) on a fixed
   check timetable for each interval, per game mode: 15 and 30 minutes, 1, 2, 4 and 8 hours, from 08:00 to 23:00 London
   with offers left in overnight. Each interval runs from several start offsets (08:00, 08:10, 08:20) because one path
   through the day is noisy. Profit counts matched trades only (a sale paired with its buy); unsold stock is reported
   apart, valued at what buyers pay. Totals only.

   Usage: node tools/analysis/checks.js <data-dir> [--mode hc|main] [--from YYYY-MM-DD] [--json] */
"use strict";
const S = require("../sim.js"), { cli } = require("./table.js");

const INTERVALS = [15, 30, 60, 120, 240, 480], OFFSETS = [0, 10, 20], CASH = { hc: 10e6, main: 900e6 };

function study(dir, mode, from) {
  const { runs, blocks } = S.load(dir, mode, from ? Date.parse(from + "T00:00:00Z") / 1000 : 0);
  const out = { mode, cash: CASH[mode], from: blocks.length ? blocks[0].t : null, to: blocks.length ? blocks[blocks.length - 1].t + 300 : null, runs: runs.length, rows: [] };
  for (const checkMin of INTERVALS) {
    const res = OFFSETS.map((offsetMin) => S.simulate(runs, blocks, { cash: CASH[mode], grid: true, checkMin, offsetMin }));
    const mean = (f) => res.reduce((s, r) => s + f(r), 0) / res.length;
    const days = [...new Set(res.flatMap((r) => Object.keys(r.byDay)))].sort();
    out.rows.push({ checkMin, realised: mean((r) => r.realised), low: Math.min(...res.map((r) => r.realised)), high: Math.max(...res.map((r) => r.realised)),
      endWorst: mean((r) => r.endWorst), flips: mean((r) => r.flips), winRate: mean((r) => r.winRate || 0), inMarket: mean((r) => r.inMarket),
      checks: mean((r) => r.counts.checks), byDay: Object.fromEntries(days.map((d) => [d, mean((r) => r.byDay[d] || 0)])) });
  }
  return out;
}

const label = (m) => m < 60 ? m + " min" : (m / 60) + " h";
const k = (x) => (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) / 1e3).toLocaleString("en-GB") + "k";
function print(o) {
  const L = [`${o.mode === "hc" ? "Hardcore" : "Main game"}, cash ${k(o.cash).slice(1)}, ${new Date(o.from * 1000).toISOString().slice(0, 16)} to ${new Date(o.to * 1000).toISOString().slice(0, 16)} UTC`,
    "Check every | made (matched trades), mean of 3 starts [low, high] | incl. unsold at buyers' price | flips | won | cash in market | checks"];
  for (const r of o.rows) L.push(`${label(r.checkMin).padEnd(11)} | ${k(r.realised).padStart(7)} [${k(r.low)}, ${k(r.high)}] | ${k(r.endWorst).padStart(7)} | ${r.flips.toFixed(0).padStart(4)} | ${Math.round(r.winRate * 100)}% | ${Math.round(r.inMarket * 100)}% | ${r.checks.toFixed(0)}`);
  const days = [...new Set(o.rows.flatMap((r) => Object.keys(r.byDay)))].sort();
  L.push("Made by day (UTC): " + days.join(", "));
  for (const r of o.rows) L.push(`${label(r.checkMin).padEnd(11)} | ${days.map((d) => k(r.byDay[d] || 0)).join(", ")}`);
  return L.join("\n");
}

if (require.main === module) {
  const { dir, opt } = cli(process.argv.slice(2));
  for (const mode of opt.mode ? [opt.mode] : ["hc", "main"]) { const o = study(dir, mode, opt.from); console.log("json" in opt ? JSON.stringify(o) : print(o) + "\n"); }
}
module.exports = { study, INTERVALS, OFFSETS };
