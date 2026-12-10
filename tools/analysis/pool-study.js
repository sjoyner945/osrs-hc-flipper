#!/usr/bin/env node
/* Shortlist study (Dec 10, Sam: "top 30 feels arbitrary"): free slots are filled with the most profitable items, but
   only from the top 30 by score (PICK_POOL, Dec 7). Edd's last slot at 12:55 got a small Willow logs order while Soul
   runes, ranked just outside the 30, were expected to make more. Tested: the top 30, the top 100 and every usable item,
   with each mode's live raise rule (Hardcore: raise only if it beats the best free pick), on every saved day, at check gaps of 30 minutes to 4 hours, checks around the clock, the
   screener planned to the next check, and Edd's play simulated (tools/sim.js) with all the trading at our price (share 1)
   and with 30% of it. "Incl. unsold" values stock still held at the end at the sellers' price (the worst case), so a
   rule that buys at the top shows its cost there.

   Usage: node tools/analysis/pool-study.js <data-dir> [--mode hc|main] [--json out.json] */
"use strict";
const R = require("./replay.js"), S = require("../sim.js");

const GAPS = [30, 60, 120, 240], CASH = { hc: 10e6, main: 900e6 }, SHARES = [1, 0.3];
const ARMS = [["top30", 30], ["top100", 100], ["all", 1e9]];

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
        const r = S.simulate(runs, bl, Object.assign({}, o0, { share, pool: rule, raiseRule: mode === "hc" ? { rel: true } : null }));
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
    "Gap | share | incl. unsold: top 30 / top 100 / all | matched: same order | raises"];
  for (const r of o.rows) L.push(`${label(r.checkMin)} | ${r.share} | ${ARMS.map(([a]) => k(r[a].endWorst)).join(" / ")} | ${ARMS.map(([a]) => k(r[a].realised)).join(" / ")} | ${ARMS.map(([a]) => r[a].raises).join("/")}`);
  return L.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", opt = (n) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
  const modes = opt("mode") ? [opt("mode")] : ["hc", "main"], res = [];
  for (const m of modes) { const o = study(dir, m, (s) => console.error(s)); res.push(o); console.log(print(o) + "\n"); }
  if (opt("json")) require("fs").writeFileSync(opt("json"), JSON.stringify(res));
}
module.exports = { study, GAPS, ARMS };
