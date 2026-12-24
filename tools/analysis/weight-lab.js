#!/usr/bin/env node
/* The weight lab (Dec 24, Sam: "I'm really focused on whether any factors need to be adjusted to get better outcomes. I'd
   probably like to test all sorts of factor combinations and weights each day to track").

   Every finished day, the game as Sam and Edd play it now: two accounts of 20m each (CASH), 8 slots each, never the same
   item, each account's weights as the page picks them for its size (core.js bankWeights / defaultWeights). As in the
   standard factor test (factor-replay.js): the page's advice at every check, a run = one day and one start time, at
   midnight buying stops and listings carry on up to 24 hours, unsold stock valued at the sellers' price (sim.js endWorst).
   So a day can be scored once the day after it has finished too.

   Intervals: 30, 60, 120, 240, 480 minutes round the clock, and "daynight": every 30 minutes 07:00-23:00 with offers left in
   overnight, the last check ranked for 8 hours (its weights and quantities); there the mixes change the daytime weights.

   The panel for an interval, built from the live weights at the time and then kept, so days add up:
     - each factor on its own: one with weight off, at half and at double; one at 0 at 10 and at 20
     - named sets: the usual (small account) set, the set replaced last, live + volume vs limit 20
     - candidate: the changes that stood out on past days, together (CANDIDATES), where there are several
     - COMBOS random combinations, 3 to 6 factors changed at once to the same levels, the same ones every day
   When the live weights change, a new panel starts (its id comes from the live weights).

   Usage: node tools/analysis/weight-lab.js day <data dir> <YYYY-MM-DD> <out dir> [--gaps 30,60,...] [--step 5]
          node tools/analysis/weight-lab.js next <data dir> <out dir>          prints the next day to score (or nothing)
          node tools/analysis/weight-lab.js report <out dir>                   writes <out dir>/summary.json, prints it */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib"), os = require("os"), crypto = require("crypto"), cp = require("child_process");
const S = require("../sim.js"), T = require("../trades.js"), Core = require("../../core.js");
const KEYS = Core.FACTORS.map(([k]) => k), LABEL = Object.fromEntries(Core.FACTORS.map(([k, l]) => [k, l]));
const GAPS = ["30", "60", "120", "240", "480", "daynight"], CASH = 20e6, ACCOUNTS = 2, COMBOS = 200, CARRY_DAYS = 1;
const MAXSTARTS = { 30: 6, 60: 12, 120: 12, 240: 16, 480: 16, daynight: 6 };
const FIRST_DAY = "2026-12-23";   // days before it were used to choose the live weights (Dec 23's coin study used 9-22 Dec)
const day0 = (d) => Date.parse(d + "T00:00:00Z") / 1000, iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);

// Dec 24: the factor changes that stood out on 10-22 Dec put together, to be judged on fresh days only (from FIRST_DAY)
const CANDIDATES = { 30: { roi: 20, main: 10, ewmaF: 20, sizeFit: 20 }, daynight: { roi: 20, main: 10, ewmaF: 20, sizeFit: 20 }, 60: { roi: 20, main: 10, ewmaF: 20 } };
const liveFor = (gap) => { const h = gap === "daynight" ? 0.5 : +gap / 60, w = Core.bankWeights("hc", h, CASH) || Core.defaultWeights("hc", h); return Object.fromEntries(KEYS.map((k) => [k, w[k] || 0])); };

// ---------- the panel ----------
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const levels = (w) => w > 0 ? [0, w / 2, w * 2] : [10, 20];
const panelId = (live) => crypto.createHash("sha1").update(JSON.stringify(live) + "|" + COMBOS).digest("hex").slice(0, 8);
function panel(gap, live) {
  live = live || liveFor(gap); const mixes = {};
  for (const k of KEYS) for (const v of levels(live[k])) mixes[k + "=" + v] = { [k]: v };
  const h = gap === "daynight" ? 0.5 : +gap / 60, full = (w) => Object.fromEntries(KEYS.filter((k) => (w[k] || 0) !== live[k]).map((k) => [k, w[k] || 0]));
  const named = { "usual set": full(Core.defaultWeights("hc", h)), "set before": full(Object.assign({}, require("./weight-study.js").OLD_W, (Core.HC_PREV || {})[h * 60] || {})), "live + volume vs limit 20": { volLim: 20 }, ...(CANDIDATES[gap] ? { candidate: CANDIDATES[gap] } : {}) };
  for (const [n, c] of Object.entries(named)) if (Object.keys(c).length) mixes[n] = c;
  const r = rng(parseInt(panelId(live), 16));
  for (let i = 1; i <= COMBOS; i++) { const n = 3 + Math.floor(r() * 4), c = {};
    while (Object.keys(c).length < n) { const k = KEYS[Math.floor(r() * KEYS.length)], L = levels(live[k]); c[k] = L[Math.floor(r() * L.length)]; }
    const w = Object.assign({}, live, c); if (KEYS.reduce((s, k) => s + w[k], 0) > 0) mixes["combo " + String(i).padStart(3, "0")] = c; }
  return { id: panelId(live), live, mixes };
}

// ---------- one day ----------
function viewOf(dir, tmp, setting, day, step) {   // the screener's view of one day (view-log.js), one file per day and setting
  const f = path.join(tmp, "view-" + setting + "-" + step + "-" + day + ".gz");
  if (!fs.existsSync(f)) { const end = new Date((day0(day) + 86400 - step * 60) * 1000).toISOString();
    cp.execFileSync(process.execPath, ["--max-old-space-size=3000", path.join(__dirname, "view-log.js"), dir, String(setting), day + "T00:00:00Z", end, f + ".part", String(step)], { env: Object.assign({}, process.env, { CASH: String(CASH) }), stdio: ["ignore", "ignore", "inherit"] });
    fs.renameSync(f + ".part", f); }
  return f;
}
function readView(files, keep) {
  const runs = new Map();
  for (const f of files) { const buf = zlib.gunzipSync(fs.readFileSync(f));
    for (let a = 0; a < buf.length;) { let b = buf.indexOf(10, a); if (b < 0) b = buf.length; if (b > a) { const t = +/"t":(\d+)/.exec(buf.toString("utf8", a, a + 40))[1];
      if (!keep || keep(t)) { const o = JSON.parse(buf.toString("utf8", a, b)), recs = new Map();
        for (const x of o.items) recs.set(x[0], { ts: o.t, kind: "item", sample: x[1] ? "top" : "excluded", ids: [x[0]], Q: x[4], buy: x[2], list: x[3], mkt: x[6], mktHi: x[7], p4h: x[5], failedChecks: x[8] || [], f: x[10] || null });
        runs.set(o.t, { ts: o.t, recs }); } } a = b + 1; } }
  return runs;
}
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
function blocksOf(dir, from, to) {
  const five = {}, arch = path.join(dir, "archive");
  for (const f of fs.readdirSync(arch).sort()) { const m = /^five-hc-(\d{4}-\d\d-\d\d)/.exec(f); if (m && day0(m[1]) >= from - 86400 && day0(m[1]) < to) Object.assign(five, gz(path.join(arch, f))); }
  const cf = path.join(dir, "cache", "blocks-hc.json.gz"); if (fs.existsSync(cf)) Object.assign(five, gz(cf).five);
  return Object.keys(five).map(Number).filter((t) => t >= from && t < to).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
}
const scorer = (W, W8) => { const wv = KEYS.map((k) => W[k] || 0), tot = wv.reduce((a, b) => a + b, 0), w8 = W8 && KEYS.map((k) => W8[k] || 0), t8 = w8 && w8.reduce((a, b) => a + b, 0);
  return (rec) => { if (!rec.f) return -1; const v = w8 && rec.long ? w8 : wv, t = w8 && rec.long ? t8 : tot; let s = 0; for (let i = 0; i < v.length; i++) if (v[i]) s += v[i] * (rec.f[i] == null ? 0.5 : rec.f[i]); return s / t; }; };

function scoreDay(dir, day, gaps, step) {
  const d0 = day0(day), d1 = d0 + 86400, d2 = d1 + CARRY_DAYS * 86400, blocks = blocksOf(dir, d0, d2);
  if (!blocks.length || blocks[blocks.length - 1].t + 300 < d2) throw new Error(day + ": the day after it has not finished in the data");
  if (blocks.length < 0.95 * (d2 - d0) / 300) throw new Error(day + ": five-minute prices missing (" + blocks.length + " blocks)");
  const tmp = process.env.LAB_TMP || fs.mkdtempSync(path.join(os.tmpdir(), "lab-")); fs.mkdirSync(tmp, { recursive: true });
  const next = iso(d1), out = { day, cash: CASH, accounts: ACCOUNTS, step, scoredAt: null, gaps: {} };
  const short = gaps.some((g) => g !== "480") ? readView([viewOf(dir, tmp, 30, day, step), viewOf(dir, tmp, 30, next, step)]) : null;
  // the long view is needed whole for 8 hours, and only around 22:30-23:00 for the last check of a day-and-night run
  const long = gaps.some((g) => g === "480" || g === "daynight") ? readView([viewOf(dir, tmp, 480, day, step), viewOf(dir, tmp, 480, next, step)], gaps.includes("480") ? null : (t) => t % 86400 >= 22 * 3600) : null;
  for (const gap of gaps) {
    const P = panel(gap), mins = gap === "daynight" ? 30 : +gap, nOff = Math.min(MAXSTARTS[gap], mins / step), offStep = Math.max(1, Math.floor(mins / nOff / step)) * step;
    const runSets = [];
    for (let i = 0; i < nOff; i++) { const off = i * offStep * 60, runs = [];
      if (gap === "daynight") for (const D of [d0, d1]) for (let t = D + 7 * 3600 + off; t < D + 23 * 3600; t += 1800) { const last = t + 1800 >= D + 23 * 3600, r = (last ? long : short).get(t); if (!r) continue;
        if (last) for (const x of r.recs.values()) x.long = true; runs.push(r); }
      else for (let t = d0 + off; t < d2; t += mins * 60) { const r = (gap === "480" ? long : short).get(t); if (r) runs.push(r); }
      if (runs.length) runSets.push(runs); }
    const w8 = gap === "daynight" ? liveFor("480") : null;
    const play = (ch) => { const score = scorer(Object.assign({}, P.live, ch), w8), o = { cash: CASH, checkMin: mins, dayStart: 0, dayEnd: 24, share: 1, raiseRule: T.ruleFor("hc"), score, buyUntil: d1 };
      return runSets.map((runs) => Math.round(S.simulateAccounts(runs, blocks, Array(ACCOUNTS).fill(o)).reduce((s, r) => s + r.endWorst, 0))); };
    const base = play({}), g = { panel: P.id, starts: runSets.length, live: Math.round(base.reduce((a, b) => a + b, 0) / base.length), change: {}, ahead: {} };
    for (const [name, ch] of Object.entries(P.mixes)) { const x = play(ch), d = x.map((v, i) => v - base[i]); g.change[name] = Math.round(d.reduce((a, b) => a + b, 0) / d.length); g.ahead[name] = d.filter((v) => v > 0).length; }
    if (gap === "daynight") for (const r of runSets.flat()) for (const x of r.recs.values()) delete x.long;
    out.gaps[gap] = g; console.log(day, gap, "live", (g.live / 1e6).toFixed(2) + "m a day,", Object.keys(P.mixes).length, "mixes,", g.starts, "start times");
  }
  out.scoredAt = new Date().toISOString(); return { out, panels: Object.fromEntries(gaps.map((g) => [g, panel(g)])) };
}

// ---------- the report ----------
const stats = (xs) => { const n = xs.length, m = xs.reduce((a, b) => a + b, 0) / n, sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : 0; return { mean: m, t: sd ? m / (sd / Math.sqrt(n)) : 0, up: xs.filter((x) => x > 0).length, n }; };
// each factor level's own effect on a day: least squares over every single change and combination at once (a little ridge),
// so a factor is judged on the ~60 mixes that move it rather than on one
function effects(P, change) {
  const cols = KEYS.flatMap((k) => levels(P.live[k]).map((v) => k + "=" + v)), at = new Map(cols.map((c, i) => [c, i])), n = cols.length;
  const A = cols.map((_, i) => { const r = new Float64Array(n + 1); r[i] = 0.5; return r; });
  for (const [name, ch] of Object.entries(P.mixes)) { if (change[name] == null) continue; const ix = Object.entries(ch).map(([k, v]) => at.get(k + "=" + v)); if (ix.some((i) => i == null)) continue;
    for (const i of ix) { for (const j of ix) A[i][j]++; A[i][n] += change[name]; } }
  for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < n; r++) if (r !== i && A[r][i]) { const f = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; } }
  return Object.fromEntries(cols.map((c, i) => [c, A[i][n] / A[i][i]]));
}
const words = (ch, live) => Object.entries(ch).map(([k, v]) => LABEL[k] + " " + live[k] + "→" + v).join(", ");
function report(dir) {
  const days = fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const panels = JSON.parse(fs.readFileSync(path.join(dir, "panels.json"), "utf8")), sum = { updated: new Date().toISOString(), gaps: {} };
  for (const gap of GAPS) {
    const ds = days.filter((d) => d.gaps[gap]); if (!ds.length) continue;
    const id = ds[ds.length - 1].gaps[gap].panel, P = panels[id + ":" + gap], mine = ds.filter((d) => d.gaps[gap].panel === id);
    const part = (list) => { if (!list.length) return null; const live = list.reduce((s, d) => s + d.gaps[gap].live, 0) / list.length, fx = list.map((d) => effects(P, d.gaps[gap].change));
      const row = (xs) => { const s = stats(xs); return { gp: Math.round(s.mean), pct: +(100 * s.mean / live).toFixed(1), t: +s.t.toFixed(1), up: s.up, days: s.n }; };
      return { days: list.map((d) => d.day), live: Math.round(live), mixes: Object.fromEntries(Object.keys(P.mixes).map((n) => [n, list.map((d) => d.gaps[gap].change[n]).filter((x) => x != null)]).filter(([, xs]) => xs.length).map(([n, xs]) => [n, row(xs)])), effects: Object.fromEntries(Object.keys(fx[0]).map((c) => [c, row(fx.map((f) => f[c]))])) }; };
    // "past" days were used to choose the live weights or to pick favourites from the panel; "fresh" days were not
    const past = part(mine.filter((d) => d.day < FIRST_DAY)), fresh = part(mine.filter((d) => d.day >= FIRST_DAY));
    sum.gaps[gap] = { panel: id, live: Object.fromEntries(Object.entries(P.live).filter(([, v]) => v)), about: Object.fromEntries(Object.entries(P.mixes).map(([n, c]) => [n, words(c, P.live)])), past, fresh };
  }
  fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(sum)); return sum;
}
function print(sum) {
  for (const [gap, g] of Object.entries(sum.gaps)) for (const which of ["past", "fresh"]) { const p = g[which]; if (!p) continue;
    const line = (n, x) => "    " + (x.gp >= 0 ? "+" : "") + Math.round(x.gp / 1e3) + "k (" + x.pct + "%) t " + x.t + " up " + x.up + "/" + x.days + "  " + n;
    const top = (o, k) => Object.entries(o).sort((a, b) => b[1].t - a[1].t).slice(0, k);
    console.log("\n" + gap + " " + which + ", " + p.days.length + " days, live " + (p.live / 1e6).toFixed(2) + "m a day");
    console.log("  factors:"); for (const [n, x] of [...top(p.effects, 6), ...Object.entries(p.effects).sort((a, b) => a[1].t - b[1].t).slice(0, 4)]) console.log(line(n, x));
    console.log("  mixes:"); for (const [n, x] of top(p.mixes, 6)) console.log(line(n + ": " + g.about[n], x)); }
}

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2), opt = (n, d) => { const i = a.indexOf("--" + n); return i >= 0 ? a[i + 1] : d; };
  if (cmd === "day") { const [dir, day, outDir] = a; fs.mkdirSync(outDir, { recursive: true });
    const { out, panels } = scoreDay(dir, day, opt("gaps", GAPS.join(",")).split(","), +opt("step", 5));
    const pf = path.join(outDir, "panels.json"), all = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, "utf8")) : {};
    for (const [g, P] of Object.entries(panels)) all[P.id + ":" + g] = P;
    fs.writeFileSync(pf, JSON.stringify(all)); fs.writeFileSync(path.join(outDir, day + ".json"), JSON.stringify(out)); }
  else if (cmd === "next") { const [dir, outDir] = a, now = Date.now() / 1000;
    for (let t = Math.max(day0(FIRST_DAY), day0(iso(now)) - 7 * 86400); t + (1 + CARRY_DAYS) * 86400 + 1800 <= now; t += 86400) if (!fs.existsSync(path.join(outDir, iso(t) + ".json"))) { console.log(iso(t)); break; } }
  else if (cmd === "report") print(report(a[0]));
  else { console.error("day | next | report"); process.exit(1); }
}
module.exports = { panel, liveFor, effects, scoreDay, report, GAPS };
