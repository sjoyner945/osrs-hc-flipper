#!/usr/bin/env node
/* Replay (Dec 10): re-runs the screener (core.js) at any past moment from the archived five-minute prices, so new ways
   of choosing picks can be tested on past days, not only on what the backtest logged at the time.

   What the screener needs, and where it comes from here:
     - five: the last 4 hours of five-minute blocks             -> archive/five-<mode>-<day>.json.gz (exact)
     - hour: the last 24 hourly blocks                          -> added up from the five-minute blocks (volume-weighted)
     - latest: each item's newest instant-buy and instant-sell  -> its newest five-minute block with trades on that side
     - main24 (Hardcore only): main-game 24-hour prices         -> added up from the main game's five-minute blocks
     - hist7: up to 7 days of hourly blocks                     -> as hour, over what the archive holds
     - map, sets, tax-exempt list                               -> cache/meta.json.gz (today's)
   So a replayed run is close to, not exactly, what the page showed then; compare old and new settings on the same
   replay. `validate` measures how close: it replays the backtest's latest run and compares with its exact inputs.

   Usage: node tools/analysis/replay.js <data-dir> validate [--mode hc|main]
   As a module: const R = require("./replay.js"); const ctx = R.load(dir, mode); R.runAt(ctx, ts, settings) -> run */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const Core = require("../../core.js");
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "backtest-config.json"), "utf8"));

function fiveOf(dir, mode) {
  const five = {}, arch = path.join(dir, "archive");
  if (fs.existsSync(arch)) for (const f of fs.readdirSync(arch).sort()) if (f.startsWith("five-" + mode + "-")) Object.assign(five, gz(path.join(arch, f)));
  const cf = path.join(dir, "cache", "blocks-" + mode + ".json.gz"); if (fs.existsSync(cf)) Object.assign(five, gz(cf).five);
  const ts = Object.keys(five).map(Number).sort((a, b) => a - b);
  return { five, ts };
}

// hourly blocks from five-minute ones: prices weighted by volume, volumes summed (keyed by the hour's start)
function hourly(five, tsList) {
  const out = {};
  for (const t of tsList) {
    const h = t - (t % 3600), b = five[t], acc = out[h] || (out[h] = {});
    for (const id in b) { const x = b[id], a = acc[id] || (acc[id] = [0, 0, 0, 0]);
      if (x[0] != null && x[1]) { a[0] += x[0] * x[1]; a[1] += x[1]; }
      if (x[2] != null && x[3]) { a[2] += x[2] * x[3]; a[3] += x[3]; } }
  }
  const fin = {};
  for (const h in out) { const o = {}; for (const id in out[h]) { const a = out[h][id];
    o[id] = [a[1] ? a[0] / a[1] : null, a[1], a[3] ? a[2] / a[3] : null, a[3]]; } fin[h] = o; }
  return fin;
}

function load(dir, mode, opts) {
  const meta = gz(path.join(dir, "cache", "meta.json.gz"));
  const own = fiveOf(dir, mode), main = mode === "hc" ? fiveOf(dir, "main") : null;
  const hours = hourly(own.five, own.ts);
  // Dec 13 (Sam's testing plan, "a full week behind each test day"): opts.hist7Back adds the hours before the archive
  // starts from the backtest's latest hist7 file (the page's own 7 days of hourly prices), so 7-day factors on the first
  // archived days see more history. Only hours older than the archive's first hour are added.
  if (opts && opts.hist7Back) {
    const f = path.join(dir, "hist7-" + mode + ".json.gz");
    if (fs.existsSync(f)) { const h7 = gz(f), first = Math.min(...Object.keys(hours).map(Number));
      h7.ts.forEach((h, i) => { if (h >= first) return; const o = hours[h] || (hours[h] = {});
        for (const id in h7.items) { const a = h7.items[id]; if (!a[0][i] || !a[1][i]) continue; o[id] = [a[0][i], 0, a[1][i], 0]; } }); }   // the file holds prices only (sellers', buyers'); the 7-day factors use only prices
  }
  return { dir, mode, meta, own, main, hours, mainHours: main ? hourly(main.five, main.ts) : null };
}

/* the screener's inputs at time t (unix s): blocks that ended by t */
function snapAt(ctx, t) {
  const { own, main, meta } = ctx;
  const fiveTs = own.ts.filter((x) => x + 300 <= t);
  const last = fiveTs.slice(-48), five = new Map();
  for (const x of last.slice().reverse()) five.set(x, unpack(own.five[x]));
  // whole hours before the newest five-minute block's hour
  const lastT = last.length ? last[last.length - 1] : t, curH = lastT - (lastT % 3600);
  const hourKeys = Object.keys(ctx.hours).map(Number).filter((h) => h < curH).sort((a, b) => b - a);
  const hour = new Map(); for (const h of hourKeys.slice(0, 24)) hour.set(h, unpack(ctx.hours[h]));
  // latest: newest block in the last 24 hours with trades on each side
  const latest = {};
  for (let i = fiveTs.length - 1; i >= 0 && fiveTs[i] > t - 86400; i--) {
    const x = fiveTs[i], b = own.five[x];
    for (const id in b) { const v = b[id], L = latest[id] || (latest[id] = {});
      if (L.low == null && v[0] != null && v[1]) { L.low = Math.round(v[0]); L.lowTime = x + 300; }
      if (L.high == null && v[2] != null && v[3]) { L.high = Math.round(v[2]); L.highTime = x + 300; } }
  }
  // main-game 24h prices for Hardcore (the main-premium factor)
  let main24 = {};
  if (main) {
    const acc = {};
    for (const x of main.ts) { if (x + 300 > t || x + 300 <= t - 86400) continue; const b = main.five[x];
      for (const id in b) { const v = b[id], a = acc[id] || (acc[id] = [0, 0, 0, 0]);
        if (v[0] != null && v[1]) { a[0] += v[0] * v[1]; a[1] += v[1]; } if (v[2] != null && v[3]) { a[2] += v[2] * v[3]; a[3] += v[3]; } } }
    for (const id in acc) { const a = acc[id]; main24[id] = { avgLowPrice: a[1] ? a[0] / a[1] : null, lowPriceVolume: a[1], avgHighPrice: a[3] ? a[2] / a[3] : null, highPriceVolume: a[3] }; }
  }
  // up to 7 days of hourly blocks, as the backtest builds hist7
  const hts = Object.keys(ctx.hours).map(Number).filter((h) => h < curH && h >= curH - 7 * 86400).sort((a, b) => a - b), hist7 = { ts: hts, items: {} };
  hts.forEach((h, i) => { const b = ctx.hours[h]; for (const id in b) { const x = b[id];
    const a = hist7.items[id] || (hist7.items[id] = [new Array(hts.length).fill(0), new Array(hts.length).fill(0), new Array(hts.length).fill(0), new Array(hts.length).fill(0)]);
    a[0][i] = x[0] || 0; a[1][i] = x[2] || 0; a[2][i] = x[1] || 0; a[3][i] = x[3] || 0; } });
  const index = Core.marketIndex(hist7);
  return { world: ctx.mode, map: meta.map, latest, five, hour, main24, series: {}, sets: meta.sets, exempt: new Set(meta.exempt), locks: [], hist7, index, now: lastT + 300 };
}

/* a run at time t in the simulation's shape: { ts, recs: Map(id -> record) }, records like the backtest's */
function runAt(ctx, t, overrides, withRows) {
  const snap = snapAt(ctx, t);
  if (!snap.five.size) return null;
  const settings = Object.assign({}, CONFIG.settings[ctx.mode], overrides || {}, { now: snap.now });
  const E = Core.engine(snap, settings), rows = E.analyse(), plan = E.makePlan();
  const picked = new Set(plan.picks.filter((p) => !p.kind || p.kind === "item").map((p) => String(p.id)));
  const recs = new Map();
  const rec = (r, sample) => ({ ts: t, kind: "item", sample, picked: picked.has(String(r.id)), ids: [String(r.id)], Q: r.Q, buy: r.buy, list: r.sell,
    mkt: r.curLo, mktHi: r.curHi, p4h: r.p4h, score: r.score, failedChecks: r.failed || [] });
  for (const r of rows) recs.set(String(r.id), rec(r, picked.has(String(r.id)) ? "pick" : "top"));
  for (const id in E.all) { const r = E.all[id]; if (!recs.has(String(id)) && r && r.buy > 0) recs.set(String(id), rec(r, "excluded")); }
  // the core's tax rule without keeping the engine (and its snapshot) alive: main game only, exempt items free (Dec 10:
  // on every run, so the simulation takes the GE tax off main-game sales)
  const isMain = ctx.mode === "main", exempt = new Set(ctx.meta.exempt.map(String));
  const out = { ts: t, recs, picks: [...picked], net: (p, id) => !isMain || exempt.has(String(id)) ? p : p - Math.min(Math.floor(p * 0.02), 5e6) };
  if (withRows) {
    // compact rows for studies: id, prices, size, score, pick, each factor's rank in this run, and the net sale price
    out.rows = rows.map((r) => { const f = {}; for (const [k] of Core.FACTORS) { const v = r["f_" + k]; f[k] = v == null || !isFinite(v) ? null : v; }
      return { id: String(r.id), buy: r.buy, sell: r.sell, Q: r.Q, score: r.score, picked: picked.has(String(r.id)), f }; });
    out.byId = new Map(out.rows.map((r) => [r.id, r]));
  }
  return out;
}

// how close a replay comes: the backtest's latest run (exact inputs in cache/snapshot-<mode>) against a replay at its time
function validate(dir, mode) {
  const s = gz(path.join(dir, "cache", "snapshot-" + mode + ".json.gz"));
  const toMap = (o) => new Map(Object.keys(o).map(Number).sort((a, b) => b - a).map((ts) => [ts, unpack(o[ts])]));
  const E = Core.engine({ world: mode, map: s.map, latest: s.latest, five: toMap(s.five), hour: toMap(s.hour), main24: s.main24, series: {},
    sets: s.sets, exempt: new Set(s.exempt), locks: [] }, s.settings);
  const rows = E.analyse(), plan = E.makePlan();
  const ctx = load(dir, mode), r = runAt(ctx, s.now, {});
  const top = (rs, n) => new Set(rs.slice().sort((a, b) => b.score - a.score).slice(0, n).map((x) => String(x.id)));
  const exactTop = top(rows, 30), replayTop = new Set([...r.recs.values()].filter((x) => x.sample !== "excluded").sort((a, b) => b.score - a.score).slice(0, 30).map((x) => x.ids[0]));
  const both = [...exactTop].filter((id) => replayTop.has(id)).length;
  const exactPicks = new Set(plan.picks.map((p) => String(p.id))), samePicks = r.picks.filter((id) => exactPicks.has(id)).length;
  return { mode, at: new Date(s.now * 1000).toISOString(), ranked: { exact: rows.length, replay: [...r.recs.values()].filter((x) => x.sample !== "excluded").length },
    top30Shared: both, picks: { exact: exactPicks.size, replay: r.picks.length, shared: samePicks } };
}

if (require.main === module) {
  const args = process.argv.slice(2), dir = args[0] || "data", cmd = args[1] || "validate";
  const mi = args.indexOf("--mode"), modes = mi >= 0 ? [args[mi + 1]] : ["hc", "main"];
  if (cmd === "validate") for (const m of modes) console.log(JSON.stringify(validate(dir, m)));
}

module.exports = { load, snapAt, runAt, validate, hourly };
