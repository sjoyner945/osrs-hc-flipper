// GE history screenshot parsing. Lines are real Tesseract output for the "Sold: Logs x 90, 31410 coins = 349 each" row.
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../history.js");

const box = (text, y0, y1) => ({ text, y0, y1 });

test("one row: Sold sits on the second line, quantity read from total ÷ each", () => {
  const rows = H.parse([box("' . Logs 31410 coins", 48, 84), box(", Sold: me 2349 each", 60, 114)]);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.side, "sell");
  assert.equal(r.total, 31410);
  assert.equal(r.each, 349);   // "= 349" read as "2349": the reading that divides the total wins
  assert.equal(r.qty, 90);
  assert.equal(r.check, false);
});

test("x quantity read directly, and three stacked rows stay separate", () => {
  const lines = [], rowH = 53 * 4;
  for (let i = 0; i < 3; i++) lines.push(box("1 Logs 31410 coins", 64 + i * rowH, 112 + i * rowH), box(", Sold: x 90 = 349 each", 80 + i * rowH, 152 + i * rowH));
  const rows = H.parse(lines);
  assert.equal(rows.length, 3);
  for (const r of rows) { assert.equal(r.qty, 90); assert.equal(r.each, 349); assert.equal(r.side, "sell"); assert.equal(r.check, false); }
});

test("bought rows, commas, and a misread 'each' still parse", () => {
  const r = H.parse([box("Dragon boots 3,080,000 coins", 0, 30), box("Bought: x 2 = 1,540,000 cach", 25, 60)])[0];
  assert.equal(r.side, "buy"); assert.equal(r.qty, 2); assert.equal(r.each, 1540000); assert.equal(r.check, false);
});

test("numbers that don't add up are flagged for checking", () => {
  const r = H.parse([box("Logs 31410 coins", 0, 30), box("Sold: x 90 = 351 each", 25, 60)])[0];
  assert.equal(r.check, true);
});

test("name matching ignores stray letters either side", () => {
  const names = ["Logs", "Oak logs", "Willow logs", "Yew logs"], tris = names.map(H.trigrams);
  const m = H.matchName("' Logs me", names, tris);
  assert.equal(names[m.i], "Logs");
  assert.ok(m.score >= 0.9);
  assert.equal(names[H.matchName("a Willow logs da", names, tris).i], "Willow logs");
});

// Real GE history screenshots (PC, the game's own scale), stored as raw RGBA
const zlib = require("zlib"), fs = require("fs"), path = require("path");
const SHOTS = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "ge-history.json.gz"))).toString());
const read = (k) => { const s = SHOTS[k], px = Buffer.from(s.rgba, "base64"), m = H.textMask(px, s.w, s.h); return { unit: H.fontUnit(m, s.w, s.h), rows: H.readMask(m, s.w, s.h) }; };
const expect = {
  a: [["sell", 141, 899, 126759], ["buy", 370, 269, 99530], ["sell", 107, 418, 44726], ["buy", 500, 261, 130500]],
  b: [["sell", 10, 16995, 169950], ["sell", 8, 5097, 40776]],
  c: [["buy", 140, 1016, 142240], ["sell", 3500, 59, 206500], ["buy", 50, 4909, 245450]],
  d: [["sell", 90, 349, 31410]]
};
for (const [k, rows] of Object.entries(expect)) test("pixel reader: screenshot " + k + " reads every row exactly", () => {
  const r = read(k);
  assert.equal(r.unit, 1);
  assert.deepEqual(r.rows.map((x) => [x.side, x.qty, x.each, x.total]), rows);
  for (const x of r.rows) { assert.equal(x.check, false); assert.ok(x.nameBox[2] > x.nameBox[0] && x.nameBox[3] > x.nameBox[1]); }
});

test("pixel reader: a phone-style 2x screenshot reads the same after scaling back", () => {
  const s = SHOTS.d, px = Buffer.from(s.rgba, "base64"), W = s.w * 2, Hh = s.h * 2, big = Buffer.alloc(W * Hh * 4);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) px.copy(big, (y * W + x) * 4, ((y >> 1) * s.w + (x >> 1)) * 4, ((y >> 1) * s.w + (x >> 1)) * 4 + 4);
  const m = H.textMask(big, W, Hh), u = H.fontUnit(m, W, Hh);
  assert.equal(u, 2);
  const w2 = Math.floor(W / u), h2 = Math.floor(Hh / u), d = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) d[y * w2 + x] = m[(y * u + 1) * W + x * u + 1];
  assert.deepEqual(H.readMask(d, w2, h2).map((x) => [x.side, x.qty, x.each, x.total]), expect.d);
});
