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
