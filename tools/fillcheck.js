/* Test 2 (spec v2): does the backtest's fill rule match Edd's real buys?

   The backtest assumes a buy offer gets `share` (30%) of the instant-sell volume traded at or below its price, block by
   block from when it is placed. For each of Edd's buy offers this replays that rule over the archived five-minute blocks,
   at his price and quantity from his start time, and compares it with what really happened:
     - completed buys: hours to fill, real vs predicted (median of predicted ÷ real, on a log scale);
     - every buy with a known price: units bought over the offer's life, real vs predicted;
     - the share that would make the rule match his completed buys (implied share).
   Each GE offer has one price, so a raised bid is a new offer and is compared on its own. Buys whose first fill came
   within five minutes of placing them most likely took sellers' existing offers (instant buys); they are counted
   apart and the rule is judged on the waiting buys only.

   Offers with no fills at all carry no price in the Flipping Utilities file, so they can't be replayed: they are counted
   but left out, which flatters real fill speed a little. Only totals are returned: no item ids or names. */
(function () {
const H = 3600, BLOCK = 300, MAX_H = 24;

// every buy offer with its fill path: [{ t, qty }] from each update, oldest first
function buyPaths(file) {
  const by = new Map();
  for (const tr of (file && file.trades) || []) for (const o of (tr.h && tr.h.sO) || []) {
    if (!o || !o.uuid || !o.b) continue;
    const t = Math.round((o.t || 0) / 1000), start = Math.round((o.tradeStartedAt || o.t || 0) / 1000);
    let x = by.get(o.uuid);
    if (!x) by.set(o.uuid, x = { id: String(o.id), asked: o.tQIT || 0, start, price: 0, updates: [], state: "" });
    x.start = Math.min(x.start, start); x.asked = Math.max(x.asked, o.tQIT || 0);
    x.updates.push({ t, qty: o.cQIT || 0, st: o.st || "", p: o.p || 0 });
  }
  const out = [];
  for (const x of by.values()) {
    x.updates.sort((a, b) => a.t - b.t || a.qty - b.qty);
    const last = x.updates[x.updates.length - 1];
    x.state = last.st; x.qty = Math.max(...x.updates.map((u) => u.qty));
    x.price = (x.updates.filter((u) => u.p > 0).pop() || {}).p || 0;
    const done = x.updates.find((u) => u.qty >= x.asked && x.asked > 0);
    x.doneAt = done ? done.t : null;
    x.end = x.doneAt || last.t;
    x.closed = /^(BOUGHT|CANCELLED_BUY)$/.test(x.state);
    out.push(x);
  }
  return out.sort((a, b) => a.start - b.start);
}

// blocks: [{ t, d: { id: [avgLow, lowVol, avgHigh, highVol] } }] sorted by t. Units the rule buys by each block's end.
function replay(path, blocks, share, until) {
  let got = 0; const steps = [];
  for (const b of blocks) {
    if (b.t < path.start) continue;
    if (b.t >= until) break;
    const x = b.d[path.id];
    if (x && x[0] != null && x[0] <= path.price && x[1]) { got = Math.min(path.asked, got + share * x[1]); steps.push({ t: b.t + BLOCK, got }); }
    if (got >= path.asked) break;
  }
  return { got, steps };
}
const timeToFill = (path, blocks, share) => {
  const r = replay(path, blocks, share, path.start + MAX_H * H), hit = r.steps.find((s) => s.got >= path.asked);
  return hit ? (hit.t - path.start) / H : null;   // null: not filled within 24h
};
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/* paths from buyPaths; blocks as above (must cover the offers' lives); share e.g. 0.3. Returns totals only. */
function fillCheck(paths, blocks, share) {
  if (!blocks.length) return null;
  const first = blocks[0].t, lastT = blocks[blocks.length - 1].t + BLOCK;
  const inRange = paths.filter((p) => p.start >= first && p.end <= lastT);
  const priced = inRange.filter((p) => p.price > 0 && p.asked > 0);
  // instant buys: the first fill came within one block of placing the offer, so it most likely took sellers' existing
  // offers (bought at or above their price) rather than waiting at a bid. The rule describes waiting bids only.
  const firstFill = (p) => { const u = p.updates.find((x) => x.qty > 0); return u ? u.t - p.start : null; };
  const instant = priced.filter((p) => { const f = firstFill(p); return f != null && f <= BLOCK; });
  const waiting = priced.filter((p) => !instant.includes(p));
  const doneAll = priced.filter((p) => p.doneAt != null && p.doneAt >= p.start);
  const done = waiting.filter((p) => p.doneAt != null && p.doneAt > p.start);
  // completed buys: hours to fill, real vs the rule at this share
  const pairs = (s) => done.map((p) => ({ real: (p.doneAt - p.start) / H, pred: timeToFill(p, blocks, s) }));
  const ratio = (s) => { const pr = pairs(s), logs = pr.map((x) => x.pred == null ? Math.log(MAX_H / x.real) : Math.log(Math.max(x.pred, 1 / 12) / Math.max(x.real, 1 / 12)));
    return { n: pr.length, notFilledByRule: pr.filter((x) => x.pred == null).length, medianRatio: logs.length ? Math.exp(median(logs)) : null,
      medianReal: median(pr.map((x) => x.real)), medianPred: median(pr.filter((x) => x.pred != null).map((x) => x.pred)) }; };
  const atShare = ratio(share);
  // the share at which the rule's median time matches the real one (5% steps)
  let implied = null, best = Infinity;
  for (let s = 0.05; s <= 1.0001; s += 0.05) { const r = ratio(s); if (r.medianRatio == null) continue; const d = Math.abs(Math.log(r.medianRatio)); if (d < best) { best = d; implied = Math.round(s * 100) / 100; } }
  // units over each offer's life, every priced buy (cancelled and part-filled included)
  let realUnits = 0, predUnits = 0;
  for (const p of waiting) { realUnits += p.qty; predUnits += replay(p, blocks, share, p.end).got; }
  const band = (p) => p.price < 1000 ? "under1k" : p.price < 100000 ? "1kTo100k" : "over100k", byBand = {};
  for (const p of done) { const k = band(p); (byBand[k] = byBand[k] || []).push(p); }
  const bands = {};
  for (const k in byBand) { const L = byBand[k], logs = L.map((p) => { const pr = timeToFill(p, blocks, share); return Math.log(Math.max(pr == null ? MAX_H : pr, 1 / 12) / Math.max((p.doneAt - p.start) / H, 1 / 12)); });
    bands[k] = { n: L.length, medianRatio: Math.exp(median(logs)) }; }
  const r = atShare.medianRatio;
  return {
    share, buyOffers: paths.length, inBlockRange: inRange.length, noFillsUnpriced: inRange.length - priced.length,
    instant: { offers: instant.length, share: priced.length ? instant.length / priced.length : null,
      units: instant.reduce((s_, p) => s_ + p.qty, 0), completed: instant.filter((p) => p.doneAt != null).length },
    waiting: { offers: waiting.length, completed: done.length, units: waiting.reduce((s_, p) => s_ + p.qty, 0) },
    medianHoursToFillAll: median(doneAll.map((p) => (p.doneAt - p.start) / H)),
    hoursToFill: atShare, implied, unitsOverLife: { offers: waiting.length, real: realUnits, predicted: Math.round(predUnits), ratio: realUnits ? predUnits / realUnits : null },
    byPriceBand: bands,
    // pass bar: the rule's median time within ±25% of the real one (ratio 0.75–1.25)
    pass: r == null ? null : r >= 0.75 && r <= 1.25,
    note: "medianRatio = predicted ÷ real hours to fill; below 1 means the backtest fills faster than Edd did"
  };
}

const API = { buyPaths, replay, timeToFill, fillCheck, median };
if (typeof module !== "undefined" && module.exports) module.exports = API;
else (typeof self !== "undefined" ? self : this).FillCheck = API;
})();
