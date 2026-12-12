// Every passing item at every check, played on its own: what each size of trade makes per slot-hour.
"use strict";
const O = require("./main-slot-outcomes.js");
const D = O.loadAll((process.env.DATA || "data"), process.argv[2] || (process.env.WORK || "/tmp") + "/main-rows.jsonl.gz");
const name = (id) => (D.ctx.meta.map[id] || {}).n || id;
const B = [[0, 0.3e6, "<300k"], [0.3e6, 1e6, "300k-1m"], [1e6, 5e6, "1-5m"], [5e6, 20e6, "5-20m"], [20e6, 1e12, "20m+"]];
const acc = B.map(() => ({ n: 0, fill: 0, spent: 0, profit: 0, best: 0, slotH: 0, lose: 0, pred: 0, predProfit: 0, top30: 0 }));
const rowsOut = [];
for (const run of D.runs) {
  const h = new Date(run.t * 1000).getUTCHours(); if (h < 8 || h >= 23) continue;   // Edd's day
  const byScore = run.rows.slice().sort((a, b) => b.score - a.score); const rank = new Map(byScore.map((r, i) => [r.id, i + 1]));
  for (const r of run.rows) {
    const res = O.play(D, run.t, r); if (!res) continue;
    const size = r.Q * r.buy, b = B.findIndex(([lo, hi]) => size >= lo && size < hi), a = acc[b];
    a.n++; a.slotH += res.slotH; if (res.got > 0) { a.fill++; a.spent += res.spent; a.profit += res.profit; a.best += res.best; if (res.profit < 0) a.lose++; a.pred += res.predUnit * res.got; }
    a.predProfit += r.p4h; if (rank.get(r.id) <= 30) a.top30++;
    rowsOut.push({ t: run.t, id: r.id, size, rank: rank.get(r.id), p4h: r.p4h, score: r.score, got: res.got, Q: r.Q, profit: res.profit, best: res.best, spent: res.spent, slotH: res.slotH, pred: res.predUnit * res.got, buy: r.buy, sell: r.sell, f: r.f, roi: r.roi, sigma: r.sigma, fillH: r.fillH, VL: r.VL, VH: r.VH, crash: r.crash, curHi: r.curHi, curLo: r.curLo, pSell: r.pSell, evMargin: r.evMargin, margin: r.margin });
  }
}
console.log("size     | offers | filled | in top30 | spent/offer | return on spent (pred) | losing | profit/offer | per slot-hour | best-case/offer");
B.forEach(([, , l], j) => { const a = acc[j]; if (!a.n) return;
  console.log(l.padEnd(8), "|", String(a.n).padStart(6), "|", (a.fill / a.n * 100).toFixed(0).padStart(4) + "%", "|", String(a.top30).padStart(6), "|", ((a.spent / a.n) / 1e6).toFixed(2).padStart(7) + "m", "|",
    (a.profit / a.spent * 100).toFixed(2).padStart(6) + "% (" + (a.pred / a.spent * 100).toFixed(2) + "%)", "|", (a.lose / a.fill * 100).toFixed(0).padStart(3) + "%", "|",
    Math.round(a.profit / a.n / 1e3).toString().padStart(6) + "k", "|", Math.round(a.profit / a.slotH / 1e3).toString().padStart(5) + "k", "|", Math.round(a.best / a.n / 1e3) + "k"); });
require("fs").writeFileSync((process.env.WORK || "/tmp") + "/obs.json", JSON.stringify(rowsOut));
console.log("obs", rowsOut.length);
