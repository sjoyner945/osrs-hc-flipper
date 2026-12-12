// Patient play for 10m+ items: bid d below the sellers' last-hour price, list at the screener's price, longer windows.
const O = require("./main-slot-outcomes.js");
const D = O.loadAll((process.env.DATA || "data"), (process.env.WORK || "/tmp") + "/main-rows.jsonl.gz");
const day = (t) => new Date(t * 1000).toISOString().slice(5, 10) <= "12-10" ? "A" : "B";
const cfgs = [];
for (const d of [0, 0.01, 0.02, 0.03]) for (const [WB, WS] of [[2, 4], [4, 12], [4, 20]]) cfgs.push({ d, WB, WS });
for (const c of cfgs) {
  const acc = { A: { n: 0, f: 0, sp: 0, p: 0, sh: 0, l: 0 }, B: { n: 0, f: 0, sp: 0, p: 0, sh: 0, l: 0 } };
  for (const run of D.runs) { const h = new Date(run.t * 1000).getUTCHours(); if (h < 8 || h >= 23 || run.t % 3600) continue;   // hourly, daytime
    for (const r of run.rows) { if (String(r.id) === "13190" || r.Q * r.buy < 10e6 || !r.curLo) continue;
      const bid = c.d ? Math.floor(r.curLo * (1 - c.d)) : r.buy, rr = Object.assign({}, r, { Q: r.Q });
      const res = O.play(D, run.t, rr, { bid, WB: c.WB, WS: c.WS }); if (!res) continue;
      const a = acc[day(run.t)]; a.n++; a.sh += res.slotH; if (res.got > 0) { a.f++; a.sp += res.spent; a.p += res.profit; if (res.profit < 0) a.l++; } } }
  const s = (x) => `${String(x.n).padStart(5)} fill ${(x.f / x.n * 100).toFixed(0).padStart(3)}% ret ${(x.p / x.sp * 100).toFixed(2).padStart(6)}% lose ${(x.l / Math.max(1, x.f) * 100).toFixed(0).padStart(3)}% per try ${Math.round(x.p / x.n / 1e3).toString().padStart(5)}k /slot-h ${Math.round(x.p / x.sh / 1e3).toString().padStart(4)}k`;
  console.log(`bid ${c.d ? "-" + c.d * 100 + "%" : "screener"} bidH ${c.WB} sellH ${String(c.WS).padStart(2)} | 8-10: ${s(acc.A)} | 11-12: ${s(acc.B)}`);
}
