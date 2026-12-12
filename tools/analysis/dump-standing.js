#!/usr/bin/env node
/* Dec 12 (Sam: "what price would I have had to have offers in to have made it worth more than using [a slot] for
   active flipping"). A standing low bid in one spare slot, replayed on the five-minute trades (Hardcore, no tax).
   Every hour the bid is reset to `depth` under normal (median of both sides over the past 2h), for as much as the buy
   limit (per 4h) and `cash` allow. In each window it takes half of the units traded at or under it (sold into bids, or
   cheap listings bought), paying the bid. What it buys is listed at the normal price from when the bid was set: it sells
   half of what trades at or above that each window. Anything unsold after an hour (the price hasn't come back) is sold
   at the next window's sellers' price. Stock left at the end is valued at the last sellers' price.
   Usage: node tools/analysis/dump-standing.js <data-dir> <item id> ... */
"use strict";
const R = require("./replay.js");
const [dir, ...ids] = process.argv.slice(2), ctx = R.load(dir, "hc"), ts = ctx.own.ts, N = ts.length, meta = ctx.meta;
const med = (a) => { if (!a.length) return null; a = a.slice().sort((p, q) => p - q); return a[a.length >> 1]; };
const days = (ts[N - 1] - ts[24]) / 86400;
function run(id, depth, cash) {
  const at = (i) => (ctx.own.five[ts[i]] || {})[id], lim = (meta.map[id] && meta.map[id].l) || 1e9;
  let bid = null, ref = null, bought = [], lots = [], profit = 0, fills = 0, cutLoss = 0, lastLo = null;
  for (let i = 24; i < N; i++) {
    const x = at(i) || [null, 0, null, 0];
    if (x[1]) lastLo = x[0];
    if ((i - 24) % 12 === 0) { const a = []; for (let k = i - 24; k < i; k++) { const y = at(k); if (!y) continue; if (y[1]) a.push(y[0]); if (y[3]) a.push(y[2]); }
      ref = a.length >= 8 ? med(a) : null; bid = ref ? Math.floor(ref * (1 - depth)) : null; }
    // sell first: lots listed at their normal price
    for (const l of lots) { if (!l.left) continue;
      if (i - l.at >= 12) { const p = x[1] ? x[0] : lastLo || l.cost; profit += l.left * (p - l.cost); if (p < l.cost) cutLoss++; l.left = 0; continue; }
      let v = 0; if (x[1] && x[0] >= l.list) v += x[1]; if (x[3] && x[2] >= l.list) v += x[3];
      const u = Math.min(l.left, Math.floor(v / 2)); profit += u * (l.list - l.cost); l.left -= u; }
    lots = lots.filter((l) => l.left > 0);
    if (!bid) continue;
    bought = bought.filter((b) => ts[i] - b.t < 4 * 3600);
    const room = Math.min(lim - bought.reduce((s, b) => s + b.u, 0), Math.floor((cash - lots.reduce((s, l) => s + l.left * l.cost, 0)) / bid));
    if (room <= 0) continue;
    let v = 0; if (x[1] && x[0] <= bid) v += x[1]; if (x[3] && x[2] <= bid) v += x[3];
    const u = Math.min(room, Math.floor(v / 2)); if (u <= 0) continue;
    bought.push({ t: ts[i], u }); lots.push({ at: i, left: u, cost: bid, list: Math.round(ref) }); fills++;
  }
  for (const l of lots) profit += l.left * ((lastLo || l.cost) - l.cost);
  return { perDay: profit / days, fills, cutLoss };
}
console.log("Over", days.toFixed(1), "days, one slot, 3m cash. Profit per day by how far under normal the bid sits:");
for (const id of ids) {
  const name = (meta.map[id] && meta.map[id].n) || id, row = [];
  for (const d of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5]) { const r = run(id, d, 3e6); row.push(Math.round(d * 100) + "%: " + Math.round(r.perDay / 1e3) + "k (" + r.fills + " fills, " + r.cutLoss + " cut)"); }
  console.log(name.padEnd(12), row.join(" | "));
}
