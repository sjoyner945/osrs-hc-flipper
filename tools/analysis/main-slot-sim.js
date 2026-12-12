// Play-like-Edd main-game sim (900m, 8 slots, 30-min checks 08-23, GE tax) with different shortlists.
"use strict";
const R = require("./replay.js"), S = require("../sim.js"), T = require("../trades.js");
const obs = require((process.env.WORK || "/tmp") + "/obs.json");
const ctx = R.load((process.env.DATA || "data"), "main");
const SB = [0, 0.3e6, 1e6, 5e6, 20e6, Infinity], MB = [-1, 0.005, 0.01, 0.02, 0.03, 0.05, 0.1, Infinity];
const cell = (size, m) => SB.findIndex((x, i) => size >= x && size < SB[i + 1]) + ":" + MB.findIndex((x, i) => m >= x && m < MB[i + 1]);
function train(lastDay) {
  const t = {};
  for (const o of obs) { if (new Date(o.t * 1000).toISOString().slice(0, 10) > lastDay) continue;
    const k = cell(o.size, (o.sell * 0.98 - o.buy) / o.buy), a = t[k] = t[k] || { n: 0, p: 0, sh: 0, sp: 0 }; a.n++; a.p += o.profit; a.sh += o.slotH; a.sp += o.size; }
  for (const k in t) { const a = t[k]; a.ret = a.p / a.sp; a.slotH = a.sh / a.n; }   // return on planned gp, average slot time
  return t;
}
const TAB = train(process.env.TRAIN || "2026-12-10");
const est = (r) => { const size = r.Q * r.buy, m = (r.list * 0.98 - r.buy) / r.buy, a = TAB[cell(size, m)]; if (!a || a.n < 30) return -Infinity; return size * a.ret / a.slotH; };
const live = (L) => L.sort((a, b) => b.score - a.score).slice(0, 30).sort((a, b) => (b.p4h || 0) - (a.p4h || 0));
const V = {
  live: null,
  slotHour: (L) => L.filter((r) => String(r.ids[0]) !== "13190").map((r) => [r, est(r)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 30).map((x) => x[0]),
  slotHour60: (L) => L.filter((r) => String(r.ids[0]) !== "13190").map((r) => [r, est(r)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 60).map((x) => x[0]),
  blend: (L) => { const top = live(L.slice()), have = new Set(top.map((r) => r.ids[0]));
    const extra = L.filter((r) => !have.has(r.ids[0]) && String(r.ids[0]) !== "13190").map((r) => [r, est(r)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 15).map((x) => x[0]);
    return top.concat(extra).map((r) => [r, est(r)]).sort((a, b) => b[1] - a[1]).map((x) => x[0]); },
  mid: (L) => { const ok = L.filter((r) => r.Q * r.buy >= 1e6 && r.Q * r.buy < 20e6 && (r.list * 0.98 - r.buy) / r.buy >= 0.03 && String(r.ids[0]) !== "13190");
    return ok.sort((a, b) => b.score - a.score).slice(0, 30).sort((a, b) => (b.p4h || 0) - (a.p4h || 0)); },
};
const t0 = Date.parse((process.env.FROM || "2026-12-08") + "T08:00:00Z") / 1000, tEnd = ctx.own.ts[ctx.own.ts.length - 1] + 300;
const times = S.checkTimes(t0, tEnd, Object.assign({}, S.DEFAULTS, { checkMin: 30, dayStart: 8, dayEnd: 23 }));
const runs = []; for (const t of times) { const r = R.runAt(ctx, t, { cash: 900e6, slots: 8, checkH: 0.5, maxFill: 4 }, true); if (r) runs.push(r); }
console.error(runs.length + " runs");
const blocks = ctx.own.ts.filter((t) => t >= t0 - 300).map((t) => ({ t, d: ctx.own.five[t] }));
const name = (id) => (ctx.meta.map[id] && ctx.meta.map[id].n) || id;
const out = {};
for (const n of (process.env.VARS || "live,slotHour,slotHour60,mid,live+floor,slotHour+floor").split(",")) {
  const k = n.split("+")[0], rule = n.endsWith("+floor") ? Object.assign({}, T.RAISE_RULE, { sellFloor: 0.0001 }) : T.RAISE_RULE, fillLog = [];
  const r = S.simulate(runs, blocks, { cash: 900e6, geSlots: 8, share: 1, grid: true, checkMin: 30, dayStart: 8, dayEnd: 23, staleMin: 5, raiseRule: rule, net: runs[0].net, fillLog, pickPool: V[k] || undefined });
  const sz = {}; for (const f of r.flipList) { const c = f.qty * f.buy, b = c < 1e6 ? "<1m" : c < 5e6 ? "1-5m" : c < 20e6 ? "5-20m" : "20m+"; const a = sz[b] = sz[b] || [0, 0]; a[0]++; a[1] += f.profit; }
  out[n] = { sales: r.realised, withUnsold: r.endWorst, best: r.endBest, byDay: r.byDay, flips: r.flips, win: r.winRate, inMarket: r.inMarket, sz };
  console.log(n.padEnd(15), "sales", (r.realised / 1e6).toFixed(2) + "m", "| with unsold", (r.endWorst / 1e6).toFixed(2) + "m", "| best", (r.endBest / 1e6).toFixed(2) + "m",
    "| by day", JSON.stringify(Object.fromEntries(Object.entries(r.byDay).map(([d, v]) => [d.slice(5), +(v / 1e6).toFixed(2)]))), "| flips", r.flips, "won", Math.round(r.winRate * 100) + "%",
    "| cash in market", (r.inMarket * 100).toFixed(1) + "%", "| by size", JSON.stringify(Object.fromEntries(Object.entries(sz).map(([b, a]) => [b, a[0] + " " + (a[1] / 1e6).toFixed(2) + "m"]))));
}
require("fs").writeFileSync((process.env.WORK || "/tmp") + "/slotsim-" + (process.env.TAG || "x") + ".json", JSON.stringify(out));
