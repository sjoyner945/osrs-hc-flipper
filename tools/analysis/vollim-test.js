#!/usr/bin/env node
/* Dec 11 (Sam): the "volume vs limit" factor in the play-like-Edd simulation. For each check gap: the live Hardcore set
   against the live set plus volLim at 10, 20, 30 and 40, scored per stretch (8–9 Dec, 10 Dec, 11 Dec) at all of the
   trading (share 1) and with 30% added, as the weight study. Totals only. */
"use strict";
const R = require("./replay.js"), WS = require("./weight-study.js"), Core = require("../../core.js");
const dir = process.argv[2], gaps = process.argv.slice(3).map(Number).filter(Boolean);
const ctx = R.load(dir, "hc"), d = (s) => Date.parse(s) / 1000, end = ctx.own.ts[ctx.own.ts.length - 1] + 300;
const cuts = { "8-9 Dec": [0, d("2026-12-10T00:00Z")], "10 Dec": [d("2026-12-10T00:00Z"), d("2026-12-11T00:00Z")], "11 Dec": [d("2026-12-11T00:00Z"), end] };
const out = {};
for (const g of gaps.length ? gaps : [30, 60, 120, 240, 480]) {
  WS.setGaps([g]);
  const S0 = WS.setup(dir, "hc", end, { ctx }), live = Core.defaultWeights("hc", g / 60), sets = { live };
  for (const w of [10, 20, 30, 40]) sets["vol" + w] = Object.assign({}, live, { volLim: w });
  out[g] = {};
  for (const [n, W] of Object.entries(sets)) { out[g][n] = {};
    for (const [c, [lo, hi]] of Object.entries(cuts)) { const r = WS.evalW(S0, W, Math.max(lo, S0.from), hi, true);
      out[g][n][c] = { all: Math.round(r.parts.filter((p) => p.share === 1).reduce((s, p) => s + p.endWorst, 0)), both: Math.round(r.sum) }; } }
  console.log(g + "m " + Object.entries(out[g]).map(([n, v]) => n + ": " + Object.values(v).map((x) => (x.all / 1e6).toFixed(2)).join("/")).join(" | "));
}
require("fs").writeFileSync("/home/claude/vollim-test.json", JSON.stringify(out, null, 1));
