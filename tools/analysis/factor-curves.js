#!/usr/bin/env node
/* Dec 16 (Sam: factor-by-factor, as a distribution of outcomes). Reads factor-table.js output. At each 5-minute moment
   every factor is turned into a 0-1 rank among that moment's items (so a busy and a quiet hour compare fairly), then
   cut into 10 bands. For each factor and band: rows, average profit per trade (gp, today's prices), share of the
   planned amount bought, share of what was bought that sold, and the same per day. A factor "holds" on a day when the
   top 3 bands beat the bottom 3 on average profit (or the reverse, for factors whose low end is the good end).
   Universe: "pass" = items passing the screener's checks, "all" = every item priced.
   Usage: node tools/analysis/factor-curves.js <table.jsonl.gz> <out.json> [pass|all] */
"use strict";
const fs = require("fs"), zlib = require("zlib"), readline = require("readline");
const [inFile, outFile, uni] = process.argv.slice(2), ONLY_PASS = (uni || "pass") === "pass";
const B = 10, agg = {}, days = new Set();
let keys = null;
(async () => {
  const rl = readline.createInterface({ input: fs.createReadStream(inFile).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const m = JSON.parse(line); keys = keys || m.keys; const K = keys.length, day = new Date(m.t * 1000).toISOString().slice(0, 10); days.add(day);
    const rows = m.rows.filter((r) => !ONLY_PASS || r[1] === 1); if (rows.length < 10) continue;
    // columns: id, ok, Q, bid, list, ...values (K), tBought, tSold, tProfit, fBid, fList, fBought, fSold, fProfit
    for (let k = 0; k < K; k++) {
      const v = rows.map((r, j) => [r[5 + k], j]).filter((x) => x[0] != null && isFinite(x[0]));
      if (v.length < 10) continue;
      v.sort((a, b) => a[0] - b[0]);
      // ties share a band (middle rank)
      let i = 0;
      while (i < v.length) { let j = i; while (j + 1 < v.length && v[j + 1][0] === v[i][0]) j++;
        const rank = ((i + j) / 2) / (v.length - 1), band = Math.min(B - 1, Math.floor(rank * B));
        for (let q = i; q <= j; q++) { const r = rows[v[q][1]], Q = r[2], tb = r[5 + K], ts_ = r[6 + K], tp = r[7 + K];
          const key = keys[k] + "|" + band, a = agg[key] || (agg[key] = { n: 0, p: 0, Q: 0, b: 0, s: 0, d: {} });
          a.n++; a.p += tp; a.Q += Q; a.b += tb; a.s += ts_;
          const dd = a.d[day] || (a.d[day] = [0, 0]); dd[0]++; dd[1] += tp; }
        i = j + 1; }
    }
  }
  const out = { universe: ONLY_PASS ? "pass" : "all", days: [...days].sort(), factors: {} };
  for (const k of keys) {
    const bands = []; for (let b = 0; b < B; b++) { const a = agg[k + "|" + b]; bands.push(a ? { n: a.n, avg: Math.round(a.p / a.n), bought: +(a.b / a.Q).toFixed(3), sold: +(a.s / Math.max(1, a.b)).toFixed(3) } : null); }
    // per day: top 3 bands vs bottom 3 on average profit
    let up = 0, down = 0, nd = 0;
    for (const d of out.days) {
      const avg = (bs) => { let n = 0, p = 0; for (const b of bs) { const a = agg[k + "|" + b]; if (a && a.d[d]) { n += a.d[d][0]; p += a.d[d][1]; } } return n ? p / n : null; };
      const hi = avg([7, 8, 9]), lo = avg([0, 1, 2]); if (hi == null || lo == null) continue; nd++; if (hi > lo) up++; else down++;
    }
    out.factors[k] = { bands, daysTopWins: up, daysBottomWins: down, days: nd };
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  for (const [k, f] of Object.entries(out.factors)) console.log(k.padEnd(10), "top beats bottom on", f.daysTopWins + "/" + f.days, "days | avg profit by band:", f.bands.map((b) => b ? Math.round(b.avg / 1000) + "k" : "-").join(" "));
})();
