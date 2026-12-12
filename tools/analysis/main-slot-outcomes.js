// Play each cached row's trade on its own against the real five-minute trades that followed.
// bid at row.buy for up to WB hours (100% of sellers at or below fill it), then list at the next check's list price
// (or the row's own) for up to WS hours; unsold valued at the sellers' price at the end, after tax.
"use strict";
const fs = require("fs"), zlib = require("zlib");
const R = require("./replay.js");
function loadAll(dir, cacheFile) {
  const ctx = R.load(dir, "main");
  const runs = zlib.gunzipSync(fs.readFileSync(cacheFile)).toString().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const byT = new Map(runs.map((r) => [r.t, new Map(r.rows.map((x) => [String(x.id), x]))]));
  const exempt = new Set(ctx.meta.exempt.map(String));
  const net = (p, id) => exempt.has(String(id)) ? p : p - Math.min(Math.floor(p * 0.02), 5e6);
  return { ctx, runs, byT, net, ts: ctx.own.ts, five: ctx.own.five, idx: new Map(ctx.own.ts.map((t, i) => [t, i])) };
}
function play(D, t, row, o) {
  o = Object.assign({ WB: 2, WS: 4, bid: null, list: null, listFrom: "next" }, o || {});
  const id = String(row.id), bid = o.bid != null ? o.bid : row.buy, Q = row.Q, end = D.ts[D.ts.length - 1] + 300;
  let i = D.idx.get(t); if (i == null) return null;
  let got = 0, closeT = t + o.WB * 3600, cost = 0;
  for (; i < D.ts.length && D.ts[i] < t + o.WB * 3600; i++) { const x = D.five[D.ts[i]][id]; if (x && x[0] != null && x[1] && x[0] <= bid) { const n = Math.min(Q - got, x[1]); got += n; if (got >= Q - 1e-9) { closeT = D.ts[i] + 300; i++; break; } } }
  if (t + o.WB * 3600 > end && got < Q) return null;   // bid window not over
  if (got <= 0) return { got: 0, Q, bid, profit: 0, slotH: o.WB, spent: 0 };
  let list = o.list;
  if (list == null) { const nt = Math.ceil(closeT / 1800) * 1800, nr = D.byT.get(nt); const r2 = o.listFrom === "next" && nr && nr.get(id); list = r2 ? r2.sell : row.sell; }
  list = Math.max(list, 1);
  let sold = 0, soldT = closeT + o.WS * 3600, lastLo = null, lastHi = null;
  i = D.idx.get(Math.floor(closeT / 300) * 300) ?? i;
  for (; i < D.ts.length && D.ts[i] < closeT + o.WS * 3600; i++) { const x = D.five[D.ts[i]][id]; if (!x) continue; if (x[0] != null && x[1]) lastLo = x[0]; if (x[2] != null && x[3]) lastHi = x[2];
    if (x[2] != null && x[3] && x[2] >= list) { sold = Math.min(got, sold + x[3]); if (sold >= got - 1e-9) { soldT = D.ts[i] + 300; break; } } }
  if (closeT + o.WS * 3600 > end && sold < got) return null;
  const rest = got - sold, exitLo = lastLo || bid, exitHi = lastHi || list;
  const profit = sold * (D.net(list, id) - bid) + rest * (D.net(exitLo, id) - bid);
  const best = sold * (D.net(list, id) - bid) + rest * (D.net(exitHi, id) - bid);
  return { got, Q, bid, list, sold, profit, best, spent: got * bid, slotH: (soldT - t) / 3600, predUnit: D.net(row.sell, id) - row.buy };
}
module.exports = { loadAll, play };
