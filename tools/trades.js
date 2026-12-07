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

// aggregate only: nothing here identifies a single trade
function summarise(offers, flips, records) {
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const buys = offers.filter((o) => o.buy);
  const linked = buys.map((o) => ({ o, r: recordAt(records, o.id, o.start) })).filter((x) => x.r && x.o.start - x.r.ts < 3600);
  const fl = flips.map((f) => ({ f, r: recordAt(records, f.id, f.bought) })), withRec = fl.filter((x) => x.r && x.f.bought - x.r.ts < 3600);
  const cost = sum(flips, (f) => f.qty * f.buy), profit = sum(flips, (f) => f.profit);
  return {
    offers: offers.length, buyOffers: buys.length, sellOffers: offers.length - buys.length,
    flips: flips.length, units: sum(flips, (f) => f.qty), cost, profit, roi: cost ? profit / cost : null,
    winning: flips.length ? flips.filter((f) => f.profit > 0).length / flips.length : null,
    buysOnRanked: buys.length ? linked.filter((x) => x.r.sample !== "excluded").length / buys.length : null,
    buysOnPicks: buys.length ? linked.filter((x) => x.r.picked).length / buys.length : null,
    // where the screener had a record: its predicted margin per item vs the realised one, and its prices vs Edd's
    predictedMargin: withRec.length ? sum(withRec, (x) => (x.r.margin || 0) * x.f.qty) / sum(withRec, (x) => x.f.qty) : null,
    realisedMargin: withRec.length ? sum(withRec, (x) => x.f.profit) / sum(withRec, (x) => x.f.qty) : null,
    buyVsScreener: linked.length ? sum(linked, (x) => x.o.price / x.r.buy - 1) / linked.length : null,
    flipsMatched: withRec.length
  };
}

// works in Node (backtest, tests) and in the page (Real trades tab), where it becomes window.Trades
const API = { offersOf, flipsOf, recordAt, summarise, CLOSED };
if (typeof module !== "undefined" && module.exports) module.exports = API; else window.Trades = API;
})();
