#!/usr/bin/env node
/* Dec 16 (Sam: "an example 8 hour trading day checking every 30 mins", with charts of what filled and what didn't).
   Plays Edd's game (tools/sim.js) over one window with the live settings (Hardcore, 10m, 8 slots, a check every 30
   minutes, the page's advice at each check), and writes the step-by-step record plus every bid item's five-minute
   prices from an hour before its first bid to the end, for the walkthrough page. Fills as in the replay tests: a bid
   fills from sellers' trades at or under it, a listing from buyers' trades at or over it, all of the volume.
   WORLD=main (900m), SET=<json of engine settings> for a test setup, SHARE=<fill share> (Dec 16).
   Usage: node tools/analysis/day-walk.js <data-dir> <start ISO, London time = UTC in December> <hours> <out.json> */
"use strict";
const fs = require("fs");
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js");
const [dir, startS, hoursS, outFile] = process.argv.slice(2);
const WORLD = process.env.WORLD || "hc", CASH = WORLD === "main" ? 900e6 : 10e6;
const SET = process.env.SET ? JSON.parse(fs.readFileSync(process.env.SET, "utf8")) : {};   // extra engine settings (test setups)
const ctx = R.load(dir, WORLD, { hist7Back: true }), from = Date.parse(startS) / 1000, hours = +hoursS || 8, to = from + hours * 3600;
const meta = ctx.meta, name = (id) => (meta.map[id] && meta.map[id].n) || String(id);
const startH = new Date(from * 1000).getUTCHours();
const o = Object.assign({}, S.DEFAULTS, { cash: CASH, grid: true, checkMin: 30, offsetMin: 0, staleMin: 1, dayStart: startH, dayEnd: startH + hours, tz: "UTC", share: process.env.SHARE ? +process.env.SHARE : S.DEFAULTS.share, raiseRule: T.RAISE_RULE, trace: [], fillLog: [] });
const runs = [];
for (let t = from; t < to; t += 1800) { const r = R.runAt(ctx, t, Object.assign({ cash: CASH, slots: 8, checkH: 0.5, maxFill: 4 }, SET)); if (r) runs.push(r); }
const blocks = ctx.own.ts.filter((t) => t >= from && t < to).map((t) => ({ t, d: ctx.own.five[t] }));
const res = S.simulate(runs, blocks, o);
// every item bid on: its prices from an hour before its first bid to the end
const ids = new Set(); let first = {};
for (const step of o.trace) for (const a of step.acts) if (a.do === "buy") { ids.add(String(a.id)); if (first[a.id] == null) first[a.id] = step.t; }
const series = {};
for (const id of ids) { const w = [];
  for (const t of ctx.own.ts) { if (t < first[id] - 3600 || t >= to) continue; const x = ctx.own.five[t][id]; if (!x) continue; w.push([t, x[1] ? Math.round(x[0]) : null, x[1] || 0, x[3] ? Math.round(x[2]) : null, x[3] || 0]); }
  series[id] = w; }
const out = { from, to, cash: o.cash, result: { realised: Math.round(res.realised), endWorst: Math.round(res.endWorst), endBest: Math.round(res.endBest) },
  names: Object.fromEntries([...ids].map((id) => [id, name(id)])), limits: Object.fromEntries([...ids].map((id) => [id, meta.map[id] && meta.map[id].l])),
  trace: o.trace.map((s) => ({ t: s.t, acts: s.acts, holds: s.holds })), fills: o.fillLog.map((f) => [f.t, String(f.id), f.buy ? 1 : 0, Math.round(f.n), f.price]), series };
fs.writeFileSync(outFile, JSON.stringify(out));
console.log("checks", o.trace.length, "items bid on", ids.size, "result", JSON.stringify(out.result));
