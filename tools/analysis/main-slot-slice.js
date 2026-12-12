const obs = require((process.env.WORK || "/tmp") + "/obs.json");
const day = (t) => new Date(t * 1000).toISOString().slice(5, 10);
function table(title, filt, keyf, buckets) {
  console.log("\n" + title);
  const acc = {};
  for (const o of obs) { if (!filt(o)) continue; const v = keyf(o); if (v == null || !isFinite(v)) continue; const b = buckets.find((x) => v >= x[0] && v < x[1]); if (!b) continue;
    const k = b[2], d = day(o.t) <= "12-10" ? "A" : "B"; const a = acc[k] = acc[k] || { A: { n: 0, sp: 0, p: 0, sh: 0, l: 0, f: 0 }, B: { n: 0, sp: 0, p: 0, sh: 0, l: 0, f: 0 } };
    const x = a[d]; x.n++; x.sp += o.spent; x.p += o.profit; x.sh += o.slotH; if (o.got > 0) { x.f++; if (o.profit < 0) x.l++; } }
  for (const b of buckets) { const a = acc[b[2]]; if (!a) continue; const s = (x) => x.n ? `${String(x.n).padStart(5)} ret ${(x.p / x.sp * 100).toFixed(2).padStart(6)}% lose ${(x.l / Math.max(1, x.f) * 100).toFixed(0).padStart(3)}% /slot-h ${Math.round(x.p / x.sh / 1e3).toString().padStart(4)}k` : "";
    console.log(b[2].padEnd(12), "8-10 Dec:", s(a.A), " | 11-12 Dec:", s(a.B)); }
}
const pm = (o) => (o.sell * 0.98 - o.buy) / o.buy;
const mb = [[-1, 0.005, "<0.5%"], [0.005, 0.01, "0.5-1%"], [0.01, 0.02, "1-2%"], [0.02, 0.03, "2-3%"], [0.03, 0.05, "3-5%"], [0.05, 0.1, "5-10%"], [0.1, 9, "10%+"]];
table("1m+ trades by predicted margin after tax", (o) => o.size >= 1e6, pm, mb);
table("5m+ trades by predicted margin after tax", (o) => o.size >= 5e6, pm, mb);
const spr = (o) => o.curHi && o.curLo ? (o.curHi * 0.98 - o.curLo) / o.curLo : null;
table("5m+ by last-hour spread after tax (buyers vs sellers)", (o) => o.size >= 5e6, spr, mb);
const fillx = (o) => o.fillH;
table("5m+ by predicted fill hours", (o) => o.size >= 5e6, fillx, [[0, 0.25, "<15m"], [0.25, 0.5, "15-30m"], [0.5, 1, "30-60m"], [1, 2, "1-2h"], [2, 5, "2-4h"]]);
const sig = (o) => o.sigma / o.buy;
table("5m+ by price wobble (24h std dev / price)", (o) => o.size >= 5e6, sig, [[0, 0.005, "<0.5%"], [0.005, 0.01, "0.5-1%"], [0.01, 0.02, "1-2%"], [0.02, 0.04, "2-4%"], [0.04, 9, "4%+"]]);
const vq = (o) => Math.min(o.VL, o.VH) / o.Q;
table("5m+ by 4h units traded / our quantity", (o) => o.size >= 5e6, vq, [[0, 1, "<1x"], [1, 2, "1-2x"], [2, 5, "2-5x"], [5, 20, "5-20x"], [20, 1e9, "20x+"]]);
table("1-5m by predicted margin", (o) => o.size >= 1e6 && o.size < 5e6, pm, mb);
