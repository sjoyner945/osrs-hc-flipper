// Test harness (spec v2, test 0): training table, waterfall, rank correlation, groups
const test = require("node:test"), assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
const { load } = require("../tools/analysis/table.js");
const { waterfall, spearman, ranks, byGroup, priceBand } = require("../tools/analysis/report.js");

const outcome = (o) => Object.assign({ bought: 0, boughtFrac: 0, sold: 0, soldFrac: 0, realised: 0, salesPL: 0, heldNow: 0, cuts: 0 }, o);
const pick = (o) => Object.assign({ ts: 1000, kind: "item", picked: true, Q: 10, buy: 100, list: 120, value: 1000, p4h: 150, nf: {}, f: {}, out: {} }, o);

test("waterfall: each loss and what was made add up", () => {
  // 10 planned at a 20 gp margin; 6 bought, 4 sold for 60 gp profit (cut from 80); 2 held, marked 10 gp below cost
  const p = pick({ out: { 8: outcome({ bought: 6, boughtFrac: 0.6, sold: 4, soldFrac: 4 / 6, salesPL: 60, realised: 50 }) } });
  const w = waterfall([p], 8), s = w.steps;
  assert.equal(s.full, 200);
  assert.equal(s.notBought, -80);         // 4 not bought × 20
  assert.equal(s.boughtNotSold, -40);     // 2 held × 20
  assert.equal(s.listingCuts, -20);       // 60 made on sales vs 80 at the full margin
  assert.equal(s.unsoldMarkedDown, -10);  // made 50 vs 60 on sales
  assert.equal(s.made, 50);
  assert.equal(s.full + s.notBought + s.boughtNotSold + s.listingCuts + s.unsoldMarkedDown, s.made);
  assert.equal(w.expected, 150); assert.equal(w.picks, 1); assert.equal(w.runs, 1);
});

test("waterfall: picks without a result at that horizon are left out", () => {
  const a = pick({ out: { 4: outcome({ realised: 5 }) } }), b = pick({ ts: 2000, out: {} });
  assert.equal(waterfall([a, b], 4).picks, 1);
  assert.equal(waterfall([a, b], 8).picks, 0);
});

test("rank correlation: ties share their rank; perfect and reversed orders", () => {
  assert.deepEqual(ranks([10, 20, 20, 30]), [0, 1.5, 1.5, 3]);
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.equal(spearman([1, 2], [1, 2]), null);
});

test("groups: made and expected as a share of planned value, by price band", () => {
  const cheap = pick({ buy: 500, value: 5000, p4h: 500, out: { 8: outcome({ realised: 100, boughtFrac: 1, soldFrac: 1 }) } });
  const dear = pick({ buy: 200000, value: 2e6, p4h: 1e5, out: { 8: outcome({ realised: -2e4, boughtFrac: 0.5, soldFrac: 0 }) } });
  const g = byGroup([cheap, dear], 8, priceBand, ["under 1k", "1k–100k", "100k+"]);
  assert.deepEqual(g.map((x) => x.group), ["under 1k", "100k+"]);
  assert.equal(g[0].madePct, 2); assert.equal(g[0].expectedPct, 10);
  assert.equal(g[1].madePct, -1); assert.equal(g[1].boughtPct, 50);
});

test("table: joins records and results, and 'asof' drops results not yet written then", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-"));
  const gz = (f, rows) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n")); };
  const ts = Date.UTC(2026, 11, 8, 10, 0) / 1000;
  gz(path.join(dir, "records", "2026-12-08-hc.jsonl.gz"), [
    { id: "a", ts, mode: "hc", sample: "pick", picked: true, kind: "item", ids: ["5"], Q: 2, buy: 100, list: 130, p4h: 50, factors: { roi: [0.3, 0.9] }, nf: { VL: 10 } },
    { id: "b", ts, mode: "hc", sample: "excluded", kind: "item", ids: ["6"], Q: 1, buy: 10, list: 12, p4h: 1, factors: {} }]);
  gz(path.join(dir, "results", "2026-12-08-hc.jsonl.gz"), [
    { id: "a", h: 4, v: 4, seq: outcome({ realised: 20 }) }, { id: "a", h: 8, v: 4, seq: outcome({ realised: 40 }), alt: { buy: 101, seq: outcome({ realised: 45 }) } }]);
  const rows = load(dir, { mode: "hc", samples: ["pick", "top"] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 200); assert.equal(rows[0].f.roi, 0.3); assert.equal(rows[0].r.roi, 0.9);
  assert.equal(rows[0].out[8].realised, 40); assert.equal(rows[0].alt[8].buy, 101);
  const early = load(dir, { mode: "hc", asof: ts + 5 * 3600 });
  assert.ok(early.find((r) => r.id === "a").out[4]); assert.equal(early.find((r) => r.id === "a").out[8], undefined);
  assert.equal(load(dir, { mode: "main" }).length, 0);
  fs.rmSync(dir, { recursive: true });
});

test("replay: hourly blocks from five-minute ones are volume-weighted", () => {
  const { hourly } = require("../tools/analysis/replay.js");
  const five = { 3600: { 5: [100, 10, 120, 0] }, 3900: { 5: [110, 30, 130, 5] } };
  const h = hourly(five, [3600, 3900]);
  assert.deepEqual(h[3600][5], [107.5, 40, 130, 5]);
});
