/* Dec 13 (Sam: "have you run correlation analysis between factors to see which ones are testing the same thing?").
   Hardcore, 30-minute setting: at a check every 2 hours over the given days, the items that passed the checks, and
   each pair of factors' correlation across those items (their 0–1 ranks, so this is a rank correlation), averaged over
   the checks. Usage: node tools/analysis/factor-corr.js <data-dir> <from ISO> <to ISO> <out.json> */
"use strict";
const fs = require("fs"), R = require("./replay.js"), Core = require("../../core.js");
const [dir, from, to, out] = process.argv.slice(2);
const ctx = R.load(dir, "hc"), KEYS = Core.FACTORS.map(([k]) => k), LABEL = Object.fromEntries(Core.FACTORS.map(([k, l]) => [k, l]));
const n = KEYS.length, sum = Array.from({ length: n }, () => new Float64Array(n)), cnt = Array.from({ length: n }, () => new Float64Array(n));
let checks = 0, items = 0;
for (let t = Date.parse(from) / 1000; t < Date.parse(to) / 1000; t += 7200) {
  const r = R.runAt(ctx, t, { cash: 10e6, slots: 8, checkH: 0.5, maxFill: 4 }, true); if (!r || !r.rows) continue;
  const rows = r.rows.filter((x) => x.f); if (rows.length < 20) continue; checks++; items += rows.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = [], b = []; for (const x of rows) { const u = x.f[KEYS[i]], v = x.f[KEYS[j]]; if (u != null && v != null && isFinite(u) && isFinite(v)) { a.push(u); b.push(v); } }
    if (a.length < 20) continue;
    const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length;
    let sab = 0, saa = 0, sbb = 0; for (let k = 0; k < a.length; k++) { const da = a[k] - ma, db = b[k] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    if (saa > 0 && sbb > 0) { sum[i][j] += sab / Math.sqrt(saa * sbb); cnt[i][j]++; }
  }
}
const pairs = [];
for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (cnt[i][j]) pairs.push({ a: KEYS[i], b: KEYS[j], la: LABEL[KEYS[i]], lb: LABEL[KEYS[j]], r: +(sum[i][j] / cnt[i][j]).toFixed(3) });
pairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
fs.writeFileSync(out, JSON.stringify({ from, to, checks, items, pairs }, null, 1));
console.log(checks, "checks,", items, "item rows");
for (const p of pairs.slice(0, 30)) console.log(p.r.toFixed(2).padStart(6), p.la, "~", p.lb);
