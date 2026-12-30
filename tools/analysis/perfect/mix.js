// "Score + last 24 hours" (30 Dec 2026): half the live score's place on the list, half the place by what this exact quote (bid and list price)
// would have made per slot-hour at the last 24 hours' trading; free slots filled in that order. Frozen on 30 Dec: chosen on days to
// 29 Dec, so only days from 30 Dec are a fair test. Don't change MIX or the estimate; a new idea gets a new script.
// Usage: node --max-old-space-size=5000 mix.js <data dir> <work dir> [first day, default 2026-12-09]   after build.js and prep.js (README.md)
"use strict";
const fs = require("fs"), zlib = require("zlib"), path = require("path"), S = require("../../sim.js"), T = require("../../trades.js");
const [D, W, FROM] = process.argv.slice(2), MIX = 0.5, SHARE = +(process.env.SHARE || 1), su = JSON.parse(fs.readFileSync(path.join(W, "setup.json"))), A = Object.keys(su.chk);
const st = Date.parse((FROM || "2026-12-09") + "T00:00:00Z") / 1000, gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const five = {}; for (const f of fs.readdirSync(path.join(D, "archive")).sort()) if (f.startsWith("five-hc-")) Object.assign(five, gz(path.join(D, "archive", f)));
const ts = Object.keys(five).map(Number).sort((a, b) => a - b), map = gz(path.join(D, "cache", "meta.json.gz")).map;

// gp per slot-hour per 1m of account: units an hour that sellers sold at or under the bid and buyers bought at or over the listing
function estimate(x, t, g, cash) {   // x: [id, ok, buy, list, ...]; g: hours to the next check; cash: the account's money
  const [id, , buy, list] = x; let f = 0, s = 0, n = 0;
  for (const b of win(t)) { const v = b[id]; if (!v) continue; if (v[1] || v[3]) n++; if (v[1] && v[0] <= buy) f += v[1]; if (v[3] && v[2] >= list) s += v[3]; }
  if (n < 3) return null; f /= 24; s /= 24; if (!(f > 0 && s > 0)) return 0;
  const lim = (map[id] && map[id].l) || 1e9, Q = Math.min(cash / 8 / buy, lim * (1 + Math.floor(g / 4)), f * g);
  return Q * (list - buy) / cash * 1e6 / (g + Math.max(g, Q / s));
}
let winAt = null, winB = null; const win = (t) => { if (winAt !== t) { winAt = t; winB = ts.filter((x) => x >= t - 86400 && x + 300 <= t).map((x) => five[x]); } return winB; };
// each value's place among them, 0 to 1, ties shared
const place = (v) => { const s = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), o = []; for (let i = 0; i < s.length;) { let j = i; while (j < s.length && s[j][0] === s[i][0]) j++; for (let k = i; k < j; k++) o[s[k][1]] = (i + j) / 2 / s.length; i = j; } return o; };

const runs = [];
for (const line of fs.readFileSync(path.join(W, "quotes.jsonl"), "utf8").split("\n")) { if (!line) continue; const c = JSON.parse(line); if (c.t < st) continue;
  const recs = new Map(), ok = []; for (const x of c.items) { const r = { ts: c.t, kind: "item", sample: x[1] ? "top" : "excluded", ids: [x[0]], Q: x[4], buy: x[2], list: x[3], mkt: x[8], mktHi: x[9], p4h: x[7], score: x[5], failedChecks: x[6] || [] }; recs.set(x[0], r); if (x[1]) ok.push([r, x]); }
  const s = place(ok.map(([r]) => r.score)), e = place(ok.map(([, x]) => { const v = estimate(x, c.t, c.g, c.cash); return v == null ? -1e9 : v; })); ok.forEach(([r], i) => { r.mix = MIX * e[i] + (1 - MIX) * s[i]; });
  runs.push({ a: c.a, ts: c.t, recs }); }
const blocks = ts.filter((t) => t >= st).map((t) => ({ t, d: five[t] })), money = (a) => (t) => su.bud[a][Math.max(0, Math.min(su.bud[a].length - 1, Math.floor((t - su.D0) / 86400)))] * 1e6;
// eight versions: three amounts of money, then five with a different 15% of the check-ins missed
const skip = (t, n) => { let x = (t * 2654435761 + n * 40503) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 2 ** 32 <= 0.15; };
const PATHS = [[0.8, 0], [1, 0], [1.2, 0], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5]];
const play = (o) => PATHS.map(([m, n]) => { const by = {}; let t = 0; for (const r of S.simulateAccounts(runs, blocks, A.map((a) => Object.assign({ cash: 0, share: SHARE, raiseRule: T.ruleFor("hc"), budAt: (x) => money(a)(x) * m, mine: (r) => r.a === a && !(n && skip(r.ts, n)) }, o)))) for (const d in r.byDay) { by[d] = (by[d] || 0) + r.byDay[d]; t += r.byDay[d]; } return { t, by }; });
const live = play({}), mix = play({ pickPool: (l) => l.sort((a, b) => b.mix - a.mix).slice(0, 30) }), avg = (g, f) => g.reduce((s, x) => s + f(x), 0) / g.length / 1e6;
for (const d of [...new Set([...live, ...mix].flatMap((x) => Object.keys(x.by)))].sort()) console.log(d, "live", avg(live, (x) => x.by[d] || 0).toFixed(2), "mix", avg(mix, (x) => x.by[d] || 0).toFixed(2));
const l = avg(live, (x) => x.t), m = avg(mix, (x) => x.t); console.log("average live " + l.toFixed(2) + "m, mix " + m.toFixed(2) + "m (" + (100 * (m / l - 1)).toFixed(1) + "%), ahead in " + mix.filter((x, i) => x.t > live[i].t).length + " of 8");
