#!/usr/bin/env node
/* Dec 12 (Sam: "work out factors for making big items work", main game). Every 30 minutes from the data's second day,
   the screener is replayed (900m, 8 slots); "big" items are the passing ones whose planned buy is 20m+. Each is played
   on its own: bid for one hold window (sellers at or below our bid fill it, all of the trading), list at the next
   check's list price, sell to buyers at or above it for one more window, and whatever is still unsold is valued at what
   buyers pay at the end (after the 2% tax), so price falls count. Per hold (1h, 2h, 4h), for each factor ranked among
   the big items at that check: the better half against the worse half, by return on gp spent and by how often a
   filled trade lost money. Extra measures for big items: margin after tax, price level, 24h price swing, margin ÷
   swing, how often both sides trade, our stack ÷ the quieter side's 4h units, 6h and 24h price trend.
   Usage: node tools/analysis/main-big-factors.js <data-dir> [--json out] */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js");
const args = process.argv.slice(2), dir = args[0], ctx = R.load(dir, "main"), BIG = 20e6;
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] })), bAt = new Map(ctx.own.ts.map((t, i) => [t, i]));
const from = Math.ceil((blocks[0].t + 24 * 3600) / 1800) * 1800, to = blocks[blocks.length - 1].t + 300;
const runs = new Map();
for (let t = from; t < to; t += 1800) { const r = R.runAt(ctx, t, { cash: 900e6, slots: 8, checkH: 1, maxFill: 4 }, true); if (r) runs.set(t, r); }
console.error(runs.size + " runs");
const lastLow = (id, t) => { const i0 = bAt.get(t); for (let i = (i0 == null ? blocks.length : i0) - 1; i >= 0 && blocks[i].t >= t - 6 * 3600; i--) { const x = blocks[i].d[id]; if (x && x[0] != null && x[1]) return x[0]; } return null; };
function extras(id, t, r, run) {
  const i1 = bAt.get(t); let both = 0, n = 0, uL = 0, uH = 0; const hrs = new Map();
  for (let i = i1 - 1; i >= 0 && blocks[i].t >= t - 24 * 3600; i--) { const b = blocks[i], x = b.d[id]; const h = b.t - b.t % 3600;
    if (b.t >= t - 4 * 3600) { n++; if (x && x[1] && x[3]) both++; if (x) { uL += x[1] || 0; uH += x[3] || 0; } }
    if (x && x[0] && x[2]) { const m = (x[0] + x[2]) / 2, a = hrs.get(h) || []; a.push(m); hrs.set(h, a); } }
  const hm = [...hrs.entries()].sort((a, b) => a[0] - b[0]).map(([h, a]) => [h / 3600, a.reduce((s, v) => s + v, 0) / a.length]);
  const mean = hm.length ? hm.reduce((s, p) => s + p[1], 0) / hm.length : null, sd = hm.length > 3 ? Math.sqrt(hm.reduce((s, p) => s + (p[1] - mean) ** 2, 0) / (hm.length - 1)) : null;
  const slope = (P) => { if (P.length < 4) return null; const mx = P.reduce((s, p) => s + p[0], 0) / P.length, my = P.reduce((s, p) => s + p[1], 0) / P.length;
    let c = 0, v = 0; for (const p of P) { c += (p[0] - mx) * (p[1] - my); v += (p[0] - mx) ** 2; } return v ? c / v / my : null; };
  const netM = (run.net(r.sell, id) - r.buy) / r.buy, swing = sd && mean ? sd / mean : null;
  return { netMargin: netM, price: Math.log(r.buy), swing: swing == null ? null : -swing, marginVsSwing: swing ? netM / swing : null, bothSides: n ? both / 48 : null,
    stackShare: Math.min(uL, uH) > 0 ? -(r.Q / Math.min(uL, uH)) : null, trend24: slope(hm), trend6: slope(hm.slice(-6)) };
}
const EXTRA = [["netMargin", "Margin after tax"], ["price", "Price level (higher = dearer)"], ["swing", "Calm 24h price (low swing)"], ["marginVsSwing", "Margin after tax ÷ 24h swing"],
  ["bothSides", "Both sides trading (4h)"], ["stackShare", "Small stack vs 4h units"], ["trend24", "24h price trend"], ["trend6", "6h price trend"]];
const FACT = Core.FACTORS.map(([k, l]) => [k, l]).concat(EXTRA);
const out = { from, to, runs: runs.size, holds: {} };
for (const H of [3600, 7200, 14400]) {
  const obs = [];
  for (const [t, run] of runs) {
    if (t + 2 * H > to) continue;
    const later = runs.get(t + H), big = run.rows.filter((r) => r.Q * r.buy >= BIG && r.buy > 0 && r.sell > 0);
    if (big.length < 4) continue;
    const here = [];
    for (const r of big) {
      let got = 0, sold = 0, i = bAt.get(t); if (i == null) continue;
      for (; i < blocks.length && blocks[i].t < t + H && got < r.Q; i++) { const x = blocks[i].d[r.id]; if (x && x[0] != null && x[1] && x[0] <= r.buy) got = Math.min(r.Q, got + x[1]); }
      const lr = later && later.byId.get(r.id), list = lr ? lr.sell : r.sell;
      for (; i < blocks.length && blocks[i].t < t + 2 * H && sold < got; i++) { const x = blocks[i].d[r.id]; if (x && x[2] != null && x[3] && x[2] >= list) sold = Math.min(got, sold + x[3]); }
      const endBid = lastLow(r.id, Math.min(t + 2 * H, to - 300)) || r.buy;
      const profit = sold * (run.net(list, r.id) - r.buy) + (got - sold) * (run.net(endBid, r.id) - r.buy);
      // factor values sit under v_ (the "profit" factor would otherwise overwrite the outcome)
      const fv = Object.assign({}, r.f, extras(r.id, t, r, run)), o = { t, id: r.id, spent: got * r.buy, profit, filled: got > 0, gp: r.Q * r.buy };
      for (const k in fv) o["v_" + k] = fv[k];
      here.push(o);
    }
    for (const [k] of FACT) { const v = here.filter((x) => x["v_" + k] != null && isFinite(x["v_" + k])).sort((a, b) => a["v_" + k] - b["v_" + k]); v.forEach((x, j) => { x["R_" + k] = v.length > 1 ? j / (v.length - 1) : 0.5; }); }
    obs.push(...here);
  }
  if (args.includes("--obs")) require("fs").writeFileSync("/home/claude/big-obs-" + H / 3600 + "h.json", JSON.stringify(obs.map((x) => { const o = { t: x.t, id: x.id, spent: x.spent, profit: Math.round(x.profit), filled: x.filled };
    for (const [k] of FACT) o["r_" + k] = x["R_" + k] == null ? null : +x["R_" + k].toFixed(3); return o; })));
  const F = obs.filter((x) => x.filled), ret = (L) => { const s = L.reduce((a, x) => a + x.spent, 0); return s ? 100 * L.reduce((a, x) => a + x.profit, 0) / s : null; };
  const loss = (L) => L.length ? 100 * L.filter((x) => x.profit < 0).length / L.length : null;
  const res = { checks: new Set(obs.map((x) => x.t)).size, items: obs.length, filled: F.length, items_distinct: new Set(obs.map((x) => x.id)).size, all: { ret: ret(F), loss: loss(F), profit: F.reduce((a, x) => a + x.profit, 0) }, factors: [] };
  for (const [k, l] of FACT) {
    const G = F.filter((x) => x["R_" + k] != null), top = G.filter((x) => x["R_" + k] >= 0.5), bot = G.filter((x) => x["R_" + k] < 0.5);
    if (top.length < 30 || bot.length < 30) continue;
    const days = [...new Set(G.map((x) => new Date(x.t * 1000).toISOString().slice(0, 10)))].map((d) => { const D = G.filter((x) => new Date(x.t * 1000).toISOString().slice(0, 10) === d);
      return +((ret(D.filter((x) => x["R_" + k] >= 0.5)) || 0) - (ret(D.filter((x) => x["R_" + k] < 0.5)) || 0)).toFixed(2); });
    res.factors.push({ k, l, extra: EXTRA.some((e) => e[0] === k), topRet: +ret(top).toFixed(2), botRet: +ret(bot).toFixed(2), topLoss: +loss(top).toFixed(0), botLoss: +loss(bot).toFixed(0),
      topProfit: Math.round(top.reduce((a, x) => a + x.profit, 0)), botProfit: Math.round(bot.reduce((a, x) => a + x.profit, 0)), days, nTop: top.length, nBot: bot.length });
  }
  res.factors.sort((a, b) => (b.topRet - b.botRet) - (a.topRet - a.botRet));
  out.holds[H / 3600] = res;
  console.log("== hold " + H / 3600 + "h: checks " + res.checks + ", big item-checks " + res.items + " (" + res.items_distinct + " items), filled " + res.filled + ", return " + res.all.ret.toFixed(2) + "%, lost " + res.all.loss.toFixed(0) + "%");
  for (const f of res.factors) console.log("  " + f.l.padEnd(34) + " better half " + f.topRet.toFixed(2).padStart(6) + "% (lost " + String(f.topLoss).padStart(2) + "%)  worse half " + f.botRet.toFixed(2).padStart(6) + "% (lost " + String(f.botLoss).padStart(2) + "%)  by day " + f.days.join(" "));
}
const j = args.indexOf("--json"); if (j >= 0) require("fs").writeFileSync(args[j + 1], JSON.stringify(out, null, 1));
