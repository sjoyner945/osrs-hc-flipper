"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const C = require("../tools/combine.js"), T = require("../tools/trades.js");
const names = [...new Set(C.RECIPES.flatMap((r) => [r.out, ...r.parts.map((p) => p[0]), ...(r.runes || []).map((p) => p[0])]))], map = {}; names.forEach((n, i) => { map[i + 1] = { n }; });
const id = (n) => String(names.indexOf(n) + 1), R = C.indexed(map), rec = (k) => R.find((r) => r.key === k);
const b = (uuid, n, qty, price, t, x) => Object.assign({ uuid, id: id(n), acct: "A", buy: true, qty, asked: qty, price, start: t, at: t, closed: true }, x), s = (uuid, n, qty, price, t, x) => b(uuid, n, qty, price, t, Object.assign({ buy: false }, x));
test("recipes: every item found, prices per go", () => {
  assert.equal(R.length, C.RECIPES.length);
  const P = { "Fire element staff crown": [8000, 8200], "Ice element staff crown": [4500, 4700], Battlestaff: [8, 10], "Twinflame staff": [13000, 13300] }, block = {};
  for (const n in P) block[id(n)] = { avgLowPrice: P[n][0], lowPriceVolume: 5, avgHighPrice: P[n][1], highPriceVolume: 9 };
  const x = C.price(rec("twinflame"), [block], {}); assert.deepEqual([x.cost, x.patient, x.typical, x.perDay, x.old], [12508, 792, 441, 14, false]);
  assert.equal(C.price(rec("trident"), [block], {}), null);
  const y = C.price(rec("cannonball"), [{ [id("Steel bar")]: { avgLowPrice: 700, lowPriceVolume: 100 }, [id("Steel cannonball")]: { avgHighPrice: 260, highPriceVolume: 200 } }], {}); assert.deepEqual([y.patient, y.perDay], [340, 50]);
});
test("whoCan: by the hiscores", () => {
  const sk = { A: { skills: { crafting: { level: 70 } } }, B: { skills: { crafting: { level: 1 } } } };
  assert.deepEqual(C.whoCan(rec("trident"), ["A", "B"], sk).can, ["A"]); assert.deepEqual(C.whoCan(rec("twinflame"), ["A", "B"], sk).can, ["A", "B"]);
  assert.deepEqual(C.whoCan(rec("zombieaxe"), ["A", "B"], sk).can, []);
});
test("withMade: a staff sold takes the cost of its parts, and only the parts used go", () => {
  const parts = [b("f", "Fire element staff crown", 2, 8000, 100), b("i", "Ice element staff crown", 1, 4500, 200), b("c", "Battlestaff", 50, 8, 300)], sale = s("x", "Twinflame staff", 1, 13300, 900);
  const o = C.withMade(parts.concat(sale), [], R, T.flipsOf), f = T.matchedSales(o);
  assert.deepEqual([f.length, f[0].profit], [1, 13300 - 12508]);
  assert.deepEqual(o.filter((x) => x.buy && !x.made).map((x) => [x.uuid, x.qty]), [["f", 1], ["c", 49]]);
  assert.equal(C.withMade(parts.slice(0, 2).concat(sale), [], R, T.flipsOf).some((x) => x.made), false);                      // a part missing
  assert.equal(C.withMade(parts.concat(b("own", "Twinflame staff", 1, 13000, 50), sale), [], R, T.flipsOf).some((x) => x.made), false);   // bought as it is
  assert.equal(C.withMade(parts.map((p) => Object.assign({}, p, { acct: "B" })).concat(sale), [], R, T.flipsOf).some((x) => x.made), false);
  const l = C.withMade(parts, [Object.assign(s("y", "Twinflame staff", 0, 13300, 900), { asked: 1, closed: false })], R, T.flipsOf); assert.equal(l.filter((x) => x.made).length, 1);   // listed
  const ps = C.withMade(parts.concat(s("cs", "Ice element staff crown", 1, 4700, 400), sale), [], R, T.flipsOf); assert.equal(ps.some((x) => x.made), false);          // the crown was sold on
  const cb = C.withMade([b("bar", "Steel bar", 10, 700, 100), s("cb", "Steel cannonball", 40, 260, 900)], [], R, T.flipsOf); assert.deepEqual(T.matchedSales(cb).map((x) => [x.qty, x.profit]), [[40, 3400]]);
});
