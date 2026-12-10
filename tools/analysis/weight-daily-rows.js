#!/usr/bin/env node
/* Turns results/weights-daily-hc.json (weight-nightly.js) into rows for the "Hardcore factors by check gap" page:
   one row per day, check gap and weight set. Writes {rows, meta} with this script's and weight-nightly.js's code.
   Usage: node tools/analysis/weight-daily-rows.js <data-dir> <out.json> */
"use strict";
const fs = require("fs"), path = require("path");
const [dir, out] = process.argv.slice(2);
const file = path.join(dir || "data", "results", "weights-daily-hc.json");
const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { days: {} };
const rows = [];
for (const day of Object.keys(store.days).sort()) { const d = store.days[day];
  for (const g of Object.keys(d.gaps)) for (const [set, gp] of Object.entries(d.gaps[g]))
    rows.push({ day, gap_min: +g, set, made_gp: gp, fresh: !d.chosen }); }
const code = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
fs.writeFileSync(out || "weight_daily.json", JSON.stringify({ rows, meta: [
  { label: "weight-daily-rows.js", value: code("weight-daily-rows.js"), type: "code", lang: "javascript" },
  { label: "weight-nightly.js", value: code("weight-nightly.js"), type: "code", lang: "javascript" },
  { label: "Input", value: "results/weights-daily-hc.json on the backtest-data branch, updated " + (store.updated || "never") }] }));
console.log(rows.length + " rows");
