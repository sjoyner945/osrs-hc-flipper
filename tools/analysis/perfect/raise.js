// DROPPED 30 Dec 2026: its gain comes from a flaw in the replay, not the rule (see README.md, third round). Kept for the record only.
// "Raise a listing while it's selling" (30 Dec 2026): if part of a listing has sold in the last hour and the screener's list price is now 2% or
// more above it (and at least the usual smallest step), re-list the rest at the screener's price. The live rules leave a selling listing alone.
// Frozen on 30 Dec: chosen on days to 29 Dec, so only days from 30 Dec are a fair test. Don't change UP or the rule; a new idea gets a new script.
// Usage: node --max-old-space-size=5000 raise.js <data dir> <work dir> [first day, default 2026-12-07]   after build.js and prep.js (README.md)
//        SHARE=0.5 for half the trading
"use strict";
const fs = require("fs"), zlib = require("zlib"), path = require("path"), T = require("../../trades.js"), UP = 0.02;
// the rule sits on top of the live advice, here only: nothing the page uses changes
const advise = T.adviseOffer, step = (p) => (p < 100 ? 1 : Math.max(2, 0.005 * p));
T.adviseOffer = function (of, r, now, alt, net, rule) {
  const a = advise(of, r, now, alt, net, rule);
  if (!rule || !rule.raiseSelling || of.buy || a.act !== "keep" || !r || !(r.sell > 0)) return a;
  if (!(of.qty > 0 && now - of.at < 3600)) return a;
  return r.sell - of.price >= Math.max(step(of.price), rule.raiseSelling * of.price) ? { act: "raise", price: r.sell } : a;
};
const S = require("../../sim.js");
const [D, W, FROM] = process.argv.slice(2), SHARE = +(process.env.SHARE || 1), su = JSON.parse(fs.readFileSync(path.join(W, "setup.json"))), A = Object.keys(su.chk);
const st = Date.parse((FROM || "2026-12-07") + "T00:00:00Z") / 1000, gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const five = {}; for (const f of fs.readdirSync(path.join(D, "archive")).sort()) if (f.startsWith("five-hc-")) Object.assign(five, gz(path.join(D, "archive", f)));
const blocks = Object.keys(five).map(Number).sort((a, b) => a - b).filter((t) => t >= st).map((t) => ({ t, d: five[t] }));
const runs = [];
for (const line of fs.readFileSync(path.join(W, "quotes.jsonl"), "utf8").split("\n")) { if (!line) continue; const c = JSON.parse(line); if (c.t < st) continue;
  runs.push({ a: c.a, ts: c.t, recs: new Map(c.items.map((x) => [x[0], { ts: c.t, kind: "item", sample: x[1] ? "top" : "excluded", ids: [x[0]], Q: x[4], buy: x[2], list: x[3], mkt: x[8], mktHi: x[9], p4h: x[7], score: x[5], failedChecks: x[6] || [] }])) }); }
const money = (a) => (t) => su.bud[a][Math.max(0, Math.min(su.bud[a].length - 1, Math.floor((t - su.D0) / 86400)))] * 1e6;
// the same eight versions as mix.js: three amounts of money, then five with a different 15% of the check-ins missed
const skip = (t, n) => { let x = (t * 2654435761 + n * 40503) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 2 ** 32 <= 0.15; };
const PATHS = [[0.8, 0], [1, 0], [1.2, 0], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5]];
const play = (extra) => PATHS.map(([m, n]) => { const by = {}; let t = 0; for (const r of S.simulateAccounts(runs, blocks, A.map((a) => ({ cash: 0, share: SHARE, raiseRule: Object.assign({}, T.ruleFor("hc"), extra), budAt: (x) => money(a)(x) * m, mine: (r) => r.a === a && !(n && skip(r.ts, n)) })))) for (const d in r.byDay) { by[d] = (by[d] || 0) + r.byDay[d]; t += r.byDay[d]; } return { t, by }; });
const live = play({}), up = play({ raiseSelling: UP }), avg = (g, f) => g.reduce((s, x) => s + f(x), 0) / g.length / 1e6;
const days = [...new Set([...live, ...up].flatMap((x) => Object.keys(x.by)))].sort(), at = (g, d) => avg(g, (x) => x.by[d] || 0);
for (const d of days) console.log(d, "live", at(live, d).toFixed(2), "raise", at(up, d).toFixed(2));
const l = avg(live, (x) => x.t), m = avg(up, (x) => x.t); console.log("average live " + l.toFixed(2) + "m, raise " + m.toFixed(2) + "m (" + (100 * (m / l - 1)).toFixed(1) + "%), ahead in " + up.filter((x, i) => x.t > live[i].t).length + " of 8, on " + days.filter((d) => at(up, d) > at(live, d)).length + " of " + days.length + " days");
