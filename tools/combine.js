// Dec 26 (Sam: "is there good money to be made in combining items - eg twin flame staff ... which I have skills for", then
// "yeh" to adding them to the screener): things made from parts bought on the GE, for the page's Combine tab.
// RECIPES: { key, out, n (made per go, 1), parts [[item, each]], cost (gp a go), lvl [skill, level] or null, note, rate
// (goes an hour by hand, where making takes the time) }. Requirements are the wiki's (Dec 26). Works in the browser (window.Combine) and Node.
(function () {
"use strict";
const RECIPES = [
  { key: "twinflame", out: "Twinflame staff", parts: [["Fire element staff crown", 1], ["Ice element staff crown", 1], ["Battlestaff", 1]], note: "Buy both crowns before the battlestaff." },
  { key: "bloodmoon", out: "Blood Moon armour set", parts: [["Blood Moon chestplate", 1], ["Blood Moon tassets", 1], ["Dual macuahuitl", 1], ["Blood Moon helm", 1]], note: "Swap at the GE clerk (Sets). Few sets sell a day." },
  { key: "mystic", out: "Mystic set (blue)", parts: [["Mystic robe top", 1], ["Mystic robe bottom", 1], ["Mystic boots", 1], ["Mystic hat", 1], ["Mystic gloves", 1]], note: "Swap at the GE clerk (Sets)." },
  { key: "cannon", out: "Dwarf cannon set", parts: [["Cannon base", 1], ["Cannon stand", 1], ["Cannon barrels", 1], ["Cannon furnace", 1]], note: "Swap at the GE clerk (Sets)." },
  { key: "mahogany", out: "Mahogany plank", parts: [["Mahogany logs", 1]], cost: 1500, rate: 1300, note: "Sawmill, 1,500 gp each. Takes trips." },
  { key: "teak", out: "Teak plank", parts: [["Teak logs", 1]], cost: 500, rate: 1300, note: "Sawmill, 500 gp each. Takes trips." },
  { key: "trident", out: "Uncharged toxic trident", parts: [["Magic fang", 1], ["Uncharged trident", 1]], lvl: ["crafting", 59], note: "Needs a chisel. Few sell a day." },
  { key: "glory", out: "Amulet of glory", parts: [["Dragonstone amulet", 1]], runes: [["Cosmic rune", 1], ["Water rune", 15], ["Earth rune", 15]], cost: 0, fee: 300, lvl: ["magic", 68], rate: 1500, note: "Enchant it. Runes are in the cost." },
  { key: "cannonball", out: "Steel cannonball", n: 4, parts: [["Steel bar", 1]], lvl: ["smithing", 35], rate: 600, note: "Needs an ammo mould and part of the Dwarf Cannon quest." },
  { key: "zombieaxe", out: "Zombie axe", parts: [["Broken zombie axe", 1]], lvl: ["smithing", 70], note: "Repair it on an anvil." },
  { key: "blowpipe", out: "Toxic blowpipe (empty)", parts: [["Tanzanite fang", 1]], lvl: ["fletching", 53], note: "Needs a chisel. Few fangs sell a day." }
];
// the recipes with item ids, from the item map ({ id: { n } }); one with an item the map lacks is left out
function indexed(map) {
  const by = {}; for (const id in map) by[map[id].n] = id;
  const ids = (l) => (l || []).map(([n, q]) => ({ id: by[n], name: n, q }));
  return RECIPES.map((r) => Object.assign({}, r, { n: r.n || 1, outId: by[r.out], ins: ids(r.parts), rs: ids(r.runes) })).filter((r) => r.outId && r.ins.concat(r.rs).every((p) => p.id));
}
// an item's going rates over the last 24 hourly blocks: { lo, hi (the middle price by volume on each side), vol }; with
// nothing traded, the latest trades (old: true); null when it never has
function rates(id, blocks, latest) {
  const mid = (l) => { l.sort((a, b) => a[0] - b[0]); const T = l.reduce((s, x) => s + x[1], 0); let c = 0; for (const x of l) { c += x[1]; if (c >= T / 2) return x[0]; } return null; };
  const h = [], l = []; let vol = 0;
  for (const b of blocks || []) { const x = b && b[id]; if (!x) continue;
    if (x.avgHighPrice && x.highPriceVolume) { h.push([x.avgHighPrice, x.highPriceVolume]); vol += x.highPriceVolume; }
    if (x.avgLowPrice && x.lowPriceVolume) { l.push([x.avgLowPrice, x.lowPriceVolume]); vol += x.lowPriceVolume; } }
  let p = [mid(h), mid(l)].filter((x) => x > 0); const L = (latest && latest[id]) || {}, old = !p.length;
  if (old) p = [L.high, L.low].filter((x) => x > 0); if (!p.length) return null;
  return { lo: Math.round(Math.min(...p)), hi: Math.round(Math.max(...p)), vol, old };
}
// one recipe at those rates, per go: pay (each part bought at the low side), sell (the high side), patient (that profit),
// typical (middle prices both ways), perDay (goes the day's trade in its scarcest item would cover), thin
function price(r, blocks, latest) {
  const R = (id) => rates(id, blocks, latest), o = R(r.outId), ps = r.ins.map((p) => ({ id: p.id, name: p.name, q: p.q, r: R(p.id) })), rs = r.rs.map((p) => ({ q: p.q, r: R(p.id) }));
  if (!o || ps.some((p) => !p.r) || rs.some((p) => !p.r)) return null;
  const extra = (r.cost || 0) + rs.reduce((s, p) => s + p.q * p.r.hi, 0), lo = ps.reduce((s, p) => s + p.q * p.r.lo, 0) + extra, hi = ps.reduce((s, p) => s + p.q * p.r.hi, 0) + extra;
  return { r, parts: ps, out: o, extra: Math.round(extra), cost: Math.round(lo), patient: Math.round(o.hi * r.n - lo), typical: Math.round(((o.hi + o.lo) * r.n - lo - hi) / 2),
    perDay: Math.floor(Math.min(o.vol / r.n, ...ps.map((p) => p.r.vol / p.q))), old: o.old || ps.some((p) => p.r.old) };
}
// who can make it: { can: [accounts], best: { acct, level } the nearest one when none can }; skills: the hiscores' accounts
function whoCan(r, accts, skills) {
  if (!r.lvl) return { can: accts.slice(), best: null };
  const lv = (a) => { const s = skills && skills[a] && skills[a].skills && skills[a].skills[r.lvl[0]]; return s ? s.level : 0; };
  const l = accts.map((a) => ({ acct: a, level: lv(a) })).sort((a, b) => b.level - a.level);
  return { can: l.filter((x) => x.level >= r.lvl[1]).map((x) => x.acct), best: l[0] || null };
}
// what was made and then sold or listed never has a buy of its own: it's given one, at what its parts cost (their oldest
// units bought in the two weeks before and not sold as they are, same account), and those units are taken off the parts'
// buys. So the log shows the profit of the whole thing, and the parts don't sit in "Bought, not listed".
// flipsOf is Trades.flipsOf; returns the offers with made ones added ({ made: key, from: [part names] }) and parts reduced
function withMade(offers, open, recipes, flipsOf) {
  const list = offers || [], outs = new Map(recipes.map((r) => [String(r.outId), r])); if (!list.some((o) => !o.buy && outs.has(String(o.id))) && !(open || []).some((o) => !o.buy && outs.has(String(o.id)))) return list;
  const parts = new Set(recipes.flatMap((r) => r.ins.map((p) => String(p.id)))), rel = list.filter((o) => outs.has(String(o.id)) || parts.has(String(o.id)));
  const used = new Map(), sold = new Map(), add = (m, k, n) => m.set(k, (m.get(k) || 0) + n), K = (o) => (o.acct || "") + "|" + o.id;
  for (const f of flipsOf(rel, (p) => p)) { add(used, f.buyUuid, f.qty); add(sold, f.saleUuid, f.qty); }
  const left = new Map(); for (const o of rel) if (o.buy && o.qty > 0) left.set(o, o.qty - (used.get(o.uuid) || 0));
  // listings of an item as it is take its newest units first
  for (const o of open || []) if (!o.buy && (outs.has(String(o.id)) || parts.has(String(o.id)))) { let n = Math.max(0, (o.asked || 0) - (o.qty || 0));
    if (!n) continue; for (const b of [...left.keys()].filter((b) => K(b) === K(o)).sort((a, b_) => (b_.at || 0) - (a.at || 0))) { const t = Math.min(n, left.get(b)); left.set(b, left.get(b) - t); n -= t; if (!n) break; }
    if (n && outs.has(String(o.id))) add(sold, "need|" + o.uuid, n); }
  const need = rel.filter((o) => !o.buy && o.qty > 0 && outs.has(String(o.id))).map((o) => ({ o, n: o.qty - (sold.get(o.uuid) || 0), t: o.at || o.start }))
    .concat((open || []).filter((o) => sold.has("need|" + o.uuid)).map((o) => ({ o, n: sold.get("need|" + o.uuid), t: Infinity }))).filter((x) => x.n > 0).sort((a, b) => a.t - b.t);
  const made = [], took = new Map();
  for (const { o, n, t } of need) {
    const r = outs.get(String(o.id)), T = isFinite(t) ? t : Math.max(o.start || 0, o.at || 0) || Date.now() / 1000;
    const lots = r.ins.map((p) => [...left.keys()].filter((b) => String(b.id) === String(p.id) && (b.acct || "") === (o.acct || "") && left.get(b) > 0 && (b.start || b.at) <= T && T - (b.at || b.start) <= 14 * 86400).sort((a, b) => (a.at || 0) - (b.at || 0)));
    const go = Math.min(Math.ceil(n / r.n), ...lots.map((l, i) => Math.floor(l.reduce((s, b) => s + left.get(b), 0) / r.ins[i].q))); if (!(go > 0)) continue;
    let cost = go * ((r.cost || 0) + (r.fee || 0)), at = 0;
    lots.forEach((l, i) => { let m = go * r.ins[i].q; for (const b of l) { const k = Math.min(m, left.get(b)); if (!k) continue; left.set(b, left.get(b) - k); add(took, b, k); cost += k * b.price; at = Math.max(at, b.start || b.at || 0); m -= k; if (!m) break; } });
    const q = go * r.n; made.push({ uuid: "made-" + o.uuid, id: String(o.id), name: r.out, buy: true, qty: q, asked: q, price: Math.round(100 * cost / q) / 100, start: at, at, state: "BOUGHT", closed: true, acct: o.acct, made: r.key, from: r.ins.map((p) => p.name) });
  }
  if (!made.length) return list;
  return list.map((o) => took.has(o) ? (o.qty > took.get(o) ? Object.assign({}, o, { qty: o.qty - took.get(o), madeInto: took.get(o) }) : null) : o).filter(Boolean).concat(made);
}
const API = { RECIPES, indexed, rates, price, whoCan, withMade };
if (typeof module !== "undefined" && module.exports) module.exports = API; else window.Combine = API;
})();
