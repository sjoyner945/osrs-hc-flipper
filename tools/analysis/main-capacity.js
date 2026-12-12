#!/usr/bin/env node
/* Dec 12 (Sam: "let's solve" the main game using little of its 900m). Where the cash gets stuck: at checks through a
   day, how much gp the items that pass every check could take (quantity × bid, each capped at a slot's share), where the
   big ones rank, and which checks drop the big items. Usage: node tools/analysis/main-capacity.js <data-dir> [day] */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js"), CONFIG = require("../backtest-config.json");
const dir = process.argv[2], day = process.argv[3] || "2026-12-11", ctx = R.load(dir, "main");
const name = (id) => (ctx.meta.map[id] && ctx.meta.map[id].n) || id;
const cash = 900e6, slot = cash / 8, fails = {}, bigFails = {};
let n = 0; const agg = { pass: 0, capAll: 0, cap30: 0, capBig: 0, bigPass: 0 };
const examples = new Map();
for (let h = 8; h < 23; h += 3) {
  const t = Date.parse(day + "T" + String(h).padStart(2, "0") + ":00:00Z") / 1000, snap = R.snapAt(ctx, t);
  const E = Core.engine(snap, Object.assign({}, CONFIG.settings.main, { cash, slots: 8, checkH: 0.5, maxFill: 4, now: snap.now }));
  const rows = E.analyse(); n++;
  const size = (r) => Math.min(r.Q * r.buy, slot);
  const byScore = rows.slice().sort((a, b) => b.score - a.score);
  agg.pass += rows.length; agg.capAll += rows.reduce((s, r) => s + size(r), 0); agg.cap30 += byScore.slice(0, 30).reduce((s, r) => s + size(r), 0);
  const big = rows.filter((r) => r.Q * r.buy >= 20e6); agg.bigPass += big.length; agg.capBig += big.reduce((s, r) => s + size(r), 0);
  for (const r of big) { const rank = byScore.indexOf(r) + 1, e = examples.get(r.id) || { n: 0, ranks: [], gp: 0, p4h: 0 };
    e.n++; e.ranks.push(rank); e.gp += r.Q * r.buy; e.p4h += r.p4h; e.roi = r.roi; examples.set(r.id, e); }
  for (const id in E.all) { const r = E.all[id]; if (!r || !(r.buy > 0) || !(r.failed && r.failed.length)) continue;
    const big2 = (r.limit || 0) * r.buy >= 20e6;
    for (const f of r.failed) { fails[f] = (fails[f] || 0) + 1; if (big2) bigFails[f] = (bigFails[f] || 0) + 1; } }
}
const m = (x) => (x / n / 1e6).toFixed(0) + "m";
console.log("checks", n, "| items passing", Math.round(agg.pass / n), "| could take, all passing:", m(agg.capAll), "| top 30 by score:", m(agg.cap30), "| passing items that could take 20m+:", (agg.bigPass / n).toFixed(1), "taking", m(agg.capBig));
console.log("big passing items (seen, median rank, avg size, avg profit per 4h, roi):");
for (const [id, e] of [...examples].sort((a, b) => b[1].p4h / b[1].n - a[1].p4h / a[1].n).slice(0, 15)) { e.ranks.sort((a, b) => a - b);
  console.log("  ", name(id).padEnd(28), e.n, "rank", e.ranks[e.ranks.length >> 1], (e.gp / e.n / 1e6).toFixed(0) + "m", Math.round(e.p4h / e.n / 1e3) + "k", (e.roi * 100).toFixed(2) + "%"); }
console.log("checks failed, all items:", JSON.stringify(Object.entries(fails).sort((a, b) => b[1] - a[1]).slice(0, 10)));
console.log("checks failed, items whose limit x price is 20m+:", JSON.stringify(Object.entries(bigFails).sort((a, b) => b[1] - a[1]).slice(0, 10)));
