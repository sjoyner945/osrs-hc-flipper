#!/usr/bin/env node
/* Testing plan step 1 (Dec 13, Sam's "GE screener testing plan"): log the screener's view at every 30-minute mark for
   one "Next check in" interval, so the trade test (trade-test.js) and the filter near-miss test can replay any start
   time and any weights without re-running the screener.

   Each line of the output (gzipped JSON lines) is one screener run:
     { t, items: [[id, ok, buy, sell, Q, p4h, curLo, curHi, failed, near, f]] }
   ok 1 = passes every check; failed = the check numbers it fails; near = value ÷ line for each check (core.js
   settings.logNear), kept only for items failing at most one check; f = each factor's 0–1 rank, passing items only.
   History: the replay plus the backtest's 7-day hourly file for the hours before the archive (replay.js hist7Back).

   Usage: node tools/analysis/view-log.js <data dir> <gap minutes> <from ISO> <to ISO> <out.jsonl.gz> [step minutes, default 30]
   CASH=<gp> sets the account's cash (Dec 23, default 10m: quantities and the profit ranks depend on it) */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const R = require("./replay.js"), Core = require("../../core.js");
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "backtest-config.json"), "utf8"));

const [dir, gapS, fromS, toS, out, stepS] = process.argv.slice(2), STEP = (+stepS || 30) * 60;
const gap = +gapS, gapH = gap / 60, from = Date.parse(fromS) / 1000, to = Date.parse(toS) / 1000;
const ctx = R.load(dir, "hc", { hist7Back: true });
const keys = Core.FACTORS.map(([k]) => k);
const r3 = (x) => x == null || !isFinite(x) ? null : Math.round(x * 1000) / 1000;
// written as it goes (Dec 18: the slimmer checks pass about four times as many items)
// Dec 20: each run is its own gzip member, appended at once (the stream version only wrote once the loop had ended, so
// a 5-minute log of 12 days held everything in memory and was killed); readers decompress the members as one file
fs.writeFileSync(out, ""); let runs = 0;
for (let t = from; t <= to; t += STEP) {
  const snap = R.snapAt(ctx, t); if (!snap.five.size) continue;
  const settings = Object.assign({}, CONFIG.settings.hc, { cash: +(process.env.CASH || 10e6), slots: 8, checkH: gapH, maxFill: Math.max(4, gapH), logNear: true, now: snap.now });
  const E = Core.engine(snap, settings), rows = E.analyse();
  const pass = new Map(rows.map((r) => [String(r.id), r])), items = [];
  for (const id in E.all) {
    const r = E.all[id]; if (!r || !(r.buy > 0)) continue;
    const ok = pass.has(String(id)) ? 1 : 0, failed = r.failed || [];
    let near = null;
    if (r.near && failed.length <= 1) { near = {}; for (const k in r.near) near[k] = r3(r.near[k]); }
    let f = null;
    if (ok) { const x = pass.get(String(id)); f = keys.map((k) => r3(x["f_" + k])); }
    items.push([String(id), ok, r.buy, r.sell, r.Q, Math.round(r.p4h || 0), r.curLo, r.curHi, failed, near, f]);
  }
  fs.appendFileSync(out, zlib.gzipSync(JSON.stringify({ t, items }) + "\n")); runs++;
  if (runs % 48 === 0) process.stderr.write(gap + "m " + new Date(t * 1000).toISOString() + "\n");
}
console.log(JSON.stringify({ gap, runs, keys }));
