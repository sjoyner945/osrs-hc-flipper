#!/usr/bin/env node
/* Dec 12: a "big item" score from factors, chosen on 8–9 Dec and tested on 10–12 Dec (main-big-factors.js --obs saves
   each big item-check with its factor ranks among the big items at that check). Factors whose better half beat the
   worse half on both choosing days count +1 (those that lost on both count −1, as 1 − rank); the score is their average
   rank. Reported on the test days: every big item, the score's top fifth, and the top 1 and top 2 per check (what 1 or
   2 big slots would take). Usage: node tools/analysis/main-big-combo.js <obs.json> */
"use strict";
const obs = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
const day = (x) => new Date(x.t * 1000).toISOString().slice(0, 10), split = "2026-12-10";
const keys = Object.keys(obs[0]).filter((k) => k.startsWith("r_"));
const ret = (L) => { const s = L.reduce((a, x) => a + x.spent, 0); return s ? 100 * L.reduce((a, x) => a + x.profit, 0) / s : 0; };
const loss = (L) => L.length ? 100 * L.filter((x) => x.profit < 0).length / L.length : 0;
const train = obs.filter((x) => x.filled && day(x) < split), trainDays = [...new Set(train.map(day))];
const pick = [];
for (const k of keys) { const d = trainDays.map((dd) => { const D = train.filter((x) => day(x) === dd && x[k] != null); return ret(D.filter((x) => x[k] >= 0.5)) - ret(D.filter((x) => x[k] < 0.5)); });
  if (d.every((v) => v > 0)) pick.push([k, 1, d]); else if (d.every((v) => v < 0)) pick.push([k, -1, d]); }
console.log("chosen on " + trainDays.join(", ") + ": " + pick.map(([k, s]) => (s > 0 ? "+" : "−") + k.slice(2)).join(" "));
for (const x of obs) { const v = pick.filter(([k]) => x[k] != null).map(([k, s]) => s > 0 ? x[k] : 1 - x[k]); x.combo = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
const show = (label, L) => console.log("  " + label.padEnd(34) + " return " + ret(L).toFixed(2).padStart(6) + "%  lost " + loss(L).toFixed(0).padStart(2) + "%  profit " + (L.reduce((a, x) => a + x.profit, 0) / 1e6).toFixed(1).padStart(6) + "m  (" + L.length + ")");
for (const [lab, test] of [["choosing days (8–9 Dec)", (x) => day(x) < split], ["test days (10–12 Dec)", (x) => day(x) >= split]]) {
  console.log(lab + ":");
  const L = obs.filter(test), byT = new Map(); for (const x of L) (byT.get(x.t) || byT.set(x.t, []).get(x.t)).push(x);
  const topN = (n) => [...byT.values()].flatMap((a) => a.filter((x) => x.combo != null).sort((p, q) => q.combo - p.combo).slice(0, n)).filter((x) => x.filled);
  show("every big item", L.filter((x) => x.filled));
  show("score top fifth", [...byT.values()].flatMap((a) => { const s = a.filter((x) => x.combo != null).sort((p, q) => q.combo - p.combo); return s.slice(0, Math.ceil(s.length / 5)); }).filter((x) => x.filled));
  show("score top 2 per check", topN(2)); show("score top 1 per check", topN(1));
  for (const d of [...new Set(L.map(day))]) show("  top 2, " + d, topN(2).filter((x) => day(x) === d));
}
