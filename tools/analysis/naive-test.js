#!/usr/bin/env node
/* Dec 16 (Sam: "How does this version compare with just buying the items that have the highest ROI (adjusted for volume
   to get to highest cash) at the times of check in ... just basing it on latest prices"). A plain baseline, no checks
   and no factors: at each check, for every item whose latest instant-buy and instant-sell both happened in the past 4h,
   bid 1 gp above the latest instant-sell, list 1 gp below the latest instant-buy (no step under 100 gp), quantity = the
   smallest of the buy limit, 25% of cash at the bid, and the quieter side's units over the past 4h; rank by margin ×
   quantity (the most gp). Played with Edd's game exactly as fix-test.js plays the screener (tools/sim.js, 10m, 8 slots,
   the same stuck-bid and listing advice), per day, all trading / 30%.
   Usage: node tools/analysis/naive-test.js <data-dir> <out.json> */
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js");
const [dir, outFile] = process.argv.slice(2);
const ctx = R.load(dir, "hc"), cash = 10e6, meta = ctx.meta, d = (s) => Date.parse(s) / 1000;
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
const days = []; for (let a = from; a < to;) { const b = Math.min(to, (Math.floor(a / 86400) + 1) * 86400); days.push([new Date(a * 1000).toISOString().slice(5, 10), a, b]); a = b; }
function naiveRun(t) {
  const snap = R.snapAt(ctx, t), recs = new Map();
  const vol = {}; for (const [bt, b] of snap.five) { if (bt < t - 4 * 3600) continue; for (const id in b) { const x = b[id]; const v = vol[id] || (vol[id] = [0, 0]); v[0] += x.lowPriceVolume || 0; v[1] += x.highPriceVolume || 0; } }
  for (const id in snap.latest) {
    const L = snap.latest[id]; if (!L || !L.high || !L.low || t - (L.highTime || 0) > 4 * 3600 || t - (L.lowTime || 0) > 4 * 3600) continue;
    const bid = L.low >= 100 ? L.low + 1 : L.low, list = L.high >= 100 ? L.high - 1 : L.high; if (list <= bid) continue;
    const lim = (meta.map[id] && meta.map[id].l) || 1e9, v = vol[id] || [0, 0];
    const Q = Math.floor(Math.min(lim, (cash * 0.25) / bid, Math.min(v[0], v[1]))); if (Q < 1) continue;
    const p = (list - bid) * Q;
    recs.set(String(id), { ts: t, kind: "item", sample: "top", picked: false, ids: [String(id)], Q, buy: bid, list, mkt: L.low, mktHi: L.high, p4h: p, score: p, failedChecks: [] });
  }
  return { ts: t, recs };
}
const out = {};
for (const checkMin of [30, 60]) {
  const o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24, raiseRule: T.RAISE_RULE });
  const runs = S.checkTimes(from, to, o0).map(naiveRun);
  const res = {};
  for (const [day, lo, hi] of days) {
    const rs = runs.filter((r) => r.ts >= lo && r.ts < hi), bl = blocks.filter((b) => b.t >= lo && b.t < hi);
    res[day] = [1, 0.3].map((share) => Math.round(S.simulate(rs, bl, Object.assign({}, o0, { share })).endWorst));
  }
  out[checkMin] = res;
  console.log("naive", (checkMin + "m").padEnd(5), Object.entries(res).map(([k, v]) => k + " " + (v[0] / 1e6).toFixed(2) + "/" + (v[1] / 1e6).toFixed(2)).join("  "));
}
require("fs").writeFileSync(outFile, JSON.stringify({ naive: out }, null, 1));
