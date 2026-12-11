#!/usr/bin/env node
/* (Dec 11: also run as the sell study with --sell, comparing listing rules; see SELL_ARMS.)
   Raise study (Dec 10, Sam): the "raise the bid" advice chased Gold ore to 235 at the top of a one-hour jump (it had
   traded at 218–222 for hours) and was left holding 4,204 at 18:00. Two limits on a raise are tested:
     worth: only raise if the item is still worth at least half the profit planned when the bid was placed; otherwise
            move to the free pick (or keep the bid)
     cap:   never raise above the median sellers' price of the past 4 hours plus 1% (at least 2 gp)
   against today's rule, on every saved day, at check gaps of 30 minutes to 4 hours, checks around the clock, the
   screener planned to the next check, and Edd's play simulated (tools/sim.js) with all the trading at our price (share 1)
   and with 30% of it. "Incl. unsold" values stock still held at the end at the sellers' price (the worst case), so a
   rule that buys at the top shows its cost there.

   Usage: node tools/analysis/raise-study.js <data-dir> [--mode hc|main] [--json out.json] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js");

const GAPS = [30, 60, 120, 240], CASH = { hc: 10e6, main: 900e6 }, SHARES = [1, 0.3];
const RR = require("../trades.js").RAISE_RULE;
const SELL_ARMS = [["today", RR], ["patience1h", Object.assign({}, RR, { sellPatience: 3600 })], ["floor1pct", Object.assign({}, RR, { sellFloor: 0.01 })],
  ["up2pct", Object.assign({}, RR, { sellUp: 0.02 })], ["allThree", Object.assign({}, RR, { sellPatience: 3600, sellFloor: 0.01, sellUp: 0.02 })]];
let ARMS = [["now", null], ["worth", { worth: true }], ["cap", { cap: true }], ["both", { worth: true, cap: true }], ["worth25", { worth: true, worthMin: 0.25 }], ["rel", { rel: true }], ["rel1.5", { rel: true, relBy: 1.5 }], ["rel1.1", { rel: true, relBy: 1.1 }], ["rel1.25", { rel: true, relBy: 1.25 }]];

function study(dir, mode, log) {
  const ctx = R.load(dir, mode), cash = CASH[mode];
  const blocks = ctx.own.ts.map((t) => ({ t, d: ctx.own.five[t] }));
  const from = blocks[0].t + 24 * 3600, to = blocks[blocks.length - 1].t + 300;
  const rows = [];
  for (const checkMin of GAPS) {
    const o0 = Object.assign({}, S.DEFAULTS, { cash, grid: true, checkMin, offsetMin: 0, staleMin: 1, dayStart: 0, dayEnd: 24 });
    const times = S.checkTimes(from, to, o0), gapH = checkMin / 60;
    const runs = times.map((t) => R.runAt(ctx, t, { cash, slots: 8, checkH: gapH, maxFill: Math.max(4, gapH) })).filter(Boolean);
    const bl = blocks.filter((b) => b.t >= from);
    for (const share of SHARES) {
      const out = { checkMin, share, checks: times.length };
      for (const [arm, rule] of ARMS) {
        const r = S.simulate(runs, bl, Object.assign({}, o0, { share, raiseRule: rule }));
        out[arm] = { realised: r.realised, endWorst: r.endWorst, flips: r.flips, raises: r.counts.raise, switches: r.counts.switch, byDay: r.byDay };
        if (log) log(`${mode} ${checkMin}m share ${share} ${arm}: ${Math.round(r.realised / 1e3)}k matched, ${Math.round(r.endWorst / 1e3)}k incl. unsold, ${r.counts.raise} raises`);
      }
      rows.push(out);
    }
  }
  return { mode, cash, from, to, rows };
}

const k = (x) => (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) / 1e3).toLocaleString("en-GB") + "k";
const label = (m) => m < 60 ? m + " min" : (m / 60) + " h";
function print(o) {
  const L = [`${o.mode === "hc" ? "Hardcore" : "Main game"}, ${new Date(o.from * 1000).toISOString().slice(0, 16)} to ${new Date(o.to * 1000).toISOString().slice(0, 16)} UTC`,
    "Gap | share | incl. unsold: now / worth / cap / both / worth25 / rel / rel1.5 | matched: same order | raises"];
  for (const r of o.rows) L.push(`${label(r.checkMin)} | ${r.share} | ${ARMS.map(([a]) => k(r[a].endWorst)).join(" / ")} | ${ARMS.map(([a]) => k(r[a].realised)).join(" / ")} | ${ARMS.map(([a]) => r[a].raises).join("/")}`);
  return L.join("\n");
}

if (require.main === module) {
  if (process.argv.includes("--sell")) ARMS = SELL_ARMS;
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const modes = opt("mode") ? [opt("mode")] : ["hc", "main"], res = [];
  for (const m of modes) { const o = study(dir, m, (s) => console.error(s)); res.push(o); console.log(print(o) + "\n"); }
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(res));
}
module.exports = { study, GAPS, ARMS };
