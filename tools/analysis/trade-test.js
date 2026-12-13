#!/usr/bin/env node
/* Testing plan step 2 (Dec 13, Sam's "GE screener testing plan"): every item that passed the screener, from every
   start time, played as one trade the way Edd plays it, at one "Next check in" interval.

   A trade: a bid at the screener's buy price for what one of 8 equal slots of 10m buys (and the screener's quantity),
   filled from the real five-minute trades (all of the sellers' volume at or below the bid). At each check (every gap
   minutes from the start) the page's own advice is followed, from the screener's view logged then (view-log.js):
   Trades.adviseOffer raises, cancels or re-prices; finished or cancelled bids are listed with Trades.adviseListing;
   stock bought on a raise is listed alongside. From midnight (London) no buying: open bids are cancelled and what they
   bought is listed. A trade ends when everything is sold, or 24 hours after it started, when what is left is valued at
   the sellers' price then (what selling straight away would get).

   Each output row: [start, id, profit, slotHours, spent, unsoldQty, p4hAtStart, ...factor ranks at start]
   gp per slot-hour = profit ÷ slotHours (each open offer counts one slot for as long as it is open).

   Step 3 (near): with a 7th argument "near", plays instead the items that fail exactly one check, as if that check
   were looser (the advice ignores that check for the whole trade); rows gain [check, value ÷ line at the start].

   Usage: node tools/analysis/trade-test.js <data dir> <view log> <gap minutes> <from ISO> <to ISO> <out.json> [near] */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const T = require("../trades.js"), Core = require("../../core.js");

const [dir, viewF, gapS, fromS, toS, out, modeS] = process.argv.slice(2), NEAR = modeS === "near";
let IGNORE = null;   // near mode: the check this trade ignores
const gap = +gapS * 60, from = Date.parse(fromS) / 1000, to = Date.parse(toS) / 1000, HORIZON = 24 * 3600, SLOT = 10e6 / 8;
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());

// the screener's view at each 30-minute mark
const view = new Map();
for (const l of zlib.gunzipSync(fs.readFileSync(viewF)).toString().split("\n")) { if (!l) continue; const o = JSON.parse(l);
  view.set(o.t, new Map(o.items.map((x) => [x[0], x]))); }
const rOf = (x) => { if (!x) return null; const failed = (x[8] || []).filter((n) => n !== IGNORE);
  return { ok: !failed.length, buy: x[2], sell: x[3], curLo: x[6], curHi: x[7], p4h: x[5] || 0, failed, why: failed.length ? ["fails check " + failed.join(", ")] : [] }; };
const recAt = (t, id) => { const v = view.get(t); return v ? v.get(id) || null : null; };

// five-minute blocks: per item, sorted [t, lo, loVol, hi, hiVol]
const five = {}, arch = path.join(dir, "archive");
for (const f of fs.readdirSync(arch).sort()) if (f.startsWith("five-hc-")) Object.assign(five, gz(path.join(arch, f)));
const byItem = new Map();
for (const t of Object.keys(five).map(Number).sort((a, b) => a - b)) for (const id in five[t]) { const x = five[t][id];
  (byItem.get(id) || byItem.set(id, []).get(id)).push([t, x[0], x[1], x[2], x[3]]); }
const lastBlock = Math.max(...Object.keys(five).map(Number));

const rule = T.ruleFor("hc"), net = (p) => p;
const midnightAfter = (t) => Math.floor(t / 86400) * 86400 + 86400;   // London is on GMT in December

function play(t0, x) {
  const id = x[0], buy = x[2], qty = Math.min(x[4], Math.floor(SLOT / buy));
  if (!(qty >= 1)) return null;
  const blocks = byItem.get(id) || [], end = Math.min(t0 + HORIZON, lastBlock + 300), stopBuy = midnightAfter(t0);
  let offers = [{ buy: true, price: buy, asked: qty, qty: 0, start: t0, at: t0, p4h: x[5], id }];
  const lots = [];   // bought, not yet listed: { qty, price, at }
  let profit = 0, spent = 0, slotS = 0, bi = blocks.findIndex((b) => b[0] >= t0); if (bi < 0) bi = blocks.length;
  const list = (now) => {   // everything held goes into one listing (with any open one re-made at the advised price)
    const old = offers.find((o) => !o.buy);
    const held = lots.splice(0).concat(old ? old.lots.map((l) => ({ qty: l.qty - l.sold, price: l.price, at: l.at })).filter((l) => l.qty > 1e-9) : []);
    if (old) { closeSales(old); offers.splice(offers.indexOf(old), 1); }
    const q = held.reduce((s, l) => s + l.qty, 0); if (q <= 1e-9) return;
    const cost = held.reduce((s, l) => s + l.qty * l.price, 0) / q, a = T.adviseListing({ id, qty: q, cost }, rOf(recAt(now, id)), now, net);
    offers.push({ buy: false, id, price: a.price || Math.ceil(cost), asked: q, qty: 0, start: now, at: now, heldSince: Math.max(...held.map((l) => l.at)), lots: held.map((l) => Object.assign({ sold: 0 }, l)) });
  };
  const closeSales = (of) => { for (const l of of.lots) if (l.sold > 1e-9) { profit += l.sold * (net(of.price) - l.price); l.qty -= l.sold; l.sold = 0; } };
  let tPrev = t0;
  for (let t = t0 + gap; ; t += gap) {
    const tc = Math.min(t, end);
    // fills up to this check
    while (bi < blocks.length && blocks[bi][0] < tc) {
      const [bt, lo, loV, hi, hiV] = blocks[bi++];
      for (const of of offers) {
        if (of.buy) { if (lo == null || !loV || lo > of.price) continue; const n = Math.min(of.asked - of.qty, loV); if (n <= 1e-9) continue; of.qty += n; of.at = bt; spent += n * of.price; }
        else { if (hi == null || !hiV || hi < of.price) continue; let n = Math.min(of.asked - of.qty, hiV); if (n <= 1e-9) continue; of.qty += n; of.at = bt;
          for (const l of of.lots) { const k = Math.min(n, l.qty - l.sold); l.sold += k; n -= k; if (n <= 1e-9) break; } }
      }
    }
    slotS += offers.length * (tc - tPrev); tPrev = tc;
    if (tc >= end) break;
    const r = rOf(recAt(tc, id));
    // finished offers
    for (const of of offers.slice()) if (of.qty >= of.asked - 1e-6) {
      offers.splice(offers.indexOf(of), 1);
      if (of.buy) lots.push({ qty: of.qty, price: of.price, at: of.at }); else closeSales(of);
    }
    // the advice on what's still open
    for (const of of offers.slice()) {
      if (of.buy && tc >= stopBuy) { offers.splice(offers.indexOf(of), 1); if (of.qty > 1e-9) lots.push({ qty: of.qty, price: of.price, at: of.at }); continue; }
      const a = T.adviseOffer(of, r, tc, null, net, rule);
      if (of.buy && a.act === "raise" && a.price > of.price) {
        if (of.qty > 1e-9) lots.push({ qty: of.qty, price: of.price, at: of.at });
        Object.assign(of, { asked: of.asked - of.qty, qty: 0, price: a.price, start: tc, at: tc });
      } else if (of.buy && (a.act === "cancel" || a.act === "switch")) {
        offers.splice(offers.indexOf(of), 1); if (of.qty > 1e-9) lots.push({ qty: of.qty, price: of.price, at: of.at });
      } else if (!of.buy && (a.act === "lower" || a.act === "raise") && a.price !== of.price) {
        closeSales(of); of.lots = of.lots.filter((l) => l.qty > 1e-9);
        Object.assign(of, { asked: of.lots.reduce((s, l) => s + l.qty, 0), qty: 0, price: a.price, start: tc, at: tc });
      }
    }
    offers = offers.filter((o) => o.asked > 1e-9);
    if (lots.length) list(tc);
    if (!offers.length && !lots.length) break;
  }
  // what's left at the end: sales so far count; unsold valued at the sellers' price then
  let unsold = 0; const last = recAt(Math.floor(end / 1800) * 1800, id) || recAt(Math.floor(end / 1800) * 1800 - 1800, id);
  const exitP = last && last[6] ? last[6] : null;
  const value = (q, cost) => { unsold += q; profit += q * ((exitP != null ? net(exitP) : cost) - cost); };
  for (const of of offers) {
    if (of.buy) { if (of.qty > 1e-9) value(of.qty, of.price); }
    else { closeSales(of); for (const l of of.lots) if (l.qty > 1e-9) value(l.qty, l.price); }
  }
  for (const l of lots) value(l.qty, l.price);
  return [t0, id, Math.round(profit), +(slotS / 3600).toFixed(2), Math.round(spent), Math.round(unsold), x[5]].concat(x[10] || []);
}

const rows = [];
for (let t0 = from; t0 <= to; t0 += 1800) {
  const v = view.get(t0); if (!v) continue;
  for (const x of v.values()) {
    if (!NEAR) { if (x[1]) { const r = play(t0, x); if (r) rows.push(r); } continue; }
    // a near miss needs prices to trade at and a positive plan (checks 2, 3: can't buy one; 6: no margin to play)
    if (x[1] || !x[8] || x[8].length !== 1 || !x[9] || [1, 2, 3, 15].includes(x[8][0]) || !(x[3] > x[2]) || !(x[4] >= 1)) continue;
    IGNORE = x[8][0]; const r = play(t0, x); IGNORE = null; if (r) rows.push(r.concat([x[8][0], x[9][x[8][0]]]));
  }
}
fs.writeFileSync(out, JSON.stringify({ gap: gap / 60, keys: Core.FACTORS.map(([k]) => k), cols: ["start", "id", "profit", "slotH", "spent", "unsold", "p4h"].concat(NEAR ? ["(factor ranks: none)", "check", "near"] : []), rows }));
const P = rows.reduce((s, r) => s + r[2], 0), H = rows.reduce((s, r) => s + r[3], 0);
console.log(JSON.stringify({ gap: gap / 60, trades: rows.length, gpPerSlotHour: Math.round(P / H), unsoldShare: +(rows.filter((r) => r[5] > 0).length / rows.length).toFixed(3) }));
