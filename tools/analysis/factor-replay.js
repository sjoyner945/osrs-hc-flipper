#!/usr/bin/env node
/* Dec 20 (Sam: "this is how all factor analysis should work now ... looking at all results, not just top vs bottom").
   The standard factor test. Each factor in turn, in Edd's whole game as the screener sets it out (tools/sim.js as in
   game-log.js: 8 slots, 10m, the top 30 by score, each free slot taking the pool item with the most profit per 4h, the
   page's advice at every check: stuck bids raised, unsold listings cut), checks every "Next check in" interval, from
   every start time the view log allows within the interval (5-minute log: 6 runs a day at 30 min, 12 at 1h, 24 at 2h,
   48 at 4h, 96 at 8h, 120 at 10h). A run = one day (London midnight to midnight) and one start time; at midnight buying
   stops and listings carry on up to 24 hours; unsold stock is valued at the sellers' price (sim.js endWorst). All of
   the trading at our price (Edd's fills confirmed it).
   The base is today's weights for the interval. A factor with weight is switched off ("off"); one at 0 is switched on
   at ON (default 20, "at 20"). Every run is kept, and the summary gives the whole spread of the change against today
   (average, median, 10th and 90th percentile, worst, best, share of runs ahead / behind / level) and each day's average.
   The view log comes from view-log.js at the same step (5 minutes). A log made at 30 minutes serves 1h, 2h and 4h too
   (only the 8h and 10h settings change quantities; "Expected margin kept" ranks use the log's interval).
   Usage: node tools/analysis/factor-replay.js <data dir> <view log> <gap minutes> <log step minutes> <days a,b,...>
          <out.json> [factors k1,k2,... (default: all)] [on weight, default 20]
   CASH=<gp> plays with that much cash (Dec 23, default 10m; use a view log made with the same CASH) */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const S = require("../sim.js"), T = require("../trades.js"), Core = require("../../core.js");

// Dec 21: memory builds up across days in one process (a 32-mix, 11-day run was killed), so run one day at a time and
// merge: node tools/analysis/factor-replay.js merge <out.json> <day1.json> <day2.json> ...
if (process.argv[2] === "merge") {
  const [, , , outM, ...ins] = process.argv, parts = ins.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const res = Object.assign({}, parts[0], { runs: parts.flatMap((p) => p.runs) });
  summarize(res, Object.keys(parts[0].summary), [...new Set(res.runs.map((r) => r.day))].sort());
  fs.writeFileSync(outM, JSON.stringify(res, null, 1)); print(res); process.exit(0);
}
const [dir, viewF, gapS, stepS, daysS, out, facS, onS] = process.argv.slice(2);
const gap = +gapS, step = +stepS, days = daysS.split(","), ON = +(onS || 20);
const KEYS = Core.FACTORS.map(([k]) => k), LABEL = Object.fromEntries(Core.FACTORS.map(([k, l]) => [k, l]));
const MAXOFF = { 30: 6, 60: 12, 120: 24, 240: 48, 480: 96, 600: 120 };

// the logged view (factor ranks as arrays in the log's key order, which is KEYS when the log is current)
const runAt = new Map();
{ const buf = zlib.gunzipSync(fs.readFileSync(viewF));
  for (let a = 0; a < buf.length;) { let b = buf.indexOf(10, a); if (b < 0) b = buf.length; if (b > a) { const o = JSON.parse(buf.toString("utf8", a, b)), recs = new Map();
    for (const x of o.items) recs.set(x[0], { ts: o.t, kind: "item", sample: x[1] ? "top" : "excluded", ids: [x[0]], Q: x[4], buy: x[2], list: x[3], mkt: x[6], mktHi: x[7], p4h: x[5], failedChecks: x[8] || [], f: x[10] || null });
    runAt.set(o.t, { ts: o.t, recs }); } a = b + 1; } }
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const five = {}; for (const f of fs.readdirSync(path.join(dir, "archive")).sort()) if (f.startsWith("five-hc-")) Object.assign(five, gz(path.join(dir, "archive", f)));
const cf = path.join(dir, "cache", "blocks-hc.json.gz"); if (fs.existsSync(cf)) Object.assign(five, gz(cf).five);
const allBlocks = Object.keys(five).map(Number).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
const dataEnd = allBlocks[allBlocks.length - 1].t + 300;

// the mixes: today's weights, and each factor switched
const today = Core.defaultWeights("hc", gap / 60), facs = facS ? facS.split(",") : KEYS;
const MIXES = { today };
for (const k of facs) { if (!KEYS.includes(k)) throw new Error("no factor " + k);
  if (today[k] > 0) MIXES[k + " off"] = Object.assign({}, today, { [k]: 0 }); else MIXES[k + " at " + ON] = Object.assign({}, today, { [k]: ON }); }

// Dec 23: MIX='{"name":{"profit":0,"persist":20}}' adds mixes that change several weights at once
for (const [n, ch] of Object.entries(JSON.parse(process.env.MIX || "{}"))) MIXES[n] = Object.assign({}, today, ch);

const nOff = Math.min(MAXOFF[gap], gap / step), offStep = Math.round(gap / nOff / step) * step;
const res = { gap, step, on: ON, offsets: [...Array(nOff).keys()].map((i) => i * offStep), today: Object.fromEntries(KEYS.filter((k) => today[k]).map((k) => [k, today[k]])), runs: [] };
for (const day of days) {
  const d0 = Date.parse(day + "T00:00:00Z") / 1000, d1 = d0 + 86400, d2 = Math.min(d0 + 2 * 86400, dataEnd);
  const blocks = allBlocks.filter((b) => b.t >= d0 && b.t < d2);
  for (const off of res.offsets) {
    const runs = []; for (let t = d0 + off * 60; t < d2; t += gap * 60) { const r = runAt.get(t); if (r) runs.push(r); }
    if (!runs.length) continue;
    const row = { day, off, n: runs.length, gp: {} };
    for (const [name, W] of Object.entries(MIXES)) {
      const wv = KEYS.map((k) => W[k] || 0), tot = wv.reduce((a, b) => a + b, 0);
      const score = (rec) => { if (!rec.f) return -1; let s = 0; for (let i = 0; i < wv.length; i++) if (wv[i]) s += wv[i] * (rec.f[i] == null ? 0.5 : rec.f[i]); return s / tot; };
      const r = S.simulate(runs, blocks, { cash: +(process.env.CASH || 10e6), checkMin: gap, dayStart: 0, dayEnd: 24, share: 1, raiseRule: T.ruleFor("hc"), score, buyUntil: d1 });
      row.gp[name] = Math.round(r.endWorst);
    }
    res.runs.push(row);
    process.stderr.write(".");
  }
}
process.stderr.write("\n");

summarize(res, Object.keys(MIXES), days);
fs.writeFileSync(out, JSON.stringify(res, null, 1));
print(res);

// the whole spread of each mix's change against today, run by run, and each day's average
function summarize(res, names, days) {
  const pctl = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  res.summary = {};
  for (const name of names) {
    const d = res.runs.map((r) => r.gp[name] - r.gp.today), byDay = {};
    for (const day of days) { const rs = res.runs.filter((r) => r.day === day); if (rs.length) byDay[day] = { gp: Math.round(rs.reduce((s, r) => s + r.gp[name], 0) / rs.length), change: Math.round(rs.reduce((s, r) => s + r.gp[name] - r.gp.today, 0) / rs.length), ahead: rs.filter((r) => r.gp[name] > r.gp.today).length, runs: rs.length }; }
    const ch = Object.values(byDay).map((x) => x.change), m = ch.reduce((a, b) => a + b, 0) / ch.length, sd = Math.sqrt(ch.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, ch.length - 1));
    res.summary[name] = { perDay: Math.round(res.runs.reduce((s, r) => s + r.gp[name], 0) / res.runs.length), change: { mean: Math.round(d.reduce((a, b) => a + b, 0) / d.length),
      median: Math.round(pctl(d, 0.5)), p10: Math.round(pctl(d, 0.1)), p90: Math.round(pctl(d, 0.9)), worst: Math.min(...d), best: Math.max(...d) },
      ahead: d.filter((x) => x > 0).length, behind: d.filter((x) => x < 0).length, level: d.filter((x) => x === 0).length, runs: d.length,
      daysAhead: ch.filter((x) => x > 0).length, days: ch.length, dayT: sd ? +(m / (sd / Math.sqrt(ch.length))).toFixed(1) : 0, byDay };
  }
}
function print(res) {
  const k_ = (x) => (x >= 0 ? "+" : "") + Math.round(x / 1e3) + "k", s0 = res.summary.today;
  console.log(res.gap + "m: " + res.runs.length + " runs (" + res.offsets.length + " start times × " + s0.days + " days); today " + Math.round(s0.perDay / 1e3) + "k/day");
  for (const [n, s] of Object.entries(res.summary)) { if (n === "today") continue; const c = s.change;
    console.log("  " + n.padEnd(16) + " change/run avg " + k_(c.mean).padStart(6) + " median " + k_(c.median).padStart(6) + " 10–90% " + k_(c.p10) + " to " + k_(c.p90) + "  worst " + k_(c.worst) + " best " + k_(c.best)
      + " | ahead " + s.ahead + " behind " + s.behind + " level " + s.level + " of " + s.runs + " | days ahead " + s.daysAhead + "/" + s.days + " t " + s.dayT); }
}
