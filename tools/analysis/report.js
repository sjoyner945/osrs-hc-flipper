#!/usr/bin/env node
/* Test report (spec v2, test 0). Prints, for one game mode:
     1. the waterfall: full margin on planned quantity, each loss, what was made, and what the model expected (picks, seq);
     2. results by group: picks split by price band and by trading volume;
     3. factor overlaps: pairs of factors whose raw values move together closely (rank correlation), among ranked items,
        so the short list keeps one of each close pair.
   Totals only: no item ids or names are printed.

   Usage: node tools/analysis/report.js <data-dir> [--mode hc|main] [--since ISO] [--until ISO] [--asof ISO] [--json]
   Test 0 check: --since 2026-12-07T14:00Z --asof 2026-12-09T09:38Z rebuilds the dashboard's waterfall of 9 Dec. */
"use strict";
const { load, cli } = require("./table.js");

// Waterfall over picks at horizon h, exactly as the dashboard built it (dashdata.py, 9 Dec): margins are list − buy at
// the offer prices; "made" is the evaluator's realised (unsold stock valued at the buyers' price, after tax).
function waterfall(picks, h) {
  const P = picks.filter((r) => r.out[h] && r.kind === "item"), S = (r) => r.out[h], m = (r) => r.list - r.buy;
  const sum = (f) => P.reduce((s, r) => s + f(r), 0), mean = (f) => P.length ? sum(f) / P.length : 0;
  const full = sum((r) => r.Q * m(r)), unfilled = sum((r) => (r.Q - S(r).bought) * m(r)), unsold = sum((r) => (S(r).bought - S(r).sold) * m(r));
  const sales = sum((r) => S(r).salesPL), soldFull = sum((r) => S(r).sold * m(r)), made = sum((r) => S(r).realised);
  return {
    picks: P.length, runs: new Set(P.map((r) => r.ts)).size, value: sum((r) => r.value), expected: sum((r) => r.p4h),
    boughtPct: 100 * mean((r) => S(r).boughtFrac), soldPct: 100 * mean((r) => S(r).soldFrac),
    steps: { full, notBought: -unfilled, boughtNotSold: -unsold, listingCuts: sales - soldFull, unsoldMarkedDown: made - sales, made }
  };
}

// Spearman rank correlation, ties given their average rank
function ranks(v) {
  const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = new Array(v.length);
  for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2; i = j + 1; }
  return r;
}
function spearman(a, b) {
  const n = a.length; if (n < 3) return null;
  const ra = ranks(a), rb = ranks(b), ma = (n - 1) / 2;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - ma); da += (ra[i] - ma) ** 2; db += (rb[i] - ma) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : null;
}
// every pair of factors, over rows where both raw values exist; sorted by strength
function overlaps(rows, minN = 200) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.f)))].sort(), out = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = [], b = [];
    for (const r of rows) { const x = r.f[keys[i]], y = r.f[keys[j]]; if (x != null && y != null && isFinite(x) && isFinite(y)) { a.push(x); b.push(y); } }
    if (a.length < minN) continue;
    const rho = spearman(a, b); if (rho != null) out.push({ a: keys[i], b: keys[j], rho, n: a.length });
  }
  return out.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho));
}

// picks grouped by a key: made and expected as a % of planned value, share bought and sold
function byGroup(picks, h, key, order) {
  const g = new Map();
  for (const r of picks) { if (!r.out[h]) continue; const k = key(r); if (k == null) continue; (g.get(k) || g.set(k, []).get(k)).push(r); }
  return order.filter((k) => g.has(k)).map((k) => {
    const L = g.get(k), v = L.reduce((s, r) => s + r.value, 0), S = (r) => r.out[h];
    return { group: k, picks: L.length, madePct: 100 * L.reduce((s, r) => s + S(r).realised, 0) / v, expectedPct: 100 * L.reduce((s, r) => s + r.p4h, 0) / v,
      boughtPct: 100 * L.reduce((s, r) => s + S(r).boughtFrac, 0) / L.length, soldPct: 100 * L.reduce((s, r) => s + S(r).soldFrac, 0) / L.length };
  });
}
const priceBand = (r) => r.buy < 1000 ? "under 1k" : r.buy < 100000 ? "1k–100k" : "100k+";
const PRICE_BANDS = ["under 1k", "1k–100k", "100k+"];
// trading volume: the quieter side's 4h units × price, in gp
const volTier = (r) => { const v = Math.min(r.nf.VL ?? NaN, r.nf.VH ?? NaN) * r.buy; return !isFinite(v) ? null : v < 5e6 ? "under 5m" : v < 50e6 ? "5m–50m" : "50m+"; };
const VOL_TIERS = ["under 5m", "5m–50m", "50m+"];

function report(dir, opt = {}) {
  const mode = opt.mode || "hc";
  const rows = load(dir, { mode, since: opt.since, until: opt.until, asof: opt.asof, samples: ["pick", "top"] });
  const picks = rows.filter((r) => r.picked);
  const out = { mode, since: opt.since || null, asof: opt.asof || null, waterfall: {}, byPrice: {}, byVolume: {} };
  for (const h of [4, 8]) {
    out.waterfall[h] = waterfall(picks, h);
    out.byPrice[h] = byGroup(picks, h, priceBand, PRICE_BANDS);
    out.byVolume[h] = byGroup(picks, h, volTier, VOL_TIERS);
  }
  out.overlaps = overlaps(rows).filter((p) => Math.abs(p.rho) >= 0.5);
  return out;
}

const m = (x) => (x / 1e6).toFixed(1) + "m", pct = (x) => x.toFixed(1) + "%";
function print(o) {
  const L = [`Mode: ${o.mode === "hc" ? "Hardcore" : "Main game"}` + (o.since ? `, picks since ${o.since}` : "") + (o.asof ? `, results as of ${o.asof}` : "")];
  for (const h of [4, 8]) {
    const w = o.waterfall[h], s = w.steps;
    L.push("", `Waterfall at ${h}h (${w.picks} picks, ${w.runs} runs)`,
      `  Full margin on planned qty  ${m(s.full)}`, `  Not bought                  ${m(s.notBought)}`, `  Bought, not sold            ${m(s.boughtNotSold)}`,
      `  Listing cuts                ${m(s.listingCuts)}`, `  Unsold stock marked down    ${m(s.unsoldMarkedDown)}`, `  Made                        ${m(s.made)}`,
      `  Model expected              ${m(w.expected)}`, `  Bought ${pct(w.boughtPct)}, sold ${pct(w.soldPct)}`);
    for (const [title, g] of [["price band", o.byPrice[h]], ["trading volume", o.byVolume[h]]]) {
      L.push(`  By ${title}: group, picks, made %, expected %, bought %, sold %`);
      for (const x of g) L.push(`    ${x.group.padEnd(10)} ${String(x.picks).padStart(4)}  ${pct(x.madePct).padStart(7)} ${pct(x.expectedPct).padStart(7)} ${pct(x.boughtPct).padStart(7)} ${pct(x.soldPct).padStart(7)}`);
    }
  }
  L.push("", "Factor pairs that move together (|rank correlation| ≥ 0.5, ranked items)");
  for (const p of o.overlaps) L.push(`  ${p.a} ~ ${p.b}: ${p.rho.toFixed(2)} (n=${p.n})`);
  if (!o.overlaps.length) L.push("  none");
  return L.join("\n");
}

if (require.main === module) {
  const { dir, opt } = cli(process.argv.slice(2));
  const modes = opt.mode ? [opt.mode] : ["hc", "main"];
  for (const mode of modes) {
    const o = report(dir, Object.assign({}, opt, { mode }));
    console.log("json" in opt ? JSON.stringify(o) : print(o) + "\n");
  }
}

module.exports = { waterfall, spearman, ranks, overlaps, byGroup, priceBand, volTier, report };
