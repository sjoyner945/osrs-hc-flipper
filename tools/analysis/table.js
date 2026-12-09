#!/usr/bin/env node
/* Training table (spec v2, test 0). Joins the backtest's records with their results into one row per logged item per
   run, so tests and model fits all read the same numbers.

   Usage: node tools/analysis/table.js <data-dir> [--mode hc|main] [--out file.jsonl.gz]
          (data-dir = a checkout of the backtest-data branch)
   As a module: load(dir, { mode, since, until, asof, samples }) -> rows

   A row: { id, ts, mode, sample, picked, kind, Q, buy, list, value (Q × buy), margin, p4h, fillTimeH, score,
            failed (check numbers), f: { factor: raw }, r: { factor: rank }, nf: extras,
            out: { 4: seq outcome, 8: ..., 12: ... }, alt: { 4: alternative-bid seq outcome, ... } }
   An outcome is the evaluator's seq result: bought, boughtFrac, sold, soldFrac, realised, salesPL, heldNow, cuts.
   Rows hold item ids, never names: names stay out of the public repo. */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const readLines = (f) => zlib.gunzipSync(fs.readFileSync(f)).toString().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const files = (dir, sub, mode) => {
  const d = path.join(dir, sub);
  return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith("-" + mode + ".jsonl.gz")).sort().map((f) => path.join(d, f)) : [];
};
// "<data-dir> --key value ..." -> { dir, opt }
function cli(args) {
  const opt = {}, pos = [];
  for (let i = 0; i < args.length; i++) { if (args[i].startsWith("--")) opt[args[i].slice(2)] = args[++i]; else pos.push(args[i]); }
  return { dir: pos[0] || "data", opt };
}
const toTs = (x) => x == null ? null : typeof x === "number" ? x : Math.floor(Date.parse(x) / 1000);

/* opts: mode ("hc" | "main"), since / until (record time, unix seconds or ISO), samples (e.g. ["pick", "top"]),
   asof: keep only outcomes that existed at this time (a result for horizon h exists once ts + h hours have passed),
   so a past report can be rebuilt from today's data. */
function load(dir, opts = {}) {
  const mode = opts.mode || "hc", since = toTs(opts.since), until = toTs(opts.until), asof = toTs(opts.asof);
  const samples = opts.samples ? new Set(opts.samples) : null;
  const rows = new Map();
  for (const f of files(dir, "records", mode)) for (const x of readLines(f)) {
    if (since != null && x.ts < since) continue;
    if (until != null && x.ts > until) continue;
    if (samples && !samples.has(x.sample)) continue;
    const f_ = {}, r_ = {};
    for (const k in x.factors || {}) { const [raw, rank] = x.factors[k]; f_[k] = raw; r_[k] = rank; }
    rows.set(x.id, { id: x.id, ts: x.ts, mode: x.mode, sample: x.sample, picked: !!x.picked, kind: x.kind, ids: x.ids,
      Q: x.Q, buy: x.buy, list: x.list, value: (x.Q || 0) * (x.buy || 0), margin: x.margin, p4h: x.p4h, fillTimeH: x.fillTimeH,
      score: x.score, failed: x.failedChecks || [], f: f_, r: r_, nf: x.nf || {}, out: {}, alt: {} });
  }
  for (const f of files(dir, "results", mode)) for (const y of readLines(f)) {
    const row = rows.get(y.id); if (!row || !y.seq) continue;
    if (asof != null && row.ts + y.h * 3600 > asof) continue;
    row.out[y.h] = y.seq;
    if (y.alt && y.alt.seq) row.alt[y.h] = Object.assign({ buy: y.alt.buy }, y.alt.seq);
  }
  return [...rows.values()].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
}

if (require.main === module) {
  const { dir, opt } = cli(process.argv.slice(2));
  const mode = opt.mode || "hc", out = opt.out;
  const rows = load(dir, { mode, since: opt.since });
  if (out) fs.writeFileSync(out, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
  const n = (h) => rows.filter((r) => r.out[h]).length;
  console.log(JSON.stringify({ mode, rows: rows.length, picks: rows.filter((r) => r.picked).length, scored4h: n(4), scored8h: n(8), out: out || null }));
}

module.exports = { load, toTs, cli };
