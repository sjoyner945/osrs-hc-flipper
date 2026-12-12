#!/usr/bin/env node
/* Dec 12: summary of explore-big.json by trading style: how often the bid filled, how often the listing sold, the
   average return per filled trade (after tax, unsold at the sellers' price at the end), how often it lost, and the
   return per attempt (fill rate × return). Days split: choose on entries before 10 Dec, test from 10 Dec. */
"use strict";
const E = JSON.parse(require("fs").readFileSync("/home/claude/explore-big.json", "utf8")), split = Date.parse("2026-12-10T00:00Z") / 1000;
const keys = Object.keys(E[0].r).filter((k) => !k.endsWith("|s"));
const stat = (L, k) => { const tried = L.filter((x) => x.r[k] !== undefined), F = tried.filter((x) => x.r[k] != null);
  if (!F.length) return null; const rs = F.map((x) => x.r[k]); const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  return { n: tried.length, fill: F.length / tried.length, sold: F.filter((x) => x.r[k + "|s"]).length / F.length, ret: m * 100, loss: rs.filter((v) => v < 0).length / rs.length * 100, perTry: m * F.length / tried.length * 100 }; };
const rows = keys.map((k) => ({ k, tr: stat(E.filter((x) => x.t < split), k), te: stat(E.filter((x) => x.t >= split), k) })).filter((r) => r.tr && r.te);
rows.sort((a, b) => b.tr.ret - a.tr.ret);
const f = (s) => (s.fill * 100).toFixed(0).padStart(3) + "% filled " + (s.sold * 100).toFixed(0).padStart(3) + "% sold " + s.ret.toFixed(2).padStart(6) + "% each, lost " + s.loss.toFixed(0).padStart(2) + "%";
console.log("style (bid below | list above | hours to sell)       choosing days                                   |  test days");
for (const r of rows) { const [d, m, w] = r.k.split("|"); console.log(("bid −" + (d * 100) + "% list " + (m === "mkt" ? "market" : "+" + m * 100 + "%") + " " + w + "h").padEnd(32), f(r.tr), " | ", f(r.te)); }
