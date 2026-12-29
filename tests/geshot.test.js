const test = require("node:test"), assert = require("node:assert");
const G = require("../ge-shot.js");

test("ge-shot: numbers as the GE shows them", () => {
  assert.deepEqual(G.numberOf("17,001"), { n: 17001, approx: false });
  assert.deepEqual(G.numberOf("464.3K"), { n: 464300, approx: true });
  assert.deepEqual(G.numberOf("12M"), { n: 12000000, approx: true });
  assert.equal(G.numberOf("1,0x3"), null);
});

test("ge-shot: finds slot progress bars and skips solid dark areas", () => {
  const w = 600, h = 300, px = new Uint8ClampedArray(w * h * 4);
  const set = (x, y, r, g, b) => { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, 70, 62, 50);   // slot brown
  const bar = (x0, y0, L, fill) => { const H = Math.round(0.14 * L);
    for (let x = x0; x <= x0 + L; x++) for (const y of [y0, y0 + 1, y0 + H, y0 + H + 1]) set(x, y, 20, 18, 14);
    for (let y = y0 + 2; y < y0 + H; y++) for (let x = x0 + 1; x < x0 + L; x++) set(x, y, ...(x - x0 < fill * L ? [230, 140, 30] : [55, 48, 38])); };
  bar(20, 200, 220, 0.5); bar(270, 200, 220, 0);
  for (let y = 20; y < 80; y++) for (let x = 20; x < 400; x++) set(x, y, 10, 10, 10);   // a dark block, not a bar
  const bars = G.findBars(px, w, h);
  assert.equal(bars.length, 2);
  const r = G.read(px, w, h);
  assert.equal(r.slots.length, 2);
  assert.ok(Math.abs(r.slots[0].fill - 0.5) < 0.06); assert.equal(r.slots[0].colour, "orange");
  assert.equal(r.slots[1].fill, 0);
  assert.deepEqual(r.slots.map((s) => s.slot), [0, 1]);
});

test("Dec 18: 1.5M read without its dot, and a buy of one (no number, picture marks)", () => {
  assert.equal(G.fixPrice("15M"), "1.5M"); assert.equal(G.fixPrice("123M"), "12.3M"); assert.equal(G.fixPrice("4643K"), "464.3K");
  assert.equal(G.fixPrice("1.5M"), "1.5M"); assert.equal(G.fixPrice("3,087"), "3,087"); assert.equal(G.fixPrice("999K"), "999K");
  assert.equal(G.cleanQty(",7"), ""); assert.equal(G.cleanQty(".1"), ""); assert.equal(G.cleanQty("869"), "869");
});

test("Dec 19: the History window is found when its bottom border runs on into the inventory panel's edge", () => {
  const w = 600, h = 300, px = new Uint8ClampedArray(w * h * 4).fill(200);
  const line = (y, x0, x1) => { for (let x = x0; x <= x1; x++) { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = 20; } };
  line(50, 100, 360); line(51, 100, 360); line(250, 100, 520); line(251, 100, 520);   // the bottom line runs on to x 520
  const win = G.findWindow(px, w, h);
  assert.ok(win); assert.equal(win.x0, 100); assert.equal(win.x1, 360); assert.equal(win.y0, 50); assert.ok(win.y1 >= 250);
});

test("ge-shot: the History window is the pair of borders matching at both ends, not black sky lined up on one side", () => {
  const w = 1600, h = 746, px = new Uint8ClampedArray(w * h * 4);
  const set = (x, y, v) => { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, y < 72 && x >= 457 && x <= 1321 ? 5 : 120);   // sky
  for (let x = 461; x <= 1164; x++) { set(x, 240, 5); set(x, 680, 5); }   // the window's top and bottom borders
  for (let x = 1165; x <= 1168; x++) set(x, 680, 5);
  const win = G.findWindow(px, w, h);
  assert.equal(win.y0, 240); assert.equal(win.y1, 680); assert.equal(win.x0, 461);
});

test("Dec 20: stack numbers on gold pictures (coins 1,664K and 51,913, Gold ore 3418, Teak plank 463) read right", () => {
  // crops of the number areas from Sam's 20 Dec Flipping Hal screenshots (tests/fixtures/ge-shot-dec20.json.gz: the
  // box read() looks in, or for coins its left part); no names or chat in them
  const zlib = require("node:zlib"), fs = require("node:fs"), path = require("node:path");
  const crops = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "ge-shot-dec20.json.gz"))));
  for (const c of crops) {
    const px = new Uint8ClampedArray(zlib.inflateSync(Buffer.from(c.data, "base64"))), box = [0, 0, c.W - 1, c.H - 1];
    if (c.kind === "qty") {
      const g = G.readQty(px, c.W, c.H, box, c.L, G.TEMPLATES);
      assert.equal(G.readWord(g.words[0], G.TEMPLATES.stack), c.want, c.shot + " slot " + c.slot);
    } else {
      const coins = G.readCoins(px, c.W, c.H, box, c.L, G.TEMPLATES);
      assert.equal(coins && coins.text, c.want, c.shot + " coins");
    }
  }
});
test("Dec 24: one item has no number (ring, wand and tome pictures aren't digits), and 19M coins in green", () => {
  // crops from Sam's 24 Dec Flipping Hal screenshots: number areas only
  const zlib = require("node:zlib"), fs = require("node:fs"), path = require("node:path");
  const crops = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "ge-shot-dec24.json.gz"))));
  for (const c of crops) {
    const px = new Uint8ClampedArray(zlib.inflateSync(Buffer.from(c.data, "base64"))), box = [0, 0, c.W - 1, c.H - 1];
    if (c.kind === "qty") { const g = G.readQty(px, c.W, c.H, box, c.L, G.TEMPLATES); assert.equal(g.words.length ? G.readWord(g.words[0], G.TEMPLATES.stack) : "", c.want, c.shot); }
    else { const coins = G.readCoins(px, c.W, c.H, box, c.L, G.TEMPLATES); assert.equal(coins && coins.text, c.want, c.shot + " coins"); assert.equal(coins.n, 19e6); }
  }
});
test("Dec 25: the coins are found in any place of the bag, and faint digits read", () => {
  const zlib = require("node:zlib"), fs = require("node:fs"), path = require("node:path");   // crops of the bag's top two rows only
  for (const c of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "ge-shot-dec25.json.gz"))))) {
    const px = new Uint8ClampedArray(zlib.inflateSync(Buffer.from(c.data, "base64"))), cell = G.coinCell(px, c.W, c.H, { x0: 460 - c.x0, y0: 346 - c.y0, W: 1020, H: 638 });
    assert.ok(cell, c.want); assert.equal(G.readCoins(px, c.W, c.H, cell, 224, G.TEMPLATES).text, c.want);
  }
});
test("Dec 26: an 8 over a flask or the coins, and the bag's stacks", () => {
  const zlib = require("node:zlib"), fs = require("node:fs"), path = require("node:path");
  for (const c of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", "ge-shot-dec26.json.gz"))))) {
    const px = new Uint8ClampedArray(zlib.inflateSync(Buffer.from(c.data, "base64")));
    if (c.kind === "qty") { assert.equal(G.readWord(G.readQty(px, c.W, c.H, [0, 0, c.W - 1, c.H - 1], c.L, G.TEMPLATES).words[0], G.TEMPLATES.stack), c.want); continue; }
    if (c.kind === "hist") { assert.equal(G.readHistory(px, c.W, c.H).rows.length, c.rows); continue; }   // the half-hidden sixth row (Coal) is left out
    const win = { x0: 460 - c.x0, y0: 346 - c.y0, W: 1020, H: 638 };
    assert.equal(G.readCoins(px, c.W, c.H, G.coinCell(px, c.W, c.H, win), c.L, G.TEMPLATES).text, c.want);
    assert.deepEqual(G.bagStacks(px, c.W, c.H, win, c.L, G.TEMPLATES), c.bag);
  }
});

test("Dec 28: the game in half of a split phone screen is found, made bigger and read", () => {
  const raw = require("zlib").gunzipSync(require("fs").readFileSync(require("path").join(__dirname, "fixtures/ge-split-dec28.rgb.gz"))), cw = 875, ch = 562, w = 1080, h = 2340;
  const page = (n) => { const px = new Uint8ClampedArray(w * h * 4).fill(120); let i = n * cw * ch * 3;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const o = ((1310 + y) * w + 90 + x) * 4; px[o] = raw[i++]; px[o + 1] = raw[i++]; px[o + 2] = raw[i++]; px[o + 3] = 255; } return px; };
  const load = (n) => { const px = page(n), k = G.kindOf(px, w, h); return { k, z: G.enlarge(px, w, h, k.win) }; };
  const a = load(0), r = G.read(a.z.px, a.z.w, a.z.h, G.SMALL, "warm"); assert.equal(a.k.kind, "offers");
  assert.deepEqual(r.slots.filter((s) => s.slot !== 3).map((s) => [s.side, s.asked, s.price]), [["buy", 2575, 652], ["buy", 2, 790000], ["buy", 1, 1000000], ["sell", 783, 172], ["sell", 200, 4761], ["sell", 3000, 712], ["sell", 15000, 10]]);
  assert.equal(r.slots[3].price, 14705); assert.equal(r.slots[3].check, true);      // its number is half hidden by the jar
  assert.ok(Math.abs(r.slots[6].fill * 3000 - 94) < 20); assert.equal(r.coins.text, "1721K");
  const b = load(1), H = G.readHistory(b.z.px, b.z.w, b.z.h, G.SMALL, null, true, "warm"); assert.equal(b.k.kind, "history");
  assert.deepEqual(H.rows.map((x) => [x.side, x.qty, x.total, x.each]), [["buy", 783, 90828, 116], ["buy", 2932, 1938052, 661], ["sell", 1, 417163, 417163], ["buy", 68, 44472, 654], ["buy", 200, 814400, 4072]]);
  assert.equal(G.enlarge(new Uint8ClampedArray(4), 1, 1, { W: 1020 }), null);
});

test("Dec 29: a window that moved since the last screenshot is found again, not read at the old place", () => {
  // two real History screenshots, cut to 1120 x 650 from (380, 340), their first two rows; the rest of the screen is blank here
  const raw = require("zlib").gunzipSync(require("fs").readFileSync(require("path").join(__dirname, "fixtures/ge-moved-dec29.rgb.gz"))), cw = 1120, ch = 650, w = 2340, h = 1080;
  const shot = (k) => { const px = new Uint8ClampedArray(w * h * 4).fill(120); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let c = 0; c < 3; c++) px[((y + 340) * w + x + 380) * 4 + c] = raw[(k * cw * ch + y * cw + x) * 3 + c]; return px; };
  const usual = { w, h, win: { x0: 460, x1: 1480, y0: 346, y1: 984, W: 1020, H: 638 } }, left = { w, h, win: { x0: 390, x1: 1411, y0: 347, y1: 984, W: 1021, H: 637 } };
  const read = (k, hint) => { const r = G.readHistory(shot(k), w, h, null, hint); return [Math.round(r.win.x0 / 10) * 10].concat(r.rows.slice(0, 2).map((x) => x.side + " " + x.qty + " " + x.each)); };
  // the game 70 px further left (105 Snapdragon seeds bought, read as sold); then one whose borders run on into black at the left
  for (const hint of [null, usual, left]) {
    assert.deepEqual(read(0, hint), [390, "sell 2255 811", "buy 105 70601"]);
    assert.deepEqual(read(1, hint), [460, "sell 7431 723", "buy 7431 709"]);
  }
});

test("Dec 29: the lines of a slot's name are cut apart where they touch", () => {
  // two real names, 170 x 90 each: "Dragon / boots" (the g touches the b) and "Adamantite / ore" (a gap between)
  const raw = require("zlib").gunzipSync(require("fs").readFileSync(require("path").join(__dirname, "fixtures/ge-names-dec29.rgb.gz"))), w = 170, h = 90;
  for (let k = 0; k < 2; k++) {
    const px = new Uint8ClampedArray(w * h * 4).fill(255); for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) px[i * 4 + c] = raw[(k * w * h + i) * 3 + c];
    const l = G.nameLines(px, w, h, [20, 2, 168, 88], 224);
    assert.equal(l.length, 2); assert.ok(l[0][3] <= l[1][1] + 2 && l[1][1] - l[0][1] >= 17 && l[1][1] - l[0][1] <= 23, JSON.stringify(l));
  }
  assert.deepEqual(G.nameLines(new Uint8ClampedArray(40 * 40 * 4), 40, 40, [0, 0, 39, 39], 224), []);
});

test("Dec 29: the window is found by a black part of the map (its lower border runs on into the black)", () => {
  // a real History screenshot, cut to 1400 x 660 from (300, 340), its first two rows
  const raw = require("zlib").gunzipSync(require("fs").readFileSync(require("path").join(__dirname, "fixtures/ge-black-dec29.rgb.gz"))), cw = 1400, ch = 660, w = 2340, h = 1080;
  const px = new Uint8ClampedArray(w * h * 4).fill(120); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let c = 0; c < 3; c++) px[((y + 340) * w + x + 300) * 4 + c] = raw[(y * cw + x) * 3 + c];
  const left = { w, h, win: { x0: 390, x1: 1411, y0: 347, y1: 984, W: 1021, H: 637 } };
  for (const hint of [null, left]) { const k = G.kindOf(px, w, h, hint); assert.equal(k && k.kind, "history"); assert.ok(Math.abs(k.win.x0 - 460) <= 4);
    assert.deepEqual(G.readHistory(px, w, h, null, hint).rows.slice(0, 2).map((x) => x.side + " " + x.qty + " " + x.each), ["sell 1 2235506", "sell 6403 678"]); }
});
