#!/usr/bin/env node
/* Dec 11 (Sam): overnight test. At 22:00 London with 10m and 8 free slots, place the screener's picks for each "Next
   check in" setting (the page's options: 30 min to Overnight 10h; max fill = max(4h, check gap), as on the page), let the
   buys fill from the real five-minute trades until 06:00 (all of the trading at or below our bid, as on the page), then
   at 06:00 cancel what hasn't filled and sell what was bought:
     instant: straight away to buyers, at the 06:00 buyers' price (the first five-minute low price from 06:00);
     listed:  listed at the screener's list price at 06:00 (a fresh replay), sold as buyers pay it until 08:00, the rest
              to buyers at 08:00.
   Hardcore, no tax. Prints per night and setting: picks, bought, proceeds and profit. Item names stay out of the repo's
   outputs (this prints to the console only).
   Usage: node tools/analysis/overnight.js <data-dir> [nights: 2026-12-08 ...] */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js"), CONFIG = require("../backtest-config.json");
const dir = process.argv[2], ctx = R.load(dir, "hc");
const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
const name = (id) => (ctx.meta.map[id] && ctx.meta.map[id].n) || id;
const GAPS = [0.5, 1, 2, 4, 8, 10];
const nights = process.argv.slice(3).length ? process.argv.slice(3) : ["2026-12-08", "2026-12-09", "2026-12-10"];
const plan = (t, checkH) => { const snap = R.snapAt(ctx, t); const s = Object.assign({}, CONFIG.settings.hc, { cash: 10e6, slots: 8, checkH, maxFill: Math.max(4, checkH), now: snap.now });
  const E = Core.engine(snap, s), rows = E.analyse(); return { picks: E.makePlan().picks.filter((p) => !p.kind), rows }; };
const firstLow = (id, t0, t1) => { for (const b of blocks) { if (b.t < t0) continue; if (b.t >= t1) break; const x = b.d[id]; if (x && x[0] != null && x[1]) return x[0]; } return null; };
const lastLow = (id, t) => { let p = null; for (const b of blocks) { if (b.t >= t) break; const x = b.d[id]; if (x && x[0] != null && x[1]) p = x[0]; } return p; };
const out = [];
for (const day of nights) {
  const t0 = Date.parse(day + "T22:00:00Z") / 1000, t6 = t0 + 8 * 3600, t8 = t6 + 2 * 3600;
  if (blocks[blocks.length - 1].t < t8) { console.log(day + ": night not finished in the data"); continue; }
  const morning = new Map(plan(t6, 2).rows.map((r) => [String(r.id), r]));
  for (const g of GAPS) {
    const { picks } = plan(t0, g), res = [];
    for (const p of picks) {
      const id = String(p.id); let got = 0;
      for (const b of blocks) { if (b.t < t0) continue; if (b.t >= t6 || got >= p.Q) break; const x = b.d[id]; if (x && x[0] != null && x[1] && x[0] <= p.buy) got = Math.min(p.Q, got + x[1]); }
      const bid6 = firstLow(id, t6, t6 + 1800) || lastLow(id, t6);
      const instant = got * (bid6 || 0);
      const mr = morning.get(id), list = mr && mr.sell > 0 ? mr.sell : p.sell; let sold = 0;
      for (const b of blocks) { if (b.t < t6) continue; if (b.t >= t8 || sold >= got) break; const x = b.d[id]; if (x && x[2] != null && x[3] && x[2] >= list) sold = Math.min(got, sold + x[3]); }
      const bid8 = firstLow(id, t8, t8 + 1800) || lastLow(id, t8);
      const listed = sold * list + (got - sold) * (bid8 || 0);
      res.push({ id, item: name(id), Q: p.Q, bid: p.buy, plannedList: p.sell, cost: p.Q * p.buy, got, spent: got * p.buy, bid6, instant, list, soldListed: sold, bid8, listed,
        pInstant: instant - got * p.buy, pListed: listed - got * p.buy });
    }
    const sum = (k) => res.reduce((s, x) => s + x[k], 0);
    out.push({ night: day, gap: g, picks: res, placed: sum("cost"), spent: sum("spent"), profitInstant: sum("pInstant"), profitListed: sum("pListed") });
    console.log(day, (g < 1 ? g * 60 + "m" : g + "h").padEnd(4), "placed", (sum("cost") / 1e6).toFixed(2) + "m", "bought", (sum("spent") / 1e6).toFixed(2) + "m",
      "| sold at 6am", Math.round(sum("pInstant") / 1e3) + "k", "| listed at 6am", Math.round(sum("pListed") / 1e3) + "k");
  }
}
require("fs").writeFileSync("/home/claude/overnight.json", JSON.stringify(out, null, 1));
