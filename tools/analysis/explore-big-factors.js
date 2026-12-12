#!/usr/bin/env node
/* Dec 12: which measures pick the better dump-catching chances (explore-big.json). For a style, among the item-entries
   at each time: the better half by each measure against the worse half, by return per attempt (fill rate × return per
   filled trade), the fill rate and the return per filled trade; choosing days (before 10 Dec) and test days. */
"use strict";
const E = JSON.parse(require("fs").readFileSync("/home/claude/explore-big.json", "utf8")), split = Date.parse("2026-12-10T00:00Z") / 1000;
const style = process.argv[2] || "0.03|mkt|20";
const keys = Object.keys(E[0].f).filter((k) => k !== "hour");
// rank within each entry time
const byT = new Map(); for (const x of E) (byT.get(x.t) || byT.set(x.t, []).get(x.t)).push(x);
for (const L of byT.values()) for (const k of keys) { const v = L.filter((x) => x.f[k] != null && isFinite(x.f[k])).sort((a, b) => a.f[k] - b.f[k]); v.forEach((x, i) => { (x.R = x.R || {})[k] = v.length > 1 ? i / (v.length - 1) : 0.5; }); }
const st = (L) => { const T = L.filter((x) => x.r[style] !== undefined), F = T.filter((x) => x.r[style] != null); if (!T.length || !F.length) return null;
  const m = F.reduce((a, x) => a + x.r[style], 0) / F.length; return { per: 100 * m * F.length / T.length, fill: 100 * F.length / T.length, ret: 100 * m }; };
const f = (s) => s ? (s.per.toFixed(3).padStart(7) + "/try " + s.fill.toFixed(0).padStart(3) + "% fill " + s.ret.toFixed(2).padStart(6) + "%") : "-";
console.log("style " + style + "   better half vs worse half (per try / fill / per filled trade)");
const rows = [];
for (const k of keys) { const R = (L, hi) => L.filter((x) => x.R && x.R[k] != null && (hi ? x.R[k] >= 0.5 : x.R[k] < 0.5));
  const tr = E.filter((x) => x.t < split), te = E.filter((x) => x.t >= split);
  rows.push({ k, a: st(R(tr, 1)), b: st(R(tr, 0)), c: st(R(te, 1)), d: st(R(te, 0)) }); }
rows.sort((p, q) => (q.a.per - q.b.per) - (p.a.per - p.b.per));
for (const r of rows) console.log(r.k.padEnd(14), "choose:", f(r.a), " vs ", f(r.b), " | test:", f(r.c), " vs ", f(r.d));
// hour of day
console.log("by hour of entry (London), all days:");
const hrs = {}; for (const x of E) { const h = x.f.hour; (hrs[h] = hrs[h] || []).push(x); }
console.log(Object.entries(hrs).map(([h, L]) => h + ":" + (st(L) ? st(L).per.toFixed(2) : "-")).join("  "));
