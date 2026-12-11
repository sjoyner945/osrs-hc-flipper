#!/usr/bin/env node
/* Main-game cash study (Dec 11, Sam: make the main game use more of its cash). The main game's picks are capped by the
   GE buy limit, so with 900m only a few million is ever in offers; the way to use more is dearer items, which a weight
   on gp profit brings into the shortlist. This scores, for one check gap, the table weights against the table with gp
   profit weighted 10, 20 and 40, a safer variant (profit 20 with crash risk and margin ÷ std dev at 30), and the gap's
   own searched set (weight-study.js --start both, /tmp/wm-<gap>.json if present), on the searched days (8 Dec 18:05 to
   10 Dec) and on 10 Dec, held back; incl. unsold, after GE tax, 30% and all of the trading. "In offers" is the average
   share of the 900m in buy offers or stock.
   Usage: node tools/analysis/main-cash-study.js <data-dir> --gap 60 [--json out.json] */
"use strict";
const fs = require("fs"), WS = require("./weight-study.js");
const args = process.argv.slice(2), dir = args[0], opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
const gap = +opt("gap"); WS.setGaps([gap]);
const split = Date.parse("2026-12-10T00:00Z") / 1000, S0 = WS.setup(dir, "main", split);
const T = WS.OLD_W, sets = { table: T, profit10: Object.assign({}, T, { profit: 10 }), profit20: Object.assign({}, T, { profit: 20 }),
  profit40: Object.assign({}, T, { profit: 40 }), safer20: Object.assign({}, T, { profit: 20, crash: 30, msig: 30 }) };
const f = "/tmp/wm-" + gap + ".json"; if (fs.existsSync(f)) sets.search = JSON.parse(fs.readFileSync(f, "utf8")).best;
const out = { gap, results: {} };
for (const [name, W] of Object.entries(sets)) {
  const tr = WS.evalW(S0, W, S0.from, split, true), te = WS.evalW(S0, W, split, S0.to + 1, true);
  const im = (e) => e.parts.reduce((a, p) => a + p.inMarket, 0) / e.parts.length;
  out.results[name] = { train: tr.sum, test: te.sum, inMarketTrain: im(tr), inMarketTest: im(te) };
  console.log(`${gap}m ${name.padEnd(9)} searched ${(tr.sum / 1e6).toFixed(2)}m · 10 Dec ${(te.sum / 1e6).toFixed(2)}m · in offers ${(im(tr) * 100).toFixed(1)}% / ${(im(te) * 100).toFixed(1)}%`);
}
if (opt("json")) fs.writeFileSync(opt("json"), JSON.stringify(out));
