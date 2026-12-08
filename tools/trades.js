/* Edd's real trades (Dec 7). His Flipping Utilities file (one per account; Hardcore accounts sit in an "hc" folder) is
   posted by a cron job on his PC to tools/trades-receiver.gs, which keeps it in Sam's Drive. The backtest reads it back
   (TRADES_URL secret = the receiver's /exec URL with the read key) and turns it into flips: each sale is matched
   first-in-first-out against earlier buys of the same item, and each buy is matched to the screener's latest record for
   that item before the offer started. Only an aggregate summary is written to the public data branch, never the trades.

   Flipping Utilities offer fields (their short JSON names): b buy?, id item, cQIT quantity filled so far, tQIT quantity
   asked, p price per item (average so far), t time of this update (ms), tradeStartedAt (ms), st state (BUYING, BOUGHT,
   SELLING, SOLD, CANCELLED_BUY, CANCELLED_SELL), uuid one per offer. Each offer appears once per update; the last
   update per uuid is its final state. */

(function () {
const CLOSED = new Set(["BOUGHT", "SOLD", "CANCELLED_BUY", "CANCELLED_SELL"]);

// every offer in the file, at its latest state
function offersOf(file) {
  const last = new Map();
  const add = (o) => { if (!o || !o.uuid) return; const prev = last.get(o.uuid); if (!prev || (o.t || 0) >= (prev.t || 0)) last.set(o.uuid, o); };
  for (const tr of file.trades || []) for (const o of (tr.h && tr.h.sO) || []) add(Object.assign({ name: tr.name }, o));
  for (const k in file.lastOffers || {}) add(file.lastOffers[k]);
  return [...last.values()].map((o) => ({ uuid: o.uuid, id: String(o.id), name: o.name || null, buy: !!o.b, qty: o.cQIT || 0, asked: o.tQIT || 0,
    price: o.p || 0, start: Math.round((o.tradeStartedAt || o.t || 0) / 1000), at: Math.round((o.t || 0) / 1000), state: o.st || "", closed: CLOSED.has(o.st) }))
    .filter((o) => o.qty > 0).sort((a, b) => a.start - b.start || a.at - b.at);
}

// sales matched first-in-first-out against earlier buys of the same item; net(price, id) applies the GE tax
function flipsOf(offers, net) {
  const lots = new Map(), flips = [];
  for (const o of offers.slice().sort((a, b) => a.at - b.at)) {
    if (o.buy) { (lots.get(o.id) || lots.set(o.id, []).get(o.id)).push({ qty: o.qty, price: o.price, start: o.start, uuid: o.uuid }); continue; }
    let left = o.qty; const q = lots.get(o.id) || [];
    while (left > 0 && q.length) {
      const lot = q[0], n = Math.min(left, lot.qty);
      flips.push({ id: o.id, qty: n, buy: lot.price, sell: o.price, bought: lot.start, sold: o.at, buyUuid: lot.uuid, profit: n * (net(o.price, o.id) - lot.price) });
      lot.qty -= n; left -= n; if (!lot.qty) q.shift();
    }
  }
  return flips;
}

// the screener's latest record for an item at or before a time (records sorted by ts)
function recordAt(records, id, ts) {
  let best = null;
  for (const r of records) { if (r.ts > ts) break; if (r.kind === "item" && r.ids[0] === id) best = r; }
  return best;
}

// the screener run (a backtest snapshot) in force when an offer was placed: the latest run at or before it, if within
// 30 minutes. Offers placed while no runs were logged (e.g. the Dec 7 19:03–21:50 outage) have none and are left out.
const RUN_GAP = 1800, POOL = 30, IDX = new WeakMap();
function runsIndex(records) {
  if (IDX.has(records)) return IDX.get(records);
  const runs = new Map();
  for (const r of records) { let m = runs.get(r.ts); if (!m) runs.set(r.ts, m = new Map()); if (r.kind === "item") m.set(String(r.ids[0]), r); }
  const ts = [...runs.keys()].sort((a, b) => a - b);
  // rank of each ranked item by score within its run, for "in the picker's pool" (top 30)
  for (const t of ts) { const ranked = [...runs.get(t).values()].filter((r) => r.sample !== "excluded" && r.score != null).sort((a, b) => b.score - a.score);
    ranked.forEach((r, i) => { r.rank = i + 1; }); }
  const out = { ts, runs, at(t) { let lo = 0, hi = ts.length - 1, best = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    return best >= 0 && t - ts[best] < RUN_GAP ? runs.get(ts[best]) : null; } };
  IDX.set(records, out); return out;
}

// Dec 8: what Edd's page showed. A view is { at, who, world, cash, slots, picks: [[id, kind, buy, list, qty]], top: [ids] },
// sent by the page each time it ranks (see trades-receiver.gs). The view in force for a buy is the latest one at or
// before it, within 30 minutes; buys with none are left out of these shares.
function viewsMatch(buys, views) {
  const vs = (views || []).filter((v) => v && v.world === "hc").slice().sort((a, b) => a.at - b.at);
  let withView = 0, onPicks = 0, inTop = 0;
  for (const o of buys) {
    let v = null; for (let i = vs.length - 1; i >= 0; i--) if (vs[i].at <= o.start) { v = vs[i]; break; }
    if (!v || o.start - v.at >= RUN_GAP) continue;
    withView++; const id = String(o.id), pk = (v.picks || []).some((p) => String(p[0]) === id);
    if (pk) onPicks++; if (pk || (v.top || []).map(String).includes(id)) inTop++;
  }
  return { buysWithView: withView, buysOnShownPicks: withView ? onPicks / withView : null, buysInShownTop30: withView ? inTop / withView : null };
}

// aggregate only: nothing here identifies a single trade
function summarise(offers, flips, records, views) {
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const buys = offers.filter((o) => o.buy), R = runsIndex(records);
  const matched = buys.map((o) => ({ o, run: R.at(o.start) })).filter((x) => x.run);
  const linked = matched.map((x) => ({ o: x.o, r: x.run.get(String(x.o.id)) })).filter((x) => x.r);
  const ranked = linked.filter((x) => x.r.sample !== "excluded");
  const fl = flips.map((f) => { const run = R.at(f.bought); return { f, r: run && run.get(String(f.id)) }; }), withRec = fl.filter((x) => x.r);
  const cost = sum(flips, (f) => f.qty * f.buy), profit = sum(flips, (f) => f.profit);
  return {
    offers: offers.length, buyOffers: buys.length, sellOffers: offers.length - buys.length,
    flips: flips.length, units: sum(flips, (f) => f.qty), cost, profit, roi: cost ? profit / cost : null,
    winning: flips.length ? flips.filter((f) => f.profit > 0).length / flips.length : null,
    // shares of the buys placed while the screener was logging (buysMatched); buysUnmatched had no run in the 30 minutes before
    buysMatched: matched.length, buysUnmatched: buys.length - matched.length,
    buysOnRanked: matched.length ? ranked.length / matched.length : null,
    buysInPool: matched.length ? ranked.filter((x) => x.r.rank && x.r.rank <= POOL).length / matched.length : null,
    ...(views ? Object.assign({ views: views.length }, viewsMatch(buys, views)) : {}),
    predictedMargin: withRec.length ? sum(withRec, (x) => (x.r.margin || 0) * x.f.qty) / sum(withRec, (x) => x.f.qty) : null,
    realisedMargin: withRec.length ? sum(withRec, (x) => x.f.profit) / sum(withRec, (x) => x.f.qty) : null,
    buyVsScreener: linked.length ? sum(linked, (x) => x.o.price / x.r.buy - 1) / linked.length : null,
    flipsMatched: withRec.length
  };
}

// works in Node (backtest, tests) and in the page (Real trades tab), where it becomes window.Trades
const API = { offersOf, flipsOf, recordAt, runsIndex, viewsMatch, summarise, CLOSED };
if (typeof module !== "undefined" && module.exports) module.exports = API; else window.Trades = API;
})();
