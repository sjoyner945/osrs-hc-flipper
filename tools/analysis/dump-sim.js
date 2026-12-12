#!/usr/bin/env node
/* Dec 12 (Sam: profitable ways to trade big items, main game). A "dump catcher" played with real limits: checks every
   30 minutes from 08:00 to 23:00 London (offers stay in overnight), 900m, 8 GE slots, the GE buy limit (4h), all of the
   trading at or past our price. At each check:
     - bids older than `keep` hours are cancelled (what filled is kept);
     - bought stock is listed at the buyers' last-hour price (not below cost + tax when `floor`); a listing older than
       20h is sold at the sellers' price instead;
     - free slots take new bids: items with limit × price ≥ 20m, both sides trading in ≥ 6 of the last 48 five-minute
       blocks, after-tax spread (buyers' last-hour VWAP after tax − sellers') ≥ `minSpread`; best spread ÷ 24h swing
       first; bid = sellers' last-hour VWAP × (1 − d); quantity = min(buy limit, cash per free slot ÷ bid).
   Fills between checks from the real five-minute trades (a bid fills from sellers at or below it, a listing from
   buyers at or above it, up to their volume). Unsold stock at the end is valued at the sellers' price after tax.
   Usage: node tools/analysis/dump-sim.js <data-dir> [--from 2026-12-08] */
"use strict";
const R = require("./replay.js");
const args = process.argv.slice(2), dir = args[0], opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
const ctx = R.load(dir, "main"), ts = ctx.own.ts, meta = ctx.meta, exempt = new Set(meta.exempt.map(String));
const net = (p, id) => exempt.has(String(id)) ? p : p - Math.min(Math.floor(p * 0.02), 5e6), H = 3600;
const idx = new Map(ts.map((t, i) => [t, i])), S = {};
for (let i = 0; i < ts.length; i++) { const d = ctx.own.five[ts[i]]; for (const id in d) { const x = d[id]; if (!x) continue;
  let s = S[id]; if (!s) s = S[id] = { lo: new Float64Array(ts.length).fill(NaN), lv: new Float64Array(ts.length), hi: new Float64Array(ts.length).fill(NaN), hv: new Float64Array(ts.length) };
  if (x[0] != null && x[1]) { s.lo[i] = x[0]; s.lv[i] = x[1]; } if (x[2] != null && x[3]) { s.hi[i] = x[2]; s.hv[i] = x[3]; } } }
const vwap = (s, k, kv, i0, i1) => { let a = 0, v = 0; for (let i = Math.max(0, i0); i < i1; i++) if (!isNaN(s[k][i])) { a += s[k][i] * s[kv][i]; v += s[kv][i]; } return v ? a / v : null; };
const cnt = (s, k, i0, i1) => { let n = 0; for (let i = Math.max(0, i0); i < i1; i++) if (!isNaN(s[k][i])) n++; return n; };
const name = (id) => (meta.map[id] && meta.map[id].n) || id;
function swing(s, i) { const m = []; for (let h = 0; h < 24; h++) { const l = vwap(s, "lo", "lv", i - (h + 1) * 12, i - h * 12), x = vwap(s, "hi", "hv", i - (h + 1) * 12, i - h * 12); if (l && x) m.push((l + x) / 2); }
  if (m.length < 4) return null; const mm = m.reduce((a, b) => a + b, 0) / m.length; return Math.sqrt(m.reduce((a, b) => a + (b - mm) ** 2, 0) / (m.length - 1)) / mm; }
function run(o) {
  const from = Date.parse(o.from + "T08:00:00Z") / 1000, end = ts[ts.length - 1] + 300;
  const checks = []; for (let d = from; d < end; d += 86400) for (let t = d; t < d + 15 * H; t += 1800) if (t < end) checks.push(t);
  let cash = o.cash; const offers = [], flips = [], log = []; const diag = { bids: 0, filled: 0, fillFrac: 0, items: new Map(), slotsBuy: 0, slotsSell: 0 }; let usedPeak = 0, usedSum = 0, nChecks = 0;
  const buyLog = new Map();   // id -> [{t, n}] for the 4h buy limit
  let ci = 0, bi = idx.get(checks[0]) || 0;
  const fillBlock = (i) => { for (const of of offers) { const s = S[of.id]; if (!s) continue;
    if (of.buy && of.qty < of.asked && !isNaN(s.lo[i]) && s.lo[i] <= of.price) { const n = Math.min(of.asked - of.qty, s.lv[i]); of.qty += n; of.lastFill = ts[i]; }
    if (!of.buy && of.qty < of.asked && !isNaN(s.hi[i]) && s.hi[i] >= of.price) { const n = Math.min(of.asked - of.qty, s.hv[i]); of.qty += n; cash += n * net(of.price, of.id); of.proceeds += n * net(of.price, of.id); } } };
  for (const t of checks) {
    const i = idx.get(t); if (i == null) continue;
    for (; bi < i; bi++) fillBlock(bi);
    nChecks++;
    // 1. buys: finished or too old → collect and list
    for (const of of offers.slice()) {
      if (!of.buy) continue;
      const done = of.qty >= of.asked - 1e-9, old = t - of.start >= o.keep * H;
      if (!done && !old) continue;
      cash += (of.asked - of.qty) * of.price;   // refund the unfilled part
      offers.splice(offers.indexOf(of), 1); diag.bids++; if (of.qty > 1e-9) { diag.filled++; diag.fillFrac += of.qty / of.asked; } diag.items.set(of.id, (diag.items.get(of.id) || 0) + 1);
      if (of.qty > 1e-9) { const s = S[of.id]; const hi1 = vwap(s, "hi", "hv", i - 12, i) || of.price * 1.02;
        let price = Math.round(hi1); if (o.floor) { let p = Math.ceil(of.price * 1.0001); while (net(p, of.id) <= of.price) p += Math.max(1, Math.ceil(p * 0.001)); price = Math.max(price, p); }
        offers.push({ id: of.id, buy: false, price, asked: of.qty, qty: 0, start: t, cost: of.price, proceeds: 0 }); }
    }
    // 2. listings: sold out → flip; older than 20h → dump the rest at the sellers' price
    for (const of of offers.slice()) {
      if (of.buy) continue;
      const done = of.qty >= of.asked - 1e-9, old = t - of.start >= o.sellH * H;
      if (!done && !old) continue;
      let proceeds = of.proceeds;
      if (!done) { const s = S[of.id], lo = vwap(s, "lo", "lv", i - 12, i) || of.cost; const rest = of.asked - of.qty; proceeds += rest * net(lo, of.id); cash += rest * net(lo, of.id); }
      flips.push({ id: of.id, t, qty: of.asked, cost: of.cost, profit: proceeds - of.asked * of.cost, dumped: !done });
      offers.splice(offers.indexOf(of), 1);
    }
    // 3. new bids in free slots
    const busy = new Set(offers.map((x) => x.id)), cands = [];
    if (offers.length < o.slots) for (const id in S) {
      // not bonds: one bought on the GE needs a 10% fee before resale
      if (busy.has(id) || id === "13190") continue; const it = meta.map[id]; if (!it || !it.l) continue; const s = S[id];
      const lo1 = vwap(s, "lo", "lv", i - 12, i), hi1 = vwap(s, "hi", "hv", i - 12, i); if (!lo1 || !hi1) continue;
      if (it.l * lo1 < 20e6 || lo1 < o.minPrice || cnt(s, "lo", i - 48, i) < 6 || cnt(s, "hi", i - 48, i) < 6) continue;
      const sp = (net(hi1, id) - lo1) / lo1; if (sp < o.minSpread) continue;
      const sw = swing(s, i); if (!sw) continue;
      cands.push({ id, lo1, sp, rank: o.rank === "spread" ? sp : o.rank === "spreadSwing" ? sp * sw : o.rank === "swing" ? sw : sp / sw, lim: it.l });
    }
    cands.sort((a, b) => b.rank - a.rank);
    for (const c of cands) {
      if (offers.length >= o.slots) break;
      const bought4 = (buyLog.get(c.id) || []).filter((x) => x.t > t - 4 * H).reduce((a, x) => a + x.n, 0), limLeft = c.lim - bought4;
      const bid = Math.floor(c.lo1 * (1 - o.d)) + 1, budget = Math.min(cash / (o.slots - offers.length), o.cash * 0.25), q = Math.floor(Math.min(limLeft, budget / bid));
      if (q < 1) continue;
      cash -= q * bid; offers.push({ id: c.id, buy: true, price: bid, asked: q, qty: 0, start: t });
      (buyLog.get(c.id) || buyLog.set(c.id, []).get(c.id)).push({ t, n: q });
    }
    diag.slotsBuy += offers.filter((x) => x.buy).length; diag.slotsSell += offers.filter((x) => !x.buy).length;
    const used = o.cash - cash; usedPeak = Math.max(usedPeak, used); usedSum += used;
  }
  for (; bi < ts.length; bi++) fillBlock(bi);
  // the end: value what's left at the sellers' price after tax
  let held = 0; const iE = ts.length;
  for (const of of offers) { const s = S[of.id], lo = vwap(s, "lo", "lv", iE - 12, iE) || (of.cost || of.price);
    // (sales so far are already in cash)
    if (of.buy) held += (of.asked - of.qty) * of.price + of.qty * net(lo, of.id); else held += (of.asked - of.qty) * net(lo, of.id); }
  const realised = flips.reduce((a, f) => a + f.profit, 0), endValue = cash + held - o.cash;
  const byDay = {}; for (const f of flips) { const d = new Date(f.t * 1000).toISOString().slice(5, 10); byDay[d] = (byDay[d] || 0) + f.profit; }
  return { realised, endValue, flips: flips.length, lost: flips.filter((f) => f.profit < 0).length, dumped: flips.filter((f) => f.dumped).length, worst: flips.reduce((a, f) => Math.min(a, f.profit), 0),
    diag: { bids: diag.bids, filled: diag.filled, fillFrac: diag.filled ? diag.fillFrac / diag.filled : 0, distinct: diag.items.size, top: [...diag.items].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => name(id) + " " + n), slotsBuy: diag.slotsBuy / nChecks, slotsSell: diag.slotsSell / nChecks },
    best: flips.reduce((a, f) => Math.max(a, f.profit), 0), avgUsed: usedSum / nChecks, usedPeak, byDay, flipList: flips };
}
const base = { from: opt("from", "2026-12-08"), cash: 900e6, slots: 8, keep: 4, sellH: 20, floor: false, minPrice: +opt("minPrice", 10e6), rank: opt("rank", "spread") };
const V = [];
for (const rank of (opt("rank") ? [opt("rank")] : ["spread", "spreadSwing", "swing"])) for (const d of (opt("d") ? [+opt("d")] : [0.01, 0.02, 0.03])) for (const minSpread of (opt("spread") ? [+opt("spread")] : [0, 0.01])) for (const keep of [2]) V.push(Object.assign({}, base, { d, minSpread, keep, rank }));
const out = [];
for (const o of V) { const r = run(o); out.push({ o, r });
  if (args.includes("--diag")) console.log(JSON.stringify(r.diag));
  console.log((o.rank + " bid −" + o.d * 100 + "% spread≥" + o.minSpread * 100 + "%").padEnd(34), "sales", (r.realised / 1e6).toFixed(1).padStart(6) + "m", "| end value", (r.endValue / 1e6).toFixed(1).padStart(6) + "m",
    "| flips", String(r.flips).padStart(3), "lost", String(r.lost).padStart(3), "dumped", String(r.dumped).padStart(2), "| worst", (r.worst / 1e6).toFixed(1) + "m best", (r.best / 1e6).toFixed(1) + "m",
    "| cash in use avg", (r.avgUsed / 1e6).toFixed(0) + "m peak", (r.usedPeak / 1e6).toFixed(0) + "m | by day", JSON.stringify(Object.fromEntries(Object.entries(r.byDay).map(([k, v]) => [k, +(v / 1e6).toFixed(1)])))); }
require("fs").writeFileSync("/home/claude/dump-sim.json", JSON.stringify(out.map((x) => ({ o: x.o, r: Object.assign({}, x.r, { flipList: x.r.flipList.map((f) => Object.assign({ name: name(f.id) }, f)) }) }))));
