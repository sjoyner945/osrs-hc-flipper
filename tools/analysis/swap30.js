#!/usr/bin/env node
/* Dec 11 (Sam): Hardcore 30-min weights with the two factors that point the wrong way at 30 min (24h margin holds,
   margin persistence) swapped for two that help (volume steadiness, buyers active). Scored like weight-candidates.js,
   per stretch, at all of the trading (share 1) and with 30% added (as the nightly comparison). */
"use strict";
const WS = require("./weight-study.js"), Core = require("../../core.js");
const dir = process.argv[2]; WS.setGaps([30]);
const d = (s) => Date.parse(s) / 1000;
const S0 = WS.setup(dir, "hc", d("2026-12-10T00:00Z"));
const live = Core.defaultWeights("hc", 0.5), table = WS.OLD_W;
const sets = { live, table,
  drop: Object.assign({}, live, { cons: 0, persist: 0 }),
  swap: Object.assign({}, live, { cons: 0, persist: 0, steady: 20, buyAct: 15 }) };
const cuts = { "8-9 Dec": [S0.from, d("2026-12-10T00:00Z")], "10 Dec": [d("2026-12-10T00:00Z"), d("2026-12-11T00:00Z")], "11 Dec so far": [d("2026-12-11T00:00Z"), S0.to + 1] };
const out = { to: S0.to, from: S0.from, sets, res: {} };
for (const [n, W] of Object.entries(sets)) { out.res[n] = {};
  for (const [c, [lo, hi]] of Object.entries(cuts)) { const r = WS.evalW(S0, W, lo, hi, true);
    out.res[n][c] = { both: Math.round(r.sum), all: Math.round(r.parts.filter((p) => p.share === 1).reduce((s, p) => s + p.endWorst, 0)),
      flips: r.parts.filter((p) => p.share === 1).reduce((s, p) => s + p.flips, 0) }; } }
console.log(new Date(S0.from * 1000).toISOString(), new Date(S0.to * 1000).toISOString());
for (const [n, r] of Object.entries(out.res)) console.log(n.padEnd(6), Object.entries(r).map(([c, v]) => `${c}: ${(v.all / 1e6).toFixed(2)}m (${v.flips} flips) [+30%: ${(v.both / 1e6).toFixed(2)}m]`).join(" | "));
require("fs").writeFileSync("/home/claude/swap30.json", JSON.stringify(out, null, 1));
