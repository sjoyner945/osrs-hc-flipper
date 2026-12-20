#!/usr/bin/env node
/* Dec 16 (Sam: "every single 5 minutes, every item, on a then look forward basis"). One row per item per 5-minute
   moment (Hardcore): every factor's raw value (as core.js score() reads it, before ranking), whether the item passes
   the checks, the page's prices and quantity, and what happened next, from the data alone (as price-test.js): the bid
   buys every unit later sold at or under it for 4 hours, up to Q; it is listed at once and sells every unit later
   bought at or over the listing until 8 hours after the start; unsold stock is valued at the sellers' price at 8 hours.
   Done for today's prices and for "floor" prices (bid never under the sellers' level + 1, listing never over the
   buyers' level − 1; level = middle price of the last 6 windows with trades on that side, within 2h).
   Output: gzipped JSON lines, one per moment: { t, keys, rows: [[id, ok, Q, bid, list, ...values,
   todayBought, todaySold, todayProfit, floorBid, floorList, floorBought, floorSold, floorProfit]] }.
   WORLD=main (Dec 16): the main game, 900m cash, profits after the GE tax (exit stock valued after tax too).
   Usage: node tools/analysis/factor-table.js <data-dir> <out.jsonl.gz> [gap minutes=30] [step minutes=5] */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const R = require("./replay.js"), Core = require("../../core.js");
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "backtest-config.json"), "utf8"));
const [dir, outFile, gapArg, stepArg] = process.argv.slice(2), gap = +(gapArg || 30), step = +(stepArg || 5) * 60, STRICT = process.env.FILL === "strict", WORLD = process.env.WORLD || "hc", CASH = WORLD === "main" ? 900e6 : 10e6;
const ctx = R.load(dir, WORLD, { hist7Back: true }), ts = ctx.own.ts, N = ts.length, at = new Map(ts.map((t, i) => [t, i]));
// the raw factor values, exactly as core.js score() reads them
const VAL = { profit: (r) => r.p4h, roi: (r) => r.roi, nowroi: (r) => r.nowRoi, msig: (r) => r.msig, entry: (r) => r.entry, cons: (r) => r.cons, cheap: (r) => r.z == null ? null : -r.z,
  main: (r) => r.gap == null ? null : -r.gap, speed: (r) => -r.fillH, liq: (r) => r.liq, trend: (r) => r.trend, alch: (r) => r.alchFloor,
  steady: (r) => r.steady, persist: (r) => r.persist, flow: (r) => r.flow, crash: (r) => r.crash == null ? null : -r.crash,
  buyAct: (r) => r.buyAct, buyAct1: (r) => r.buyAct1, buyFresh: (r) => r.buyAge == null ? null : -r.buyAge,
  sellTight: (r) => r.sellSpread == null ? null : -r.sellSpread, buyDir: (r) => r.buyDir, gpMargin: (r) => r.margin,
  sizeFit: (r) => r.sizeH == null ? null : -r.sizeH, volLim: (r) => r.limit > 0 && r.VL != null && r.VH != null ? Math.min(r.VL, r.VH) / r.limit : null,
  jumpF: (r) => r.jumpSize == null ? null : -r.jumpSize, swingF: (r) => r.swingF == null ? null : -r.swingF, slideF: (r) => r.slideF == null ? null : -r.slideF, evF: (r) => r.evF,
  snapF: (r) => r.snapH == null ? null : -r.snapH, ewmaF: (r) => r.ewmaRisk == null ? null : -r.ewmaRisk, impactF: (r) => r.impact == null ? null : -r.impact };
// LEAN=1 (Dec 16, Sam): checks 9-14 and 16 left out, min 3 sold and bought, affordable up to the 25% cap
const LEAN = process.env.LEAN === "1" ? { skipChecks: [9, 10, 11, 12, 13, 14, 16], minVol: 3, afford: "cap" } : {};
const keys = Core.FACTORS.map(([k]) => k).filter((k) => VAL[k]);
const S = {};
for (let i = 0; i < N; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(N).fill(NaN), lv: new Float64Array(N), hi: new Float64Array(N).fill(NaN), hv: new Float64Array(N) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const med = (a) => { a = a.slice().sort((p, q) => p - q); return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
const level = (arr, vol, i) => { const p = []; for (let k = i; k > i - 24 && k >= 0 && p.length < 6; k--) if (vol[k]) p.push(arr[k]); return p.length >= 3 ? med(p) : null; };
function play(s, i0, Q, bid, list, tx) {   // tx: GE tax per unit sold at the listing (main game; 0 on Hardcore)
  let bought = 0, sold = 0; const iBuyEnd = Math.min(N, i0 + 48), iEnd = Math.min(N, i0 + 96);
  for (let i = i0; i < iEnd; i++) {
    const lt = (a, b) => STRICT ? a < b : a <= b;    // FILL=strict: trades at exactly our price went to offers ahead of us
    if (i < iBuyEnd && bought < Q) { let v = 0; if (s.lv[i] && lt(s.lo[i], bid)) v += s.lv[i]; if (s.hv[i] && lt(s.hi[i], bid)) v += s.hv[i]; bought = Math.min(Q, bought + v); }
    if (sold < bought) { let v = 0; if (s.hv[i] && lt(list, s.hi[i])) v += s.hv[i]; if (s.lv[i] && lt(list, s.lo[i])) v += s.lv[i]; sold = Math.min(bought, sold + v); }
  }
  let exit = null; for (let i = iEnd - 1; i >= i0 && exit == null; i--) if (s.lv[i]) exit = s.lo[i];
  if (exit == null) exit = bid;
  return [Math.round(bought), Math.round(sold), Math.round(sold * (list - (tx || 0) - bid) + (bought - sold) * (exit - (tx || 0) - bid))];
}
const r4 = (x) => x == null || !isFinite(x) ? null : Math.round(x * 1e4) / 1e4;
fs.writeFileSync(outFile, "");   // written as it goes: each moment is its own gzip member (valid .gz when joined)
const start = ts[0] + 24 * 3600, stop = ts[N - 1] - 8 * 3600; let n = 0;
for (let t = Math.ceil(start / step) * step; t <= stop; t += step) {
  if (!at.has(t)) continue;
  const i = at.get(t), snap = R.snapAt(ctx, t); if (!snap.five.size) continue;
  const settings = Object.assign({}, CONFIG.settings[WORLD], { cash: CASH, slots: 8, checkH: gap / 60, maxFill: Math.max(4, gap / 60), now: snap.now }, LEAN);
  const E = Core.engine(snap, settings), rows = E.analyse(), pass = new Set(rows.map((r) => String(r.id))), out_ = [];
  for (const id in E.all) {
    const r = E.all[id], s = S[id]; if (!r || !s || !(r.buy > 0) || !(r.Q > 0) || !(r.sell > r.buy)) continue;
    const vals = keys.map((k) => r4(VAL[k](r)));
    const td = play(s, i + 1, r.Q, r.buy, r.sell, E.tax(r.sell, id));
    const lb = level(s.lo, s.lv, i), ll = level(s.hi, s.hv, i);
    let fb = r.buy, fl = r.sell;
    if (lb != null) fb = Math.max(fb, Math.round(lb >= 100 ? lb + 1 : lb));
    if (ll != null) fl = Math.min(fl, Math.round(ll >= 100 ? ll - 1 : ll));
    const fd = fl > fb ? play(s, i + 1, r.Q, fb, fl, E.tax(fl, id)) : [0, 0, 0];
    out_.push([String(id), pass.has(String(id)) ? 1 : 0, r.Q, r.buy, r.sell, ...vals, ...td, fb, fl, ...fd]);
  }
  fs.appendFileSync(outFile, zlib.gzipSync(JSON.stringify({ t, keys, rows: out_ }) + "\n"));
  if (++n % 100 === 0) process.stderr.write(new Date(t * 1000).toISOString() + " " + n + "\n");
}
process.stderr.write("done " + n + "\n");
