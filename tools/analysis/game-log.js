#!/usr/bin/env node
/* Testing plan step 5 (Dec 13): whole mixes replayed in Edd's full game (sim.js: 8 slots, 10m cash, the top 30 by score,
   each free slot taking the pool item with the most profit per 4h, the page's advice at every check), from shifted start
   times, using the screener's logged view (view-log.js) instead of re-running it, so every offset is cheap.

   A run = one build day (London midnight to midnight) and one start offset. Checks every gap minutes from midnight plus
   the offset; at midnight buying stops (open bids cancelled) and listings carry on for up to 24 hours more; what is still
   unsold then is valued at the sellers' price (sim.js endWorst). Offsets: every step of the log within the gap, at most
   the plan's counts (6 for 30 min, 12 for 1 h, 24 for 2 h, 48 for 4 h, 96 for 8 h, 120 for 10 h).

   Usage: node tools/analysis/game-log.js <data dir> <view log> <gap minutes> <log step minutes> <days a,b,...> <out.json> */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const S = require("../sim.js"), T = require("../trades.js"), Core = require("../../core.js"), WS = require("./weight-study.js");

const [dir, viewF, gapS, stepS, daysS, out] = process.argv.slice(2);
const gap = +gapS, step = +stepS, days = daysS.split(",");
const KEYS = Core.FACTORS.map(([k]) => k);
const MAXOFF = { 30: 6, 60: 12, 120: 24, 240: 48, 480: 96, 600: 120 };

// the logged view as sim.js runs
const runAt = new Map();
{ // read line by line from the unzipped bytes (Dec 18: with the slimmer checks the log can pass V8's longest string);
  // factor ranks kept as arrays in KEYS order
  const buf = zlib.gunzipSync(fs.readFileSync(viewF));
  for (let a = 0; a < buf.length;) { let b = buf.indexOf(10, a); if (b < 0) b = buf.length; if (b > a) { const o = JSON.parse(buf.toString("utf8", a, b)), recs = new Map();
    for (const x of o.items) recs.set(x[0], { ts: o.t, kind: "item", sample: x[1] ? "top" : "excluded", ids: [x[0]], Q: x[4], buy: x[2], list: x[3], mkt: x[6], mktHi: x[7], p4h: x[5], failedChecks: x[8] || [], f: x[10] || null });
    runAt.set(o.t, { ts: o.t, recs }); } a = b + 1; } }
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const five = {}; for (const f of fs.readdirSync(path.join(dir, "archive")).sort()) if (f.startsWith("five-hc-")) Object.assign(five, gz(path.join(dir, "archive", f)));
const allBlocks = Object.keys(five).map(Number).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
const dataEnd = allBlocks[allBlocks.length - 1].t + 300;

// the mixes: full weight sets (factors not named are 0)
const only = (w) => Object.fromEntries(KEYS.map((k) => [k, w[k] || 0]));
const today = Core.defaultWeights("hc", gap / 60), OLD = WS.OLD_W;
const fit = (() => { try { return JSON.parse(fs.readFileSync(path.join(path.dirname(out), "fit.json"), "utf8"))[gap].weights; } catch (e) { return null; } })();
const MIXES = { today, "today, no profit": Object.assign({}, today, { profit: 0 }), old_table: only(OLD) };
if (Core.HC_PREV && Core.HC_PREV[gap]) MIXES["before 16 Dec"] = only(Object.assign({}, OLD, Core.HC_PREV[gap]));
const P = {
  30: { A: { roi: 20, nowroi: 15, msig: 20, cheap: 5, speed: 5, alch: 20, steady: 5, crash: 15 }, B: { roi: 20, nowroi: 15, msig: 30, crash: 10, steady: 10, sizeFit: 10, alch: 20 },
    C: { roi: 20, nowroi: 15, msig: 30, crash: 10, steady: 10, sizeFit: 10, gpMargin: 20 } },
  60: { A: Object.assign({}, today, { profit: 0, sizeFit: 20 }), B: { roi: 20, nowroi: 15, msig: 20, cons: 10, cheap: 10, speed: 10, alch: 20, steady: 10, sellTight: 10, sizeFit: 20 } },
  120: { A: { roi: 30, nowroi: 15, msig: 30, cheap: 5, speed: 5, steady: 10, crash: 15 }, B: { roi: 30, nowroi: 15, msig: 30, cheap: 5, speed: 5, steady: 10, crash: 15, sizeFit: 10 },
    C: { roi: 30, nowroi: 15, msig: 30, cheap: 5, speed: 5, steady: 10, crash: 15, alch: 20 } },
  240: { A: { roi: 20, nowroi: 15, msig: 20, cons: 20, cheap: 5, speed: 5, steady: 5, persist: 5, crash: 30 }, B: { roi: 20, nowroi: 15, msig: 20, cons: 20, cheap: 5, speed: 5, steady: 5, crash: 30 } },
  480: { B: Object.assign({}, OLD, { msig: 30, crash: 20 }) }, 600: { B: Object.assign({}, OLD, { msig: 30, crash: 20 }) } };
for (const [n, w] of Object.entries(P[gap] || {})) MIXES["plan " + n] = only(w);
if (fit) MIXES["step 4 fit"] = only(fit);

const nOff = Math.min(MAXOFF[gap], gap / step), offStep = Math.round(gap / nOff / step) * step;
const res = { gap, step, offsets: [...Array(nOff).keys()].map((i) => i * offStep), mixes: Object.fromEntries(Object.entries(MIXES).map(([n, w]) => [n, Object.fromEntries(KEYS.filter((k) => w[k]).map((k) => [k, w[k]]))])), runs: [] };
for (const day of days) {
  const d0 = Date.parse(day + "T00:00:00Z") / 1000, d1 = d0 + 86400, d2 = Math.min(d0 + 2 * 86400, dataEnd);
  const blocks = allBlocks.filter((b) => b.t >= d0 && b.t < d2);
  for (const off of res.offsets) {
    const runs = []; for (let t = d0 + off * 60; t < d2; t += gap * 60) { const r = runAt.get(t); if (r) runs.push(r); }
    const row = { day, off, n: runs.length, gp: {} };
    for (const [name, W] of Object.entries(MIXES)) {
      const wv = KEYS.map((k) => W[k] || 0), tot = wv.reduce((a, b) => a + b, 0);
      const score = (rec) => { if (!rec.f) return -1; let s = 0; for (let i = 0; i < wv.length; i++) if (wv[i]) s += wv[i] * (rec.f[i] == null ? 0.5 : rec.f[i]); return s / tot; };
      const r = S.simulate(runs, blocks, { cash: 10e6, checkMin: gap, dayStart: 0, dayEnd: 24, share: 1, raiseRule: T.ruleFor("hc"), score, buyUntil: d1 });
      row.gp[name] = Math.round(r.endWorst);
    }
    res.runs.push(row);
  }
}
// the summary: average gp per day, and runs won against today's mix and old_table
const names = Object.keys(MIXES), avg = (n) => res.runs.reduce((s, r) => s + r.gp[n], 0) / res.runs.length;
res.summary = Object.fromEntries(names.map((n) => [n, { perDay: Math.round(avg(n)), beatToday: res.runs.filter((r) => r.gp[n] > r.gp.today).length,
  beatOld: res.runs.filter((r) => r.gp[n] > r.gp.old_table).length, byDay: Object.fromEntries(days.map((d) => { const rs = res.runs.filter((r) => r.day === d); return [d, Math.round(rs.reduce((s, r) => s + r.gp[n], 0) / rs.length)]; })) }]));
fs.writeFileSync(out, JSON.stringify(res, null, 1));
console.log(gap + "m, " + res.runs.length + " runs (" + nOff + " start times × " + days.length + " days)");
for (const n of names) { const s = res.summary[n]; console.log("  " + n.padEnd(18) + (Math.round(s.perDay / 1e3) + "k/day").padStart(10) + "  beat today " + s.beatToday + "/" + res.runs.length + ", old_table " + s.beatOld + "/" + res.runs.length + "   " + Object.values(s.byDay).map((v) => Math.round(v / 1e3) + "k").join(" ")); }
