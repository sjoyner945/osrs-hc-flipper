#!/usr/bin/env node
/* Dec 12 (Sam: "I don't think you are searching for the right thing"; coal 12 Dec 09:00, where someone made ~3m).
   Rank Hardcore dumps by the money that was there: every unit traded 15%+ under the item's normal price (median of
   both sides over the 2h before), on either side (sold into bids, or cheap listings bought), times how far the price
   came back: the median price 30-120 minutes after the last cheap window, capped at normal. Cheap windows of one item
   up to 10 minutes apart are one event; events over an hour long are left out (that is how the item trades, not a
   dump), as are items under 20 gp. "One account" takes the cheapest units first, up to the buy limit and half of what traded at 90%+ of normal in the 2
   hours after (what could really be sold back). Usage: node tools/analysis/dump-money.js <data-dir> [top] [out.json] */
"use strict";
const R = require("./replay.js");
const [dir, topN] = process.argv.slice(2), ctx = R.load(dir, "hc"), ts = ctx.own.ts, N = ts.length, meta = ctx.meta;
const med = (a) => { if (!a.length) return null; a = a.slice().sort((p, q) => p - q); return a[a.length >> 1]; };
const ev = [];
const ids = new Set(); for (const t of ts) for (const id in ctx.own.five[t] || {}) ids.add(id);
for (const id of ids) {
  const at = (i) => (ctx.own.five[ts[i]] || {})[id];
  const px = (i0, i1) => { const a = []; for (let i = Math.max(0, i0); i < Math.min(N, i1); i++) { const x = at(i); if (!x) continue; if (x[1]) a.push(x[0]); if (x[3]) a.push(x[2]); } return a; };
  let cur = null;
  for (let i = 24; i < N; i++) {
    const x = at(i); if (!x) continue;
    const going = cur && i - cur.last <= 2, ref = going ? cur.ref : med(px(i - 24, i)); if (!ref || px(i - 24, i).length < 8) continue;
    const cheap = []; if (x[1] && x[0] <= ref * 0.85) cheap.push([x[0], x[1]]); if (x[3] && x[2] <= ref * 0.85) cheap.push([x[2], x[3]]);
    if (!cheap.length || ref < 20) continue;
    if (going) { cur.last = i; cur.w.push(...cheap); continue; }
    if (cur) ev.push(cur);
    cur = { id, ref, first: i, last: i, w: cheap };
  }
  if (cur) ev.push(cur);
}
const out = [];
for (const e of ev) {
  const at = (i) => (ctx.own.five[ts[i]] || {})[e.id], a = [];
  for (let i = e.last + 7; i < Math.min(N, e.last + 25); i++) { const x = at(i); if (!x) continue; if (x[1]) a.push(x[0]); if (x[3]) a.push(x[2]); }
  if (a.length < 3 || e.last - e.first >= 12) continue;          // a dump is over within an hour; longer is how the item trades
  const lim = (meta.map[e.id] && meta.map[e.id].l) || Infinity;
  const back = Math.min(e.ref, med(a)), units = e.w.reduce((s, w) => s + w[1], 0), cost = e.w.reduce((s, w) => s + w[0] * w[1], 0);
  const money = e.w.reduce((s, w) => s + w[1] * Math.max(0, back - w[0]), 0);
  // what one account could have made: the cheapest units first, up to the buy limit
  // and what could be sold back: half of what traded at 90%+ of normal in the 2 hours after
  let sellable = 0; for (let i = e.last + 1; i < Math.min(N, e.last + 25); i++) { const x = at(i); if (!x) continue; if (x[1] && x[0] >= e.ref * 0.9) sellable += x[1]; if (x[3] && x[2] >= e.ref * 0.9) sellable += x[3]; }
  let left = Math.min(lim, Math.floor(sellable / 2)), one = 0; for (const w of e.w.slice().sort((p, q) => p[0] - q[0])) { const u = Math.min(left, w[1]); one += u * Math.max(0, back - w[0]); left -= u; if (left <= 0) break; }
  out.push({ id: e.id, mins0: 0, name: (meta.map[e.id] && meta.map[e.id].n) || e.id, t: ts[e.first], mins: (e.last - e.first + 1) * 5, ref: Math.round(e.ref), avg: Math.round(cost / units),
    units, back: Math.round(back), backPct: +(back / e.ref).toFixed(2), all: Math.round(money), money: Math.round(one), limit: meta.map[e.id] && meta.map[e.id].l });
}
out.sort((p, q) => q.money - p.money);
const days = (ts[N - 1] - ts[24]) / 86400;
console.log("events", out.length, "over", days.toFixed(1), "days; worth 1m+:", out.filter((x) => x.money >= 1e6).length, "500k+:", out.filter((x) => x.money >= 5e5).length);
if (process.argv[4]) require("fs").writeFileSync(process.argv[4], JSON.stringify(out.slice(0, 60)));
for (const x of out.slice(0, +(topN || 25))) console.log(x.name.padEnd(24), new Date(x.t * 1000).toISOString().slice(5, 16), (x.mins + "m").padStart(5), "normal", String(x.ref).padStart(6), "cheap avg", String(x.avg).padStart(6), "units", String(x.units).padStart(7), "limit", String(x.limit).padStart(6), "back to", Math.round(x.backPct * 100) + "%", "one account", (x.money / 1e6).toFixed(2) + "m", "everyone", (x.all / 1e6).toFixed(2) + "m");
