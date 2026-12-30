// "Play like Edd" simulation (Dec 8). Instead of scoring each pick on its own at a fixed 4h/8h mark, this plays the
// screener the way Edd does: a check every 30 minutes through the day (none overnight, offers left in), and at each
// check it follows the Edd's offers advice (Trades.adviseOffer: raise a stalled bid, cancel and switch, lower a listing
// down the ladder), lists anything bought (Trades.adviseListing), and fills free GE slots with the screener's picks.
// Offers fill between checks from the real five-minute trades, at a share of volume (default 1: all of it, as Hardcore since Dec 11).
//
// Inputs come from the backtest data branch: the screener's state at each check is that run's records (every ranked
// item, and since Dec 8 every excluded one), and the prices are the archived five-minute blocks.
//   node tools/sim.js <data dir> [--cash 10m] [--from 2026-12-08] [--mode hc]
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const T = require("./trades.js");

const DEFAULTS = { cash: 10e6, geSlots: 8, share: 1, checkMin: 30, dayStart: 8, dayEnd: 23, tz: "Europe/London", advice: "full", maxShare: 0.25, pool: 30, grid: false, offsetMin: 0, staleMin: 45 };

// one formatter per time zone, and each hour worked out once (Dec 24: a new formatter at every check used memory outside the
// heap that wasn't given back, gigabytes over a long study; that is what killed the big factor tests)
const FMT = {}, HOURS = new Map();
const hourIn = (ts, tz) => { const key = tz + Math.floor(ts / 900); let h = HOURS.get(key); if (h == null) {
  const f = FMT[tz] || (FMT[tz] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", hourCycle: "h23" })); HOURS.set(key, h = +f.format(new Date(ts * 1000))); } return h; };
const daytime = (ts, o) => { const h = hourIn(ts, o.tz); return o.dayStart <= o.dayEnd ? h >= o.dayStart && h < o.dayEnd : h >= o.dayStart || h < o.dayEnd; };

// the screener's view of an item at a check, in the shape adviseOffer expects (core.js engine row)
function rOf(rec) {
  if (!rec) return null;
  return { ok: rec.sample !== "excluded", buy: rec.buy, sell: rec.list, curHi: rec.mktHi, curLo: rec.mkt, p4h: rec.p4h || 0,
    failed: rec.failedChecks || [], why: rec.failedChecks && rec.failedChecks.length ? ["fails check " + rec.failedChecks.join(", ")] : [] };
}

// runs: [{ ts, recs: Map(id -> record) }] sorted by ts; blocks: [{ t, d: { id: [lo, loVol, hi, hiVol] } }] sorted by t;
// score(rec): the ranking score (default: the score logged with the record)
// Dec 24 (two accounts): the game is a generator that pauses after every check, so simulateAccounts can play accounts side
// by side; simulate plays one account straight through, as before. o.locked(id): items to leave out of the picks (another
// account has them); o.expose gets ids(), the items this account has in offers or in hand
function simulate(runs, blocks, opts) { const g = game(runs, blocks, opts); for (;;) { const x = g.next(); if (x.done) return x.value; } }
function* game(runs, blocks, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {}), score = o.score || ((r) => r.score);
  // Dec 10: the GE tax on sales (main game; replay runs carry it as run.net, Hardcore's is none). Before this, main-game
  // simulations counted sales before tax, so their profits were too high
  const net = o.net || ((runs.find((r) => r && r.net) || {}).net) || ((p) => p);
  const st = { cash: o.cash, offers: [], holds: new Map(), flips: [], n: 0, counts: { checks: 0, buys: 0, lists: 0, raise: 0, switch: 0, cancel: 0, lower: 0 }, inMarket: [] };
  if (o.expose) o.expose.ids = () => new Set([...st.offers.map((x) => String(x.id)), ...[...st.holds.keys()].map(String)]);
  const hold = (id, lot) => { if (lot.qty > 1e-9) (st.holds.get(id) || st.holds.set(id, []).get(id)).push(lot); };
  // a listing's sales so far become flips (matched first-in-first-out to its lots) when it ends or is re-listed
  const closeSell = (of, keepRest) => {
    for (const l of of.lots) if (l.sold > 1e-9) st.flips.push({ id: of.id, qty: l.sold, buy: l.price, sell: of.price, at: of.at, profit: l.sold * (net(of.price, of.id) - l.price) });
    const rest = of.lots.map((l) => ({ qty: l.qty - l.sold, price: l.price, at: l.at, sold: 0 })).filter((l) => l.qty > 1e-9);
    if (!keepRest) for (const l of rest) hold(of.id, { qty: l.qty, price: l.price, at: l.at });
    return rest;
  };
  const fill = (b) => {
    for (const of of st.offers) {
      const x = b.d[of.id]; if (!x) continue;
      if (of.buy) {
        if (x[0] == null || !x[1] || x[0] > of.price) continue;
        const n = Math.min(of.asked - of.qty, o.share * x[1]); if (n <= 1e-9) continue;
        of.qty += n; st.cash -= n * of.price; of.at = b.t;
        if (o.fillLog) o.fillLog.push({ t: b.t, id: of.id, buy: true, n, price: of.price });
      } else {
        if (x[2] == null || !x[3] || x[2] < of.price) continue;
        let n = Math.min(of.asked - of.qty, o.share * x[3]); if (n <= 1e-9) continue;
        of.qty += n; st.cash += n * net(of.price, of.id); of.at = b.t;
        if (o.fillLog) o.fillLog.push({ t: b.t, id: of.id, buy: false, n, price: of.price });   // Dec 10: every fill, for the walkthrough's charts
        for (const l of of.lots) { const k = Math.min(n, l.qty - l.sold); l.sold += k; n -= k; if (n <= 1e-9) break; }
      }
    }
  };
  // Dec 10 test: the median sellers' price over the 4 hours before t (5-minute blocks that traded), for o.raiseRule.cap
  const lo4 = (id, t) => { const xs = []; for (let i = blocks.length - 1; i >= 0; i--) { const b = blocks[i]; if (b.t >= t) continue; if (b.t < t - 4 * 3600) break;
    const x = b.d[id]; if (x && x[0] != null && x[1]) xs.push(x[0]); } if (!xs.length) return null; xs.sort((a, b) => a - b); return xs[xs.length >> 1]; };
  // Dec 10 (Sam): an optional step-by-step record of every check, for the visual walkthrough (o.trace = [])
  const tr = o.trace, acts = [];
  const act = (x) => { if (tr) acts.push(x); };
  const offersNow = () => st.offers.map((x) => ({ id: x.id, buy: x.buy, price: x.price, asked: x.asked, qty: x.qty, start: x.start }));
  const check = (run) => {
    const now = run.ts, rec = (id) => run.recs.get(String(id)), day = o.mine ? true : daytime(now, o);
    st.counts.checks++;
    // Dec 30 (perfect-play base case): o.budAt(t) = the money the account really had then; coins are topped up or taken out to match
    if (o.budAt) { const held = (ls) => ls.reduce((y, l) => y + (l.qty - (l.sold || 0)) * l.price, 0);
      const wealth = st.cash + st.offers.reduce((x, f) => x + (f.buy ? f.qty * f.price : held(f.lots)), 0) + [...st.holds.values()].reduce((x, ls) => x + held(ls), 0);
      o.cash = o.budAt(now); st.cash = Math.max(0, st.cash + o.cash - wealth); }
    const before = tr ? offersNow() : null, flipsBefore = st.flips.length; acts.length = 0;
    // 1. finished offers: bought stock is collected, finished listings become flips
    st.offers = st.offers.filter((of) => {
      if (of.qty < of.asked - 1e-6) return true;
      if (of.buy) { hold(of.id, { qty: of.qty, price: of.price, at: of.at }); act({ do: "collect", id: of.id, qty: of.qty, price: of.price }); }
      else { const n0 = st.flips.length; closeSell(of, false); act({ do: "sold", id: of.id, qty: of.qty, price: of.price, profit: st.flips.slice(n0).reduce((s_, f) => s_ + f.profit, 0) }); }
      return false;
    });
    // free picks for switches: the picker's choices in items with no offer or stock (computed before slots are used)
    const busy = new Set([...st.offers.map((x) => x.id), ...st.holds.keys()]);
    const ranked = [...run.recs.values()].filter((r) => r.kind === "item" && r.sample !== "excluded" && r.buy > 0 && r.Q >= 1 && !(o.locked && o.locked(String(r.ids[0]))));
    // Dec 12 (Sam, main game cash): o.pickPool(ranked, run) can choose the candidates instead (tools/analysis/main-deploy.js)
    const pool = o.pickPool ? o.pickPool(ranked.slice(), run) : ranked.sort((a, b) => score(b) - score(a)).slice(0, o.pool).sort((a, b) => (b.p4h || 0) - (a.p4h || 0));
    const free = pool.filter((r) => !busy.has(String(r.ids[0]))).map((r) => ({ id: String(r.ids[0]), name: String(r.ids[0]), p4h: r.p4h || 0 }));
    // 2. the advice on each open offer
    if (o.advice !== "none") {
      let fi = 0;
      for (const of of st.offers.slice()) {
        if (of.buy && o.advice !== "full" && o.advice !== "noswitch") continue;   // advice: full | noswitch (raises and cuts) | ladder (cuts only) | none
        const ro = rOf(rec(of.id)); if (ro && o.raiseRule) ro.lo4 = lo4(of.id, now);
        let a = T.adviseOffer(of, ro, now, free[fi] || null, net, o.raiseRule);
        // test (o.hold, Dec 16, Sam, Atlatl dart 15 Dec: "If no trades, I don't think it makes sense to raise"): a stuck
        // bid is raised or switched only if sellers traded just above it since it went in (within 3%: our bid was
        // skipped); no sellers, or only odd trades further away, and the bid holds
        if (o.hold && of.buy && (a.act === "raise" || a.act === "switch" || a.act === "cancel")) {
          let skipped = false;
          for (let i = blocks.length - 1; i >= 0; i--) { const b = blocks[i]; if (b.t >= now) continue; if (b.t < of.start) break;
            const x = b.d[of.id]; if (x && x[1] && x[0] > of.price && x[0] <= of.price * 1.03) { skipped = true; break; } }
          if (!skipped) a = { act: "hold" };
        }
        if (a.alt) fi++;
        if (of.buy && a.act === "raise" && a.price && a.price > of.price) {
          // a changed offer is a new one: what was bought is collected, the rest re-placed at the new price
          hold(of.id, { qty: of.qty, price: of.price, at: of.at }); st.counts.raise++;
          act({ do: "raise", id: of.id, from: of.price, to: a.price, bought: of.qty, left: of.asked - of.qty, why: a.text || "" });
          Object.assign(of, { asked: of.asked - of.qty, qty: 0, price: a.price, start: now, at: now });
        } else if (of.buy && (a.act === "switch" || a.act === "cancel") && o.advice === "full") {
          hold(of.id, { qty: of.qty, price: of.price, at: of.at }); st.counts[a.act]++;
          act({ do: a.act, id: of.id, bought: of.qty, price: of.price, why: a.text || "" });
          st.offers.splice(st.offers.indexOf(of), 1);
        } else if (!of.buy && (a.act === "lower" || a.act === "raise") && a.price !== of.price) {
          const n0 = st.flips.length, rest = closeSell(of, true); st.counts[a.act === "lower" ? "lower" : "relistUp"] = (st.counts[a.act === "lower" ? "lower" : "relistUp"] || 0) + 1;
          act({ do: "relist", id: of.id, from: of.price, to: a.price, soldSoFar: of.qty, profit: st.flips.slice(n0).reduce((s_, f) => s_ + f.profit, 0), why: a.text || "" });
          Object.assign(of, { lots: rest, asked: rest.reduce((s, l) => s + l.qty, 0), qty: 0, price: a.price, start: now, at: now });
        }
      }
      st.offers = st.offers.filter((x) => x.asked > 1e-9);
    }
    // 3. list what's held (one listing per item), at the screener's list price, or the average cost when it has none
    for (const [id, lots] of [...st.holds]) {
      if (st.offers.length >= o.geSlots) break;
      const qty = lots.reduce((s, l) => s + l.qty, 0); if (qty <= 1e-9) { st.holds.delete(id); continue; }
      const cost = lots.reduce((s, l) => s + l.qty * l.price, 0) / qty, a = T.adviseListing({ id, qty, cost }, rOf(rec(id)), now, net);
      act({ do: "list", id, qty, price: a.price || Math.ceil(cost), cost });
      st.offers.push({ uuid: "s" + st.n++, id, buy: false, price: a.price || Math.ceil(cost), asked: qty, qty: 0, start: now, at: now,
        heldSince: Math.max(...lots.map((l) => l.at)), lots: lots.map((l) => Object.assign({ sold: 0 }, l)) });
      st.holds.delete(id); st.counts.lists++;
    }
    // 4. free GE slots: the picks, during the day only (overnight, offers are left as they are). Dec 13 (Sam's testing
    // plan): from o.buyUntil (unix s) no new buys, and open bids are cancelled (what they bought is kept and listed), so a
    // day's stock can be sold on past its end instead of being valued at the sellers' price at midnight
    if (o.buyUntil != null && now >= o.buyUntil) {
      for (const of of st.offers.filter((x) => x.buy)) { hold(of.id, { qty: of.qty, price: of.price, at: of.at }); st.counts.cancel++; act({ do: "cancel", id: of.id, bought: of.qty, price: of.price, why: "day over" }); }
      st.offers = st.offers.filter((x) => !x.buy);
      for (const [id, lots] of [...st.holds]) {   // list what that freed up
        if (st.offers.length >= o.geSlots) break;
        const qty = lots.reduce((s, l) => s + l.qty, 0); if (qty <= 1e-9) { st.holds.delete(id); continue; }
        const cost = lots.reduce((s, l) => s + l.qty * l.price, 0) / qty, a = T.adviseListing({ id, qty, cost }, rOf(rec(id)), now, net);
        st.offers.push({ uuid: "s" + st.n++, id, buy: false, price: a.price || Math.ceil(cost), asked: qty, qty: 0, start: now, at: now,
          heldSince: Math.max(...lots.map((l) => l.at)), lots: lots.map((l) => Object.assign({ sold: 0 }, l)) });
        st.holds.delete(id); st.counts.lists++;
      }
    } else if (day) {
      const busy2 = new Set([...st.offers.map((x) => x.id), ...st.holds.keys()]);
      const committed = () => st.offers.reduce((s, x) => s + (x.buy ? (x.asked - x.qty) * x.price : 0), 0);
      for (const r of pool) {
        const id = String(r.ids[0]); if (busy2.has(id) || st.offers.length >= o.geSlots) continue;
        const freeCash = st.cash - committed(), slotsLeft = o.geSlots - st.offers.length;
        const budget = Math.min(freeCash / slotsLeft, o.cash * o.maxShare), qty = Math.min(r.Q, Math.floor(budget / r.buy));
        if (qty < 1) continue;
        st.offers.push({ uuid: "b" + st.n++, id, buy: true, price: r.buy, asked: qty, qty: 0, start: now, at: now, p4h: r.p4h || 0 });
        act({ do: "buy", id, qty, price: r.buy, list: r.list, p4h: r.p4h });
        busy2.add(id); st.counts.buys++;
      }
    }
    st.inMarket.push(1 - Math.max(0, st.cash - st.offers.reduce((s, x) => s + (x.buy ? (x.asked - x.qty) * x.price : 0), 0)) / o.cash);
    if (tr) tr.push({ t: now, before, acts: acts.slice(), after: offersNow(), holds: [...st.holds].map(([id, ls]) => ({ id, qty: ls.reduce((a, l) => a + l.qty, 0) })),
      cash: st.cash, realised: st.flips.reduce((a, f) => a + f.profit, 0), newProfit: st.flips.slice(flipsBefore).reduce((a, f) => a + f.profit, 0) });
  };
  // walk the timeline: blocks fill offers; a check runs on the run at or after each 30-minute mark (daytime only;
  // overnight there are no checks at all)
  let bi = 0, lastCheck = -Infinity, lastRun = null;
  if (o.grid) {
    // spec v2 test 1 (Dec 9): checks on a fixed timetable, every checkMin minutes from dayStart (London) plus offsetMin,
    // daytime only. Each check sees the screener as of the latest run at or before it (at most staleMin old; runs are
    // logged about every 25 minutes, so a 15-minute check often sees the same run twice).
    const times = checkTimes(blocks.length ? blocks[0].t : 0, blocks.length ? blocks[blocks.length - 1].t + 300 : 0, o);
    let ri = -1;
    for (const t of times) {
      while (bi < blocks.length && blocks[bi].t < t) fill(blocks[bi++]);
      while (ri + 1 < runs.length && runs[ri + 1].ts <= t) ri++;
      if (ri < 0 || t - runs[ri].ts > o.staleMin * 60) continue;
      lastRun = runs[ri]; check(Object.assign({}, runs[ri], { ts: t })); yield;
    }
  } else for (const run of runs) {
    while (bi < blocks.length && blocks[bi].t < run.ts) fill(blocks[bi++]);
    if (bi >= blocks.length) break;
    lastRun = run;
    if (o.mine ? o.mine(run) : daytime(run.ts, o) && run.ts - lastCheck >= o.checkMin * 60 - 120) { check(run); lastCheck = run.ts; }   // o.mine(run): checks at given runs only (real check-ins)
    yield;
  }
  while (bi < blocks.length) fill(blocks[bi++]);
  // the end: value stock still held, listed or bought in open offers at sellers' price (the worst case) and at buyers' price
  const val = (id, q, cost, side) => { const r = lastRun && lastRun.recs.get(String(id)); const p = r ? (side === "lo" ? r.mkt : r.mktHi) : null; return q * (p ? net(p, id) : cost); };
  let lo = 0, hi = 0;
  for (const [id, lots] of st.holds) for (const l of lots) { lo += val(id, l.qty, l.price, "lo"); hi += val(id, l.qty, l.price, "hi"); }
  for (const of of st.offers) {
    if (of.buy) { lo += val(of.id, of.qty, of.price, "lo"); hi += val(of.id, of.qty, of.price, "hi"); }
    else for (const l of of.lots) { const q = l.qty - l.sold; lo += val(of.id, q, l.price, "lo"); hi += val(of.id, q, l.price, "hi"); }
    if (!of.buy) for (const l of of.lots) if (l.sold > 1e-9) st.flips.push({ id: of.id, qty: l.sold, buy: l.price, sell: of.price, at: of.at, profit: l.sold * (net(of.price, of.id) - l.price), open: true });
  }
  const realised = st.flips.reduce((s, f) => s + f.profit, 0), cost = st.flips.reduce((s, f) => s + f.qty * f.buy, 0);
  const won = st.flips.filter((f) => f.profit > 0).length, byDay = {};
  for (const f of st.flips) { const d = new Date(f.at * 1000).toISOString().slice(0, 10); byDay[d] = (byDay[d] || 0) + f.profit; }
  return { from: runs.length ? runs[0].ts : null, to: blocks.length ? blocks[blocks.length - 1].t + 300 : null, cash: o.cash,
    realised, roi: cost ? realised / cost : null, flips: st.flips.length, winRate: st.flips.length ? won / st.flips.length : null,
    endWorst: st.cash + lo - o.cash, endBest: st.cash + hi - o.cash, heldAtEnd: lo, inMarket: st.inMarket.length ? st.inMarket.reduce((a, b) => a + b, 0) / st.inMarket.length : 0,
    counts: st.counts, openAtEnd: st.offers.length, byDay, ...(o.fillLog ? { flipList: st.flips } : {}) };
}

// Dec 24: several accounts on the same runs and prices, checked in turn, never the same item (a pick is left out while
// another account has it in an offer or in hand, as the page's plans do). optsList: one options object per account
function simulateAccounts(runs, blocks, optsList) {
  const seen = optsList.map(() => ({ ids: () => new Set() })), res = new Array(optsList.length), held = seen.map(() => new Set());
  const games = optsList.map((o, i) => game(runs, blocks, Object.assign({}, o, { expose: seen[i], locked: (id) => held.some((h, j) => j !== i && h.has(id)) })));
  let open = games.length;
  while (open) for (let i = 0; i < games.length; i++) { if (!games[i]) continue;
    const x = games[i].next(); held[i] = seen[i].ids();
    if (x.done) { res[i] = x.value; games[i] = null; open--; } }
  return res;
}

// check times on a fixed timetable: from dayStart (London) + offsetMin, every checkMin minutes, within the day only
function checkTimes(from, to, o) {
  const out = [], step = o.checkMin * 60;
  for (let d = Math.floor(from / 86400) * 86400 - 86400; d < to; d += 86400) {
    // the London clock's dayStart on this UTC day (GMT in winter; BST handled by testing both offsets)
    let start = null;
    for (const off of [0, -3600]) { const t = d + o.dayStart * 3600 + off; if (hourIn(t, o.tz) === o.dayStart && new Date(t * 1000).getUTCMinutes() === 0) { start = t; break; } }
    if (start == null) continue;
    const end = start + ((o.dayEnd - o.dayStart + 24) % 24 || 24) * 3600;
    for (let t = start + (o.offsetMin || 0) * 60; t < end; t += step) if (t >= from && t < to) out.push(t);
  }
  return out;
}

// the ways of playing compared in each run's summary
const VARIANTS = [["advice, every 30m", { advice: "full" }], ["raises and cuts, no switch", { advice: "noswitch" }], ["listing cuts only", { advice: "ladder" }],
  ["no changes", { advice: "none" }], ["advice, every 60m", { advice: "full", checkMin: 60 }], ["advice, round the clock", { advice: "full", dayStart: 0, dayEnd: 24 }]];

// ---------- loading the data branch ----------
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const lines = (f) => zlib.gunzipSync(fs.readFileSync(f)).toString().split("\n").filter(Boolean).map((l) => JSON.parse(l));
function load(dir, mode, fromTs) {
  const five = {};
  const arch = path.join(dir, "archive");
  if (fs.existsSync(arch)) for (const f of fs.readdirSync(arch)) if (f.startsWith("five-" + mode + "-")) Object.assign(five, gz(path.join(arch, f)));
  const cf = path.join(dir, "cache", "blocks-" + mode + ".json.gz"); if (fs.existsSync(cf)) Object.assign(five, gz(cf).five);
  const blocks = Object.keys(five).map(Number).filter((t) => t >= (fromTs || 0)).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
  const byTs = new Map(), t0 = blocks.length ? blocks[0].t : Infinity;
  const rd = path.join(dir, "records");
  for (const f of fs.readdirSync(rd).filter((f) => f.endsWith("-" + mode + ".jsonl.gz")).sort())
    for (const r of lines(path.join(rd, f))) { if (r.ts < t0 || r.kind !== "item") continue;
      let m = byTs.get(r.ts); if (!m) byTs.set(r.ts, m = new Map()); m.set(String(r.ids[0]), r); }
  const runs = [...byTs.keys()].sort((a, b) => a - b).map((ts) => ({ ts, recs: byTs.get(ts) }));
  return { runs, blocks };
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
  const amount = (s) => { const m = String(s).match(/^([\d.]+)\s*([km]?)$/i); return m ? +m[1] * (m[2].toLowerCase() === "m" ? 1e6 : m[2].toLowerCase() === "k" ? 1e3 : 1) : +s; };
  const mode = opt("mode", "hc"), from = opt("from", null), cash = amount(opt("cash", "10m"));
  const { runs, blocks } = load(dir, mode, from ? Date.parse(from + "T00:00:00Z") / 1000 : 0);
  const k = (x) => (x >= 0 ? "+" : "") + Math.round(x / 1e3).toLocaleString("en-GB") + "k";
  const show = (label, r) => console.log(label.padEnd(24), "realised", k(r.realised).padStart(7), "| end worst", k(r.endWorst).padStart(7), "best", k(r.endBest).padStart(7),
    "| flips", String(r.flips).padStart(3), "won", r.winRate == null ? "–" : Math.round(r.winRate * 100) + "%", "| cash in market", Math.round(r.inMarket * 100) + "%", "|", JSON.stringify(r.counts));
  console.log(mode, "from", new Date(blocks[0].t * 1000).toISOString(), "to", new Date((blocks[blocks.length - 1].t + 300) * 1000).toISOString(), "runs", runs.length, "cash", cash);
  for (const [label, o] of VARIANTS) show(label, simulate(runs, blocks, Object.assign({ cash }, o)));
}

module.exports = { simulate, simulateAccounts, load, rOf, daytime, checkTimes, DEFAULTS, VARIANTS };
