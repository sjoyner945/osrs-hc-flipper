/* Dec 12 (Sam: "main worlds beyond small trades are not working well"). Main-game study of what each size of trade
   makes per GE slot, in steps (DATA = backtest-data copy, WORK = a scratch folder):
     node main-slot-cache.js $DATA $WORK/main-rows.jsonl.gz   every passing item at every 30-min check (~10 min)
     node main-slot-size.js                                   each one played on its own: return and profit per slot-hour by size
     node main-slot-slice.js                                  the same split by margin, spread, fill speed, wobble, volume
     node main-slot-patient.js                                bids 1-3% under the market on 10m+ items, longer sells
     node main-slot-sim.js                                    play-like-Edd at 900m with a per-slot-hour shortlist (VARS, TRAIN)
   Findings in SPEC.md (Dec 12, main game by trade size). */
"use strict";
const R = require("./replay.js"), Core = require("../../core.js");
const CONFIG = require("../backtest-config.json");
const fs = require("fs"), zlib = require("zlib");
const dir = process.argv[2], out = process.argv[3], extra = process.argv[4] ? JSON.parse(process.argv[4]) : {};
const ctx = R.load(dir, "main");
const from = Date.parse("2026-12-08T00:00:00Z") / 1000, to = ctx.own.ts[ctx.own.ts.length - 1] + 300;
const keep = ["id", "buy", "sell", "Q", "p4h", "score", "roi", "nowRoi", "curHi", "curLo", "sigma", "msig", "fillH", "VL", "VH", "limit", "evMargin", "margin", "adjMargin", "pSell", "crash", "slope", "slope6", "z", "cons", "vsteady", "persist", "taxEach"];
const lines = [];
for (let t = from; t < to; t += 1800) {
  const snap = R.snapAt(ctx, t); if (!snap.five.size) continue;
  const E = Core.engine(snap, Object.assign({}, CONFIG.settings.main, { cash: 900e6, slots: 8, checkH: 0.5, maxFill: 4, now: snap.now }, extra));
  const rows = E.analyse();
  const rs = rows.filter((r) => !r.kind || r.kind === "item").map((r) => { const o = {}; for (const k of keep) if (r[k] != null) o[k] = typeof r[k] === "number" ? +r[k].toPrecision(6) : r[k];
    o.f = {}; for (const [k] of Core.FACTORS) { const v = r["f_" + k]; if (v != null && isFinite(v)) o.f[k] = +v.toPrecision(5); } return o; });
  lines.push(JSON.stringify({ t, rows: rs }));
  if (lines.length % 20 === 0) console.error(new Date(t * 1000).toISOString(), rs.length);
}
fs.writeFileSync(out, zlib.gzipSync(lines.join("\n")));
console.error("done", lines.length);
