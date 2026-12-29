/* Edd's real trades (Dec 7). His Flipping Utilities file (one per account; Hardcore accounts sit in an "hc" folder) is
   posted by a cron job on his PC to tools/trades-receiver.gs, which keeps it in Sam's Drive. The backtest reads it back
   (TRADES_URL secret = the receiver's /exec URL with the read key) and turns it into flips: each sale is matched
   newest first against earlier buys of the same item, and each buy is matched to the screener's latest record for
   that item before the offer started. Only an aggregate summary is written to the public data branch, never the trades.

   Flipping Utilities offer fields (their short JSON names): b buy?, id item, cQIT quantity filled so far, tQIT quantity
   asked, p price per item (average so far), t time of this update (ms), tradeStartedAt (ms), st state (BUYING, BOUGHT,
   SELLING, SOLD, CANCELLED_BUY, CANCELLED_SELL), uuid one per offer. Each offer appears once per update; the last
   update per uuid is its final state. */

(function () {
const CLOSED = new Set(["BOUGHT", "SOLD", "CANCELLED_BUY", "CANCELLED_SELL"]);

// every offer in the file, at its latest state
function offersOf(file) {
  const last = new Map();
  const add = (o) => { if (!o || !o.uuid) return; const prev = last.get(o.uuid); if (!prev || (o.t || 0) >= (prev.t || 0)) last.set(o.uuid, o); };
  for (const tr of file.trades || []) for (const o of (tr.h && tr.h.sO) || []) add(Object.assign({ name: tr.name }, o));
  for (const k in file.lastOffers || {}) add(file.lastOffers[k]);
  return [...last.values()].map((o) => ({ uuid: o.uuid, id: String(o.id), name: o.name || null, buy: !!o.b, qty: o.cQIT || 0, asked: o.tQIT || 0,
    price: o.p || 0, start: Math.round((o.tradeStartedAt || o.t || 0) / 1000), at: Math.round((o.t || 0) / 1000), state: o.st || "", closed: CLOSED.has(o.st) }))
    .filter((o) => o.qty > 0).sort((a, b) => a.start - b.start || a.at - b.at);
}

// open GE offers now, unfilled ones included (Dec 8, "Edd's offers" panel): the file's current slots (lastOffers) when it
// has them, else every offer whose latest state is still BUYING or SELLING. A later closed event for the same offer wins.
const OPEN = new Set(["BUYING", "SELLING"]);
function openOffersOf(file) { return slotOffersOf(file).filter((o) => OPEN.has(o.state) && o.asked > o.qty); }
// Dec 12: each GE slot's latest offer in the file, finished ones included (state BOUGHT, SOLD or CANCELLED_…), with
// at = when Flipping Utilities last saw it change; reconcileSlots uses it to tell a stale RuneLite slot from a new one
function slotOffersOf(file) {
  const conv = (o, slot) => ({ uuid: o.uuid, id: String(o.id), name: o.name || null, slot: o.s != null ? +o.s : slot == null ? null : +slot, buy: !!o.b, qty: o.cQIT || 0,
    asked: o.tQIT || 0, price: o.p || 0, start: Math.round((o.tradeStartedAt || o.t || 0) / 1000), at: Math.round((o.t || 0) / 1000), state: o.st || "" });
  const last = new Map();
  for (const tr of file.trades || []) for (const o of (tr.h && tr.h.sO) || []) if (o && o.uuid) { const p = last.get(o.uuid); if (!p || (o.t || 0) >= (p.t || 0)) last.set(o.uuid, Object.assign({ name: tr.name }, o)); }
  const slots = file.lastOffers || {}, keys = Object.keys(slots);
  const cand = keys.length ? keys.map((k) => { const o = slots[k], h = o && o.uuid && last.get(o.uuid); return conv(h && (h.t || 0) > (o.t || 0) ? Object.assign({ name: h.name }, h) : Object.assign({ name: h && h.name }, o), k); })
    : [...last.values()].map((o) => conv(o, null));
  return cand;
}

// RuneLite's own saved GE slots (Dec 8). Flipping Utilities doesn't save an offer's price (only the average filled so
// far), but RuneLite's Grand Exchange plugin keeps each slot's offer in its settings file, written at least every 5
// minutes. Edd's PC sends just those lines (tools/ge-slots.sh) as ge-slots.json { at, lines }:
//   geoffer.rsprofile.<profile>.<slot>={"itemId":…,"quantitySold":…,"totalQuantity":…,"price":…,"spent":…,"state":"BUYING"}
//   rsprofile.rsprofile.<profile>.displayName=<account name>
// geSlotsOf returns { slot: { id, price, total, sold, state } } for the profile whose name is one of accounts (the
// Flipping Utilities file names), or the only profile with slots when the file names none; {} marked .none when his
// profile has no slots saved; null (unknown) when his profile can't be told apart.
function unescapeProp(v) { return v.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, "$1"); }
function geSlotsOf(file, accounts, fallback) {   // fallback (default true): a file with no names may be read as this account's
  const names = {}, byProf = {};
  for (const line of (file && file.lines) || []) {
    const m = line.match(/^([^=:\s]+)\s*[=:]\s*(.*)$/); if (!m) continue;
    const k = m[1].split("."), v = unescapeProp(m[2]);
    if (k[0] === "rsprofile" && k[1] === "rsprofile" && k[3] === "displayName") names[k[2]] = v;
    else if (k[0] === "geoffer" && k[1] === "rsprofile" && k.length === 4) { try { (byProf[k[2]] = byProf[k[2]] || {})[+k[3]] = JSON.parse(v); } catch (e) { /* skip */ } }
  }
  const want = new Set((accounts || []).map((a) => String(a).toLowerCase()));
  // Dec 12 (Edd: "rabbit snare keeps coming up"): RuneLite sometimes saves the file with none of the account's slots in
  // it (3 times on 12 Dec, about 5 minutes each), while another profile on the PC still has an old offer saved. The
  // account's own profile is named, so that snapshot says nothing about his slots: null (unknown), never another
  // profile's. The only-profile fallback is kept for files with no names at all.
  const mine = Object.keys(names).filter((p) => want.has(String(names[p]).toLowerCase()));
  const profs = Object.keys(byProf);
  // his profile named but no slots saved: an empty GE, or RuneLite mid-save. Marked none (live advice treats it as
  // unknown; the slot history counts it only if the next snapshot within 15 minutes is empty too, see knownSlots)
  if (mine.length && !mine.some((p) => byProf[p])) { const e = {}; Object.defineProperty(e, "none", { value: true }); return e; }
  // no profile of his can be told apart (none named his, or several unnamed): unknown, so nothing is dropped
  const pick = mine.length ? mine.find((p) => byProf[p]) : fallback !== false && !Object.keys(names).length && profs.length === 1 ? profs[0] : null;
  if (!pick) return null;
  const out = {};
  for (const slot in byProf[pick]) { const o = byProf[pick][slot];
    out[slot] = { id: String(o.itemId), price: o.price || 0, total: o.totalQuantity || 0, sold: o.quantitySold || 0, spent: o.spent || 0, state: o.state || "" }; }
  return out;
}
// Dec 12: the snapshots a slot history can trust, as [{ at, slots }]: unknown ones (null) are skipped, and so is a
// snapshot with none of his slots when one within the next 15 minutes has them again (RuneLite mid-save, seen 3 times
// on 12 Dec around 5 minutes each), so offers aren't ended and restarted across it
function knownSlots(snaps, parse) {
  const all = snaps.map((s) => ({ at: s.at, slots: parse(s) })).filter((v) => v.slots != null);
  return all.filter((v, i) => !v.slots.none || !all.slice(i + 1).some((w) => w.at <= v.at + 900 && !w.slots.none));
}
// Dec 21 (Sam: his "not for flipping" on Flipping Hal's Battlestaff and Water orb was lost when RuneLite's copy of the
// same offers replaced the screenshot's): an offer's place, the same whichever source it came from: account, slot, item
// and side. A screenshot offer's uuid ("shot-<account>-<slot>-<item>-<price>-<b|s>") gives it back for marks made on it.
function offerKey(o) {
  if (o && typeof o === "string") { const m = o.match(/^shot-(.+)-(\d+)-(\d+)-[\d.]+-([bs])$/); return m ? "at:" + m[1] + "|" + m[2] + "|" + m[3] + "|" + m[4] : null; }
  return o && o.slot != null ? "at:" + (o.acct || "") + "|" + o.slot + "|" + o.id + "|" + (o.buy ? "b" : "s") : null;
}
// Dec 21 (Sam: Hal Raiser's board showed 24 offers from as far back as 8 Dec): when the newest slots file says nothing
// for an account (none: his profile named, no slots saved; null: can't tell), what the slot history knows instead.
// RuneLite drops a slot's saved offer once it's collected, so an account whose slots have stayed empty across saves for
// 15 minutes or more has an empty GE from the first empty save ({ slots: {}, at }); a shorter run of empty saves is
// RuneLite mid-save (Dec 12), so the last save that had its slots counts. null when the history knows nothing.
// snaps: [{ at, lines }] as the slot history files hold them; parse: geSlotsOf for the account; nowAt: the newest file's.
function slotsBasis(snaps, parse, nowAt) {
  const all = (snaps || []).filter((s) => s && s.at > 0 && s.at <= nowAt).sort((a, b) => a.at - b.at).map((s) => ({ at: s.at, slots: parse(s) })).filter((v) => v.slots != null);
  let i = all.length - 1, firstNone = null, nNone = 0;
  while (i >= 0 && all[i].slots.none) { firstNone = all[i].at; nNone++; i--; }
  if (firstNone != null && nowAt - firstNone >= 900 && nNone >= 2) return { slots: {}, at: firstNone, empty: true };
  return i >= 0 ? { slots: all[i].slots, at: all[i].at } : null;
}
// the real offer price for each open offer whose slot holds the same item: price becomes the offer's price, avg keeps
// the average filled so far
function applySlots(open, slots) {
  return open.map((o) => { const s = o.slot != null && slots && slots[o.slot];
    return s && s.id === String(o.id) && s.price ? Object.assign({}, o, { avg: o.price || null, price: s.price, listed: true }) : o; });
}

// Dec 9 (Edd): trades made on the mobile app never reach Flipping Utilities, which only runs in RuneLite on his PC, so
// offers he collected or cancelled on mobile stayed in "Your offers". RuneLite's saved slots are rewritten as soon as he
// logs in on the PC, so when they are newer than what the file says about an offer they win: an offer whose slot no
// longer holds it (same item, same side, still buying or selling) is dropped, and an open slot the file doesn't know
// (an offer placed on mobile) is added, marked fromSlots (its start time is unknown: when RuneLite first saw it).
// slotsAt: when the slots were sent (unix seconds). Returns { open, dropped, added }.
// Dec 12 (Edd: "it takes a few minutes until it tells me the new price to list"): RuneLite saves its slots only about
// every 5 minutes, but Flipping Utilities records a finished offer within a minute. An open RuneLite slot the file
// doesn't list as open was added back as "placed on mobile", so a finished buy stayed "buying" (not in To list) and a
// finished sale stayed "selling" until RuneLite saved again. latest (slotOffersOf, all files): when the file saw that
// slot change after RuneLite's copy was taken (at ≥ slotsAt − 90 s; the copy is sent within a minute of RuneLite saving
// it), the file is newer and the slot isn't added. Returns { open, dropped, added, stale }.
function reconcileSlots(open, slots, slotsAt, latest) {
  if (!slots || !slotsAt || slots.none) return { open, dropped: 0, added: 0, stale: 0 };   // Dec 12: none of his slots saved: unknown
  const side = (st) => /^BUY/.test(st) ? "buy" : /^SELL|^SOLD/.test(st) ? "sell" : "", used = new Set(), out = [];
  let dropped = 0;
  for (const o of applySlots(open, slots)) {
    let k = o.slot != null && slots[o.slot] ? String(o.slot) : null;
    const want = o.buy ? "buy" : "sell", fits = (x) => x && x.id === String(o.id) && side(x.state) === want;
    if (!k || !fits(slots[k])) k = Object.keys(slots).find((j) => !used.has(j) && fits(slots[j]) && OPEN.has(slots[j].state)) || null;
    const x = k ? slots[k] : null;
    if (x && OPEN.has(x.state) && x.total > x.sold) {
      used.add(k);
      // the slots are newer: take their fill count and size
      out.push(slotsAt > (o.at || 0) ? Object.assign({}, o, { slot: +k, qty: Math.max(o.qty, x.sold), asked: x.total, price: x.price || o.price, listed: true }) : o);
    } else if (slotsAt > (o.at || 0) + 60) dropped++;   // finished, collected or cancelled outside RuneLite
    else out.push(o);
  }
  let added = 0, stale = 0;
  for (const k of Object.keys(slots)) {
    const x = slots[k]; if (used.has(k) || !OPEN.has(x.state) || !(x.total > x.sold)) continue;
    if (out.some((o) => o.slot === +k)) continue;
    if ((latest || []).some((o) => o.slot === +k && (o.at || 0) >= slotsAt - 90)) { stale++; continue; }   // the file is newer
    out.push({ uuid: "slot-" + k + "-" + x.id + "-" + x.price + "-" + x.total, id: String(x.id), name: null, slot: +k, buy: side(x.state) === "buy", qty: x.sold, asked: x.total,
      price: x.price, start: slotsAt, at: slotsAt, state: x.state, listed: true, fromSlots: true });
    added++;
  }
  return { open: out, dropped, added, stale };
}

// Dec 9 (Sam): Edd's trades rebuilt from the saved history of RuneLite's GE slots ({ at, lines } snapshots kept by the
// receiver, kind=slots). Flipping Utilities misses offers collected or placed on mobile; the slots show them as soon as
// RuneLite next sees them. One offer = a slot holding the same item, side, price and size while its quantity only
// grows. Returns offers in the shape of offersOf (fromSlots: true): price is the average actually paid or received
// (spent ÷ quantity), start is when the slot history first saw it, at is its last fill. parse(snapshot) -> slots
// (geSlotsOf). Trades placed and collected entirely on mobile never reach the slots, so they can't be here.
function tradesFromSlots(snapshots, parse) {
  const snaps = (snapshots || []).filter((x) => x && typeof x.at === "number").slice().sort((a, b) => a.at - b.at);
  const side = (st) => /^BUY|^BOUGHT|CANCELLED_BUY/.test(st) ? "buy" : /^SELL|^SOLD|CANCELLED_SELL/.test(st) ? "sell" : "";
  const open = {}, out = [];
  const emit = (o) => { if (o.sold > 0) out.push({ uuid: "rl-" + o.slot + "-" + o.first + "-" + o.id, id: o.id, name: null, buy: o.side === "buy", qty: o.sold, asked: o.total,
    price: o.spent > 0 ? Math.round(o.spent / o.sold) : o.price, offerPrice: o.price, start: o.first, at: o.lastFill || o.first, state: o.state, closed: CLOSED.has(o.state), fromSlots: true }); };
  for (const snap of knownSlots(snaps, parse)) {
    const slots = snap.slots;
    for (const k of Object.keys(open)) { const x = slots[k], o = open[k];
      if (!x || x.id !== o.id || side(x.state) !== o.side || x.price !== o.price || x.total !== o.total || x.sold < o.sold) { emit(o); delete open[k]; } }
    for (const k in slots) {
      const x = slots[k], sd = side(x.state); if (!sd || !x.total) continue;
      let o = open[k];
      if (!o) open[k] = o = { slot: +k, id: x.id, side: sd, price: x.price, total: x.total, first: snap.at, sold: 0, spent: 0, lastFill: null, state: x.state };
      if (x.sold > o.sold) o.lastFill = snap.at;
      o.sold = x.sold; o.spent = x.spent || o.spent; o.state = x.state;
    }
  }
  for (const k of Object.keys(open)) emit(open[k]);
  return out.sort((a, b) => a.start - b.start || a.at - b.at);
}

// Dec 9: Flipping Utilities' offers plus the ones only the slot history has. A slot offer that overlaps a file offer
// (same item, side and size, lifetimes within 10 minutes) is the same offer: the file's is kept, taking the slot's
// larger quantity and later fill if the file missed them. Returns { offers, added }.
function mergeSlotTrades(fileOffers, slotOffers) {
  // Dec 14 (Sam: Teak logs showed +269k on a 21k flip): a filled offer left in its slot is only recorded by Flipping
  // Utilities when it is collected or cancelled, which can be long after its last fill (the slots' time), so the same
  // offer with the same size, amount filled and price is matched across up to 4 hours (WIDE), not just 10 minutes
  const out = fileOffers.map((o) => Object.assign({}, o)), SLOP = 600, WIDE = 4 * 3600; let added = 0;
  const near = (o, s, w) => o.start <= s.at + w && (o.at || o.start) >= s.start - w;
  const same = (o, s) => o.qty === s.qty && Math.round(o.price) === Math.round(s.price);
  for (const s of slotOffers || []) {
    const m = out.find((o) => !o.fromSlots && o.id === s.id && o.buy === s.buy && o.asked === s.asked && (near(o, s, SLOP) || (same(o, s) && near(o, s, WIDE))));
    if (m) { if (s.qty > m.qty) { m.qty = s.qty; m.at = Math.max(m.at || 0, s.at); if (!m.price) m.price = s.price; } continue; }
    out.push(s); added++;
  }
  return { offers: out.sort((a, b) => a.start - b.start || a.at - b.at), added };
}

// Dec 12 (Edd: offers should update within seconds). Dink (a Plugin Hub plugin in his RuneLite) posts each GE offer the
// moment it part-fills, finishes or is cancelled (not when placed with nothing filled); the receiver keeps them as lines
// { at, slot (1-8), status, id, qty, priceEach, targetPrice, targetQuantity, player }. dinkOffers turns the lines of the
// given accounts into one offer per slot run (same item, side, offer price and size), in offersOf's shape plus slot,
// offerPrice (the real offer price) and fromDink: price is the average filled so far.
function dinkOffers(lines, accounts) {
  const want = new Set((accounts || []).map((a) => String(a).toLowerCase()));
  const side = (st) => /BUY|BOUGHT/.test(st) ? "buy" : /SELL|SOLD/.test(st) ? "sell" : "";
  const ev = (lines || []).filter((x) => x && typeof x.at === "number" && x.slot >= 1 && side(x.status) && (!x.player || !want.size || want.has(String(x.player).toLowerCase())))
    .slice().sort((a, b) => a.at - b.at);
  const cur = {}, out = [];
  for (const x of ev) {
    const slot = x.slot - 1, sd = side(x.status), id = String(x.id);
    let o = cur[slot];
    if (!o || o.closed || o.id !== id || (o.buy ? "buy" : "sell") !== sd || o.offerPrice !== x.targetPrice || o.asked !== x.targetQuantity) {
      o = cur[slot] = { uuid: "dink-" + slot + "-" + x.at + "-" + id, id, name: null, slot, buy: sd === "buy", qty: 0, asked: x.targetQuantity, price: 0,
        offerPrice: x.targetPrice, start: x.at, at: x.at, state: x.status, closed: false, fromDink: true };
      out.push(o);
    }
    o.qty = Math.max(o.qty, x.qty || 0); o.price = x.priceEach || o.price || x.targetPrice; o.at = x.at; o.state = x.status; o.closed = CLOSED.has(x.status);
  }
  return out;
}
// Dink's offers into the trades (one that matches a file or slot offer, same item, side and size, lifetimes within 10
// minutes, only tops up its quantity) and into the open offers: a slot whose latest Dink message is newer than what the
// open offer last showed (its at) and than RuneLite's copy (slotsAt) is taken from Dink: a finished or cancelled offer
// leaves "Your offers" (its stock goes to To list), a part-filled one gets Dink's quantity and real price, or is added
// if nothing knew of it yet. Returns { offers, open, added, finished }.
function applyDink(offers, open, dOffers, slotsAt) {
  const SLOP = 600, outO = (offers || []).map((o) => Object.assign({}, o)); let added = 0, finished = 0;
  for (const d of dOffers || []) {
    if (!(d.qty > 0)) continue;
    const m = outO.find((o) => !o.fromDink && o.id === d.id && o.buy === d.buy && o.asked === d.asked && o.start <= d.at + SLOP && (o.at || o.start) >= d.start - SLOP);
    if (m) { if (d.qty > m.qty) { m.qty = d.qty; m.at = Math.max(m.at || 0, d.at); if (d.closed) m.closed = true; } continue; }
    outO.push(Object.assign({}, d));
  }
  let outP = (open || []).map((o) => Object.assign({}, o));
  const last = {}; for (const d of dOffers || []) if (!last[d.slot] || d.at >= last[d.slot].at) last[d.slot] = d;
  for (const k in last) {
    const d = last[k]; if (slotsAt && d.at < slotsAt - 90) continue;   // RuneLite's copy is newer
    const i = outP.findIndex((o) => o.slot === d.slot || (o.slot == null && o.id === d.id && o.buy === d.buy));
    const o = i >= 0 ? outP[i] : null;
    if (o && (o.at || 0) > d.at) continue;   // the open offer changed after this message
    if (d.closed) { if (o && o.id === d.id && o.buy === d.buy) { outP.splice(i, 1); finished++; } continue; }
    if (o && o.id === d.id && o.buy === d.buy) outP[i] = Object.assign({}, o, { slot: d.slot, qty: Math.max(o.qty || 0, d.qty), asked: d.asked, price: d.offerPrice || o.price, at: d.at, listed: true });
    else { if (o) outP.splice(i, 1); outP.push(Object.assign({}, d, { price: d.offerPrice, avg: d.price, listed: true })); added++; }
  }
  return { offers: outO.sort((a, b) => a.start - b.start || a.at - b.at), open: outP, added, finished };
}

// Dec 11 (Edd: "it tells me to list ruby bolts even though I've sold them"): a listing can finish and be collected
// while nothing is recording (RuneLite not running on his PC overnight). Flipping Utilities then has no sale, and the
// slot history only sees the listing go. vanishedListings finds them: a sell offer that left the slots while still
// SELLING with some left, with no sale of the item recorded in offers between its last sighting and its going (±10
// minutes), and not relisted within 30 minutes (a quick relist means it was cancelled to change the price). Returns
// [{ key, id, slot, price, total, sold, left, last, gone }]; key is stable, for the tape's edits.
function vanishedListings(snapshots, parse, offers) {
  const snaps = (snapshots || []).filter((x) => x && typeof x.at === "number").slice().sort((a, b) => a.at - b.at);
  const side = (st) => /BUY/.test(st) ? "buy" : /SELL|SOLD/.test(st) ? "sell" : "";
  const seen = knownSlots(snaps, parse);   // Dec 12: skip unknown and mid-save snapshots
  const open = {}, out = [], SLOP = 600, RELIST = 1800;
  const ended = (o, gone) => {
    if (o.side !== "sell" || o.state !== "SELLING" || !(o.total > o.sold)) return;
    // relisted: for sale again within 30 minutes, or (Dec 18, Sam: Rune arrowtips 869 at 299 went at 17:49 and came back as
    // 869 at 181 at 19:35) for exactly the amount left within a day
    const rest = o.total - o.sold;
    const relisted = seen.some((v) => v.at >= gone && v.at <= gone + 86400 && Object.values(v.slots).some((x) => String(x.id) === o.id && side(x.state) === "sell"
      && (v.at <= gone + RELIST || x.total === rest)));
    if (relisted) return;
    const recorded = (offers || []).some((m) => !m.buy && m.id === o.id && (m.at || m.start) >= o.last - SLOP && (m.at || m.start) <= gone + SLOP);
    if (recorded) return;
    out.push({ key: "gap-" + o.slot + "-" + o.last + "-" + o.id, id: o.id, slot: o.slot, price: o.price, total: o.total, sold: o.sold, left: o.total - o.sold, last: o.last, gone });
  };
  for (const { at, slots } of seen) {
    for (const k of Object.keys(open)) { const o = open[k], x = slots[k];
      if (!x || String(x.id) !== o.id || side(x.state) !== o.side || x.price !== o.price || x.total !== o.total || x.sold < o.sold) { ended(o, at); delete open[k]; } }
    for (const k in slots) { const x = slots[k]; if (!x.total || !side(x.state)) continue;
      let o = open[k]; if (!o) open[k] = o = { slot: +k, id: String(x.id), side: side(x.state), price: x.price, total: x.total };
      o.sold = x.sold; o.state = x.state; o.last = at; }
  }
  return out;
}
// units bought at or above a price between two times, from the wiki's hourly timeseries per item ({ id: [{ timestamp,
// avgHighPrice, highPriceVolume }] }, fetched by the page for the few vanished items) or five-minute blocks
// ([{ t, d: { id: [lo, loVol, hi, hiVol] } }], the backtest's archive). null when they don't cover the time.
// Dec 26 (Sam: today's profit went from over 1m to less): the 30-day series comes in 6-hour lumps, read here as single
// hours, so an overnight sale counted or not as the newest lump's average moved. An item can now have several series
// ({ id: [series, ...] }): the finest one that covers the time is used, each lump counted for the part of it inside the
// time. memo (a plain object, kept by the page) holds each answer once its time is well past, so a sale that has counted
// stays counted when only coarser prices (or none) can be had later: { key: [units, step] }
const stepOf = (s) => { let m = Infinity; for (let i = 1; i < s.length; i++) m = Math.min(m, s[i].timestamp - s[i - 1].timestamp); return isFinite(m) && m > 0 ? m : 3600; };
const seenKey = (id, price, t0, t1) => id + "|" + price + "|" + t0 + "|" + t1;
function buyersFromHours(series, memo, now) {
  return (id, price, t0, t1) => {
    const all = (series && series[id]) || [], k = seenKey(id, price, t0, t1), old = memo && memo[k]; let best = null;
    for (const s of Array.isArray(all[0]) ? all : [all]) { if (!s.length || s[0].timestamp > t0) continue; const st = stepOf(s); if (!best || st < best.st) best = { s, st }; }
    if (old && (!best || best.st >= old[1])) return old[0];
    if (!best) return null;
    let v = 0; for (const x of best.s) { const in_ = Math.min(x.timestamp + best.st, t1) - Math.max(x.timestamp, t0);
      if (in_ > 0 && x.avgHighPrice != null && x.avgHighPrice >= price) v += (x.highPriceVolume || 0) * in_ / best.st; }
    v = Math.round(v); if (memo && now && now - t1 > 3600) memo[k] = [v, best.st];
    return v; };
}
// Dec 26: after a login RuneLite can record an offer that was already part filled as a new one, with the same amount
// filled again (Dragon bones 578 of 985 at 4,993, at 11:50 and 11:55), so it counted twice. One never seen to finish,
// followed within 12 hours by the same item, side, price and size with at least as much filled, is the same offer:
// the newer record is kept, from the older one's start
function mergeRepeats(offers) {
  const out = (offers || []).slice().sort((a, b) => a.start - b.start || a.at - b.at);
  for (let i = 0; i < out.length; i++) { const a = out[i]; if (a.closed || a.manual || a.assumed || !(a.qty > 0)) continue;
    const j = out.findIndex((b, n) => n > i && !b.manual && !b.assumed && String(b.id) === String(a.id) && b.buy === a.buy && (b.acct || "") === (a.acct || "") && b.asked === a.asked
      && Math.abs(b.price - a.price) <= 1 && b.start >= a.at && b.start - a.at <= 12 * 3600 && b.qty >= a.qty);
    if (j < 0) continue;
    out[j] = Object.assign({}, out[j], { start: a.start, at: out[j].qty > a.qty ? out[j].at : a.at, name: out[j].name || a.name }); out[i] = null;
    out.splice(i, 1, out[j]); out.splice(j, 1); i--; }
  return out;
}
function buyersFromFive(blocks) {
  return (id, price, t0, t1) => { if (!blocks || !blocks.length || blocks[0].t > t0) return null;
    let v = 0; for (const b of blocks) { if (b.t + 300 <= t0) continue; if (b.t >= t1) break; const x = b.d[id]; if (x && x[2] != null && x[2] >= price) v += x[3] || 0; } return v; };
}
// each vanished listing becomes a sale at its own price (assumed: true) when buyersAt shows at least that many units
// bought at or above it meanwhile, or when the tape confirmed it ("It sold"); unless the tape said it didn't. The rest
// come back as ended: no profit counted, but off the "To list" list (sold or taken back, either way handled).
// edits: applyEdits(...).gap ({ confirmed: Set, denied: Set } of keys).
function gapSales(vanished, buyersAt, edits) {
  const sales = [], ended = [], ok = (edits && edits.confirmed) || new Set(), no = (edits && edits.denied) || new Set();
  for (const v of vanished || []) {
    const seen = buyersAt ? buyersAt(v.id, v.price, v.last, v.gone) : null;
    const sold = !no.has(v.key) && (ok.has(v.key) || (seen != null && seen >= v.left));
    if (sold) sales.push({ uuid: v.key, acct: v.acct, id: v.id, name: null, buy: false, qty: v.left, asked: v.total, price: v.price, start: v.last, at: v.gone, state: "SOLD", closed: true,
      assumed: true, confirmed: ok.has(v.key), buyersSeen: seen });
    else ended.push(Object.assign({ buyersSeen: seen, denied: no.has(v.key) }, v));
  }
  return { sales, ended };
}

// Dec 11 (Sam): the trade tape lists Edd's trades like the GE's own history so he can check them, add one that's
// missing or hide one that's wrong. Each edit is a line { v: 1, at: 0, type: "manual", who, t (when made), op, ... }
// sent through the receiver's page-view route; at 0 puts them all in their own file, views-1970-01-01.jsonl, so the
// receiver needs no redeploy and the backtest's view matching (days he traded only) never reads them.
//   op "add":    mid, trade { id, buy, qty, price, t }   a trade the trackers missed
//   op "remove": mid                                      take back an added trade
//   op "hide":   uuid                                     a recorded trade that is wrong (or an assumed sale that didn't happen)
//   op "unhide": uuid                                     undo hide
//   op "sold":   uuid (a vanished listing's key)          "It sold": count it at its listing price
// Later edits win. Returns { added: [offers], hidden: Set, gap: { confirmed, denied } }.
const MANUAL_FILE = "views-1970-01-01.jsonl";
function applyEdits(lines) {
  const adds = new Map(), hidden = new Set(), confirmed = new Set(), ended = new Set(), histories = [];
  for (const e of (lines || []).filter((x) => x && x.type === "manual").sort((a, b) => (a.t || 0) - (b.t || 0))) {
    if (e.op === "add" && e.mid && e.trade) { const x = e.trade, q = Math.floor(+x.qty), p = Math.round(+x.price), t = Math.floor(+x.t);
      if (x.id != null && q > 0 && p >= 0 && t > 0) adds.set(e.mid, { uuid: "man-" + e.mid, id: String(x.id), name: null, buy: !!x.buy, qty: q, asked: q, price: p, start: t, at: t,
        state: x.buy ? "BOUGHT" : "SOLD", closed: true, manual: true, who: e.who || null, acct: x.acct || undefined, fromShot: !!x.shot, added: e.t || 0 });
      // Dec 26: one logged by Done on a slot: the whole offer's size, when it was placed, and est if the fill was estimated
      if (x.done && adds.has(e.mid)) Object.assign(adds.get(e.mid), { done: true, est: !!x.est, asked: Math.max(q, Math.floor(+x.asked) || q), start: Math.min(t, Math.floor(+x.start) || t) }); }
    else if (e.op === "remove" && e.mid) adds.delete(e.mid);
    else if (e.op === "hide" && e.uuid) { hidden.add(String(e.uuid)); confirmed.delete(String(e.uuid)); }
    else if (e.op === "unhide" && e.uuid) hidden.delete(String(e.uuid));
    else if (e.op === "ended" && e.uuid) ended.add(String(e.uuid));
    else if (e.op === "history" && e.acct && e.to > 0 && Array.isArray(e.rows)) histories.push({ acct: e.acct, to: e.to, rows: e.rows });
    else if (e.op === "sold" && e.uuid) { confirmed.add(String(e.uuid)); hidden.delete(String(e.uuid)); }
  }
  const gapHidden = new Set([...hidden].filter((u) => u.startsWith("gap-")));
  return { added: [...adds.values()], hidden, ended, histories, gap: { confirmed, denied: gapHidden } };
}
// every trade in one list: recorded offers (Flipping Utilities + slot history), sales assumed or confirmed for
// vanished listings, and added ones, less the hidden; ended = vanished listings not counted as sales (handled for
// "To list"). Sorted by start time, as offersOf.
// Dec 18 (Sam, Flipping Hal on mobile, Rune pickaxe 7 × 18,633 still asked about after he added the sale from a
// screenshot): a vanished listing is settled by an added sale (screenshot or by hand) of the same item and account, from
// 6 hours before it was last seen to a day after it went (a screenshot is stamped when it's saved, and the slots of an
// account played without RuneLite can be hours old): the whole rest at its price (±1), or exactly the rest at a price
// within 3% (the History tab's price each). Settled listings are neither asked about nor assumed sold a second time.
function settledByAdds(vanished, added) {
  const sells = (added || []).filter((o) => !o.buy && o.qty > 0);
  // Dec 22: also a sale added in parts (639 Mahogany planks listed at 2,542, added from the History tab as 462 at 2,534
  // and 177 at 2,542): parts at its price (±1) adding up to at least the rest, or parts within 3% to exactly the rest
  return (vanished || []).filter((v) => {
    const near = sells.filter((o) => String(o.id) === String(v.id) && (!v.acct || !o.acct || o.acct === v.acct) && (o.at || o.start) >= v.last - 6 * 3600 && (o.at || o.start) <= v.gone + 86400);
    const sum = (tol) => near.filter((o) => Math.abs(o.price - v.price) <= tol).reduce((t, o) => t + o.qty, 0), loose = near.filter((o) => Math.abs(o.price - v.price) <= 0.03 * v.price);
    // Dec 26 (Edd's Abyssal whip: listed at 2,694,151, "It sold" at 2,784,001): one typed in for the moment it went is that
    // sale, whatever its price
    if (near.some((o) => !o.fromShot && o.qty === v.left && Math.abs((o.at || o.start) - v.gone) <= 60)) return false;
    return !(sum(1) >= v.left || loose.some((o) => o.qty === v.left) || loose.reduce((t, o) => t + o.qty, 0) === v.left); });
}
// Dec 18 (Sam): a vanished listing that the account's newest GE screenshot (the shared mobileSlots store: { account:
// { at, slots: [{ id, buy, qty, asked, price }] } }), taken after it went, shows for sale again for the amount left is
// still live: not asked about
function liveOnScreens(vanished, store) {
  return (vanished || []).filter((v) => { const s = store && v.acct && store[v.acct];
    return !(s && s.at > v.gone && (s.slots || []).some((x) => !x.buy && String(x.id) === String(v.id) && (x.asked - (x.qty || 0)) >= v.left)); });
}
function allTrades(merged, vanished, buyersAt, lines) {
  const ed = applyEdits(lines), g = gapSales(settledByAdds(vanished, ed.added), buyersAt, ed.gap);
  const every = merged.concat(g.sales, ed.added).sort((a, b) => a.start - b.start || a.at - b.at);
  return { offers: every.filter((o) => !ed.hidden.has(String(o.uuid))), hiddenOffers: every.filter((o) => ed.hidden.has(String(o.uuid))), ended: g.ended,
    hidden: ed.hidden, assumed: g.sales.length, added: ed.added.length };
}

// Dec 10 (Sam): what Edd's open GE offers hold, in gp, for the 25% limit: each offer's size × its price (a buy's coins,
// spent or not; a sale's items at the list price). Offers with no known price count nothing.
function geValue(open) { return (open || []).reduce((s, o) => s + (o.asked > 0 && o.price > 0 ? o.asked * o.price : 0), 0); }

// advice for one open offer (Dec 8). r: the screener's current evaluation of the item (core.js engine row: ok, buy, sell,
// curHi = buyers' price now, curLo = sellers' price now, p4h, failed/why), or null; alt: a free pick { id, name, p4h } or null;
// net(price, id): price after tax. Returns { act: keep|raise|lower|switch|cancel, price?, alt?, text }.
const STALL = 1800, SWAP = 3600, CHECK = 7200, LADDER_STEPS = [0, 0.25, 0.5, 0.75];
// Dec 11 (Sam): the stuck-bid rule for both modes: switch to the best free pick only if it is worth at least 10% more
// than this item at the new bid, else raise (raise-study.js, 8 Dec 18:05 to 11 Dec 07:25, incl. unsold: main 19.4m today's
// rule, 20.2m switch on any gain, 21.1m at 1.1x, 21.3m at 1.5x; Hardcore 27.3m any gain, 27.5m at 1.1x)
const RAISE_RULE = { rel: true, relBy: 1.1 };
// Dec 12 (Sam): the main game also never cuts a listing below what it cost after tax (sellFloor), so a slow listing waits
// instead of selling at a loss; Hardcore keeps today's rule. Play-like-Edd, 900m, 8 slots, 8 Dec 08:00 to 12 Dec 20:00:
// 8.03m → 8.18m (and 6.09m → 6.32m in main-deploy.js's earlier run). ruleFor(mode) is the rule for a game mode.
const ruleFor = (mode) => mode === "main" ? Object.assign({}, RAISE_RULE, { sellFloor: 0.0001 }) : RAISE_RULE;
function adviseOffer(o, r, now, alt, net, rule) {
  net = net || ((p) => p); rule = rule || {};
  const since = now - Math.max(o.at || 0, o.start || 0), age = now - (o.start || now), m = (x) => Math.round(x / 60);
  const altTxt = alt ? alt.name + " instead (≈" + Math.round(alt.p4h / 1e3) + "k per 4h)" : null;
  if (!r || r.buy == null || r.sell == null) return { act: "keep", text: "No recent trades in this item to judge against" };
  // Flipping Utilities saves the average price filled so far, not the offer's price (its listed price isn't saved), so
  // an offer with no fills yet has no price in the file: judge it on time alone
  if (!o.price) {
    if (since < STALL) return { act: "keep", text: "Placed " + m(since) + "m ago. Its price shows once RuneLite saves the GE slots (within about 5 minutes) or after the first fill" };
    return { act: "raise", price: o.buy ? r.buy : null, alt: o.buy && alt && since >= SWAP ? alt : null, text: o.buy ? "No fills in " + m(since) + "m: if your bid is below the screener's " + r.buy.toLocaleString("en-GB") + ", raise it to that" + (alt && since >= SWAP ? "; or cancel and try " + altTxt : "")
      : "Nothing sold in " + m(since) + "m: if you listed above " + Math.round(r.curHi != null ? r.curHi : r.sell).toLocaleString("en-GB") + " (what buyers pay now), lower to that" };
  }
  if (o.buy) {
    const left = net(r.sell, o.id) - o.price;
    if (!r.ok || left <= 0) {
      const why = left <= 0 ? "no margin left at your price (buyers pay ~" + Math.round(r.sell) + ")" : "it no longer passes the screener's checks" + (r.why && r.why[0] ? " (" + r.why[0] + ")" : "");
      return { act: alt ? "switch" : "cancel", alt: alt || null, text: "Cancel" + (o.qty ? " the rest and list the " + o.qty.toLocaleString("en-GB") + " bought" : "") + ": " + why + (altTxt ? ". Try " + altTxt : "") };
    }
    // without RuneLite's slot price, a part-filled offer's price is only the average paid so far, which can sit below
    // the bid: hedge the advice
    const exact = o.listed === true || !o.qty;
    // Dec 10 test (Sam: Gold ore bid raised 223 → 235 at the top of a one-hour jump): two optional limits on a raise.
    // rule.worth: only raise if the item is still worth at least half the profit planned when the bid was placed (r.p4h
    // vs o.p4h); otherwise move to the free pick if there is one. rule.cap: never raise above where sellers have mostly
    // been over the past 4 hours (r.lo4, the median sellers' price) plus 1% (at least 2 gp).
    // Dec 18 (Sam: "asking me to raise on my own bids", Rune pickaxe 23,139 -> 23,140): the screener bids 1 gp over the
    // latest trades, and when those trades were at our own price they were most likely our own fills, so a 1 gp raise
    // from 100 gp up would only outbid ourselves: no raise
    const up = r.buy > o.price && !(o.price >= 100 && r.buy - o.price <= 1);
    if (since >= STALL && up && (rule.worth || rule.cap || rule.rel)) {
      // rule.rel (Sam, Dec 10): judge the raise against the market, not the item's past: if the best free pick is worth
      // more than this item at its new bid, switch to it instead of raising
      if (rule.rel && alt && alt.p4h > (r.p4h || 0) * (rule.relBy || 1))
        return { act: "switch", alt, text: "Not filling for " + m(since) + "m, and " + alt.name + " is worth more than this at a higher bid (≈" + Math.round(alt.p4h / 1e3) + "k vs ≈" + Math.round((r.p4h || 0) / 1e3) + "k per 4h): cancel" + (o.qty ? " the rest" : "") + " and try " + altTxt };
      if (rule.worth && o.p4h > 0 && !((r.p4h || 0) >= (rule.worthMin || 0.5) * o.p4h)) {
        if (alt) return { act: "switch", alt, text: "Not filling for " + m(since) + "m, and no longer worth a higher bid (≈" + Math.round((r.p4h || 0) / 1e3) + "k per 4h, planned ≈" + Math.round(o.p4h / 1e3) + "k): cancel" + (o.qty ? " the rest" : "") + " and try " + altTxt };
        return { act: "keep", text: "Not filling, but not worth a higher bid now (≈" + Math.round((r.p4h || 0) / 1e3) + "k per 4h, planned ≈" + Math.round(o.p4h / 1e3) + "k)" };
      }
      const cap = rule.cap && r.lo4 > 0 ? Math.round(Math.max(r.lo4 * 1.01, r.lo4 + 2)) : Infinity, to = Math.min(r.buy, cap);
      if (to > o.price) return { act: "raise", price: to, text: "Not filling for " + m(since) + "m: raise the bid to " + to.toLocaleString("en-GB") + (to < r.buy ? " (not the screener's " + r.buy.toLocaleString("en-GB") + ": sellers have mostly been at ~" + Math.round(r.lo4).toLocaleString("en-GB") + " over 4h)" : "") + " (still ~" + Math.round(net(r.sell, o.id) - to) + " margin each)" };
      // capped at or below the current bid: fall through to the switch and keep rules
    } else if (since >= STALL && up) return { act: "raise", price: r.buy, text: "Not filling for " + m(since) + "m: " + (exact ? "raise the bid to " : "if your bid is below " + r.buy.toLocaleString("en-GB") + ", raise it to ") + r.buy.toLocaleString("en-GB") + " (still ~" + Math.round(net(r.sell, o.id) - r.buy) + " margin each)" };
    if (since >= SWAP && alt && alt.p4h > (r.p4h || 0) * 1.5) return { act: "switch", alt, text: "Not filling for " + m(since) + "m at a fair bid: cancel" + (o.qty ? " the rest" : "") + " and try " + altTxt };
    if (since < STALL) return { act: "keep", text: o.qty ? "Filling: last fill " + m(since) + "m ago" : "Placed " + m(since) + "m ago" };
    if (r.buy > o.price) return { act: "keep", text: "Your bid is the top bid: the screener's " + r.buy.toLocaleString("en-GB") + " is just 1 gp over the latest trades, which were at your price (most likely your own fills); give it time" };
    return { act: "keep", text: "Slow, but your bid is at or above the screener's (" + r.buy.toLocaleString("en-GB") + "); give it time" };
  }
  // selling, live at every look (Dec 8, Sam): keep the listing at the screener's current list price (what buyers paid in
  // the past hour, the cap on listings), relisting up or down when it has moved enough to matter (below). No forced
  // ladder towards sellers' prices: only when the item is falling (check 13) and nothing has sold for an hour, sell to
  // the buyers' bids now (sellers' price) rather than follow it down. A listing that sold at its own price in the last
  // hour is left alone: buyers are paying it.
  const held = now - (o.heldSince && o.heldSince < (o.start || now) ? o.heldSince : (o.start || now));
  const recentSale = o.qty > 0 && since < SWAP, falling = !!(r.falling || (r.failed && r.failed.includes(13)));
  const lo = r.curLo != null ? r.curLo : r.buy;
  // Dec 18 (Sam: Magic logs listed at 810, told to cut to 585 when ~26k were dumped at 586 for 15 minutes, then 725 again):
  // when the past hour has dropped well away from the rest of the 4h window (r.jumpDown), a listing at or under the
  // 4h normal is kept rather than cut after the dump; once the drop lasts, the 4h window catches up and cuts resume
  const dump = !!r.jumpDown && r.medHi4 != null && o.price <= r.medHi4 * 1.02;
  if (dump && (r.sell < o.price || (lo != null && Math.round(lo) < o.price)))
    return { act: "keep", dump: true, text: "Sudden drop in the last hour, likely a dump: keep it at " + o.price.toLocaleString("en-GB") + " for now (it was ~" + Math.round(r.medHi4).toLocaleString("en-GB") + " over 4h)" };
  if (falling && since >= SWAP && lo != null && Math.round(lo) < o.price)
    return { act: "lower", exit: true, price: Math.round(lo), text: "Falling and nothing sold for " + m(since) + "m: sell now at ~" + Math.round(lo).toLocaleString("en-GB") + " (what buyers are bidding) rather than follow it down" };
  // Dec 18 (Sam: Oak plank cut to 675 on "sell now", then told to relist up at 764): a listing already at or under what
  // buyers are bidding is left to sell while the item is falling or the cut is fresh, rather than sent back up
  if (lo != null && o.price <= Math.round(lo) * 1.01 && (falling || since < SWAP))
    return { act: "keep", text: "Listed at what buyers are bidding (~" + Math.round(lo).toLocaleString("en-GB") + ")" + (falling ? " while the price is falling" : "") + ": leave it to sell" };
  // Dec 11 test (Sam: Mithril bar listed at 1,161, cut to 1,099 after one quiet half-hour, then sold there while buyers
  // paid ~1,150), three optional limits: rule.sellPatience (seconds without a sale before a cut), rule.sellFloor (never
  // cut below cost plus that share of it, after tax, unless the item is falling; needs the cost, o.cost or o.lots), and
  // rule.sellUp (while selling, relist the rest at what buyers pay now when that is this share or more above the listing)
  const cost = o.cost != null ? o.cost : o.lots && o.lots.length ? (() => { let q = 0, c = 0; for (const l of o.lots) { const left = l.qty - (l.sold || 0); q += left; c += left * l.price; } return q > 0 ? c / q : null; })() : null;
  const floorOf = () => { if (!rule.sellFloor || cost == null) return null; const want = cost * (1 + rule.sellFloor); let p = Math.ceil(want); while (net(p, o.id) < want) p += Math.max(1, Math.ceil(p * 0.002)); return p; };
  // Dec 19 (Sam, Jug of wine listed at 136 on mobile, told to relist at 126 while buyers had paid 136 seven minutes
  // before): an account played away from RuneLite shows no fills, so a buyer paying the listing's price or more in the
  // past hour (most likely this listing selling) keeps it rather than cutting it to the hour's typical price
  const paidHere = r.lastHi != null && r.lastHiAt != null && now - r.lastHiAt < SWAP && r.lastHi >= o.price;
  if (!recentSale) {
    // worth a relist: 1 gp under 100 gp, else 2 gp or 0.5%, whichever is more
    let to = r.sell; const min = o.price < 100 ? 1 : Math.max(2, 0.005 * o.price);
    if (to < o.price && paidHere) return { act: "keep", text: "Buyers paid " + r.lastHi.toLocaleString("en-GB") + " " + m(now - r.lastHiAt) + "m ago, at or above your listing (most likely it selling): keep it at " + o.price.toLocaleString("en-GB") };
    if (to < o.price) {
      if (rule.sellPatience && since < rule.sellPatience) to = o.price;
      const fl = floorOf(); if (fl != null && to < fl) to = Math.min(o.price, fl);
    }
    const gap = Math.abs(to - o.price);
    if (gap >= min) return to < o.price
      ? { act: "lower", price: to, text: "The market has moved: relist at " + to.toLocaleString("en-GB") + " (the screener's list price now)" + (held >= CHECK ? "; held " + (held / 3600).toFixed(1) + "h" : "") }
      : { act: "raise", price: to, text: "Buyers are paying more now: relist at " + to.toLocaleString("en-GB") + " (the screener's list price now)" };
  }
  const hiNow = r.curHi != null ? r.curHi : r.sell, over = o.price / hiNow - 1;
  if (rule.sellUp && recentSale && hiNow >= o.price * (1 + rule.sellUp))
    return { act: "raise", price: Math.round(hiNow), text: "Selling, but buyers are paying ~" + Math.round(hiNow).toLocaleString("en-GB") + " now: relist the rest there" };
  const note = over > 0.1 ? "; listed " + Math.round(over * 100) + "% above what buyers pay now (" + Math.round(hiNow).toLocaleString("en-GB") + "), but it's selling at that price" : "";
  return { act: "keep", text: (o.qty ? "Selling: last sale " + m(since) + "m ago" : "Listed " + m(age) + "m ago") + note };
}

// bought but not yet sold or listed (Dec 8, "To list"): completed buys of the last `hours` hours, less what has sold
// (as flipsOf) and what is listed in open sell offers now. offers: offersOf (filled ones); open:
// openOffersOf. Returns [{ id, name, qty, cost (average), at (latest buy) }]. ended (Dec 11): listings that went while
// nothing was recording and aren't counted as sales (allTrades), which count as handled too.
// Dec 27 (Sam: "Have a proper scan to make sure that the items unmatched are all correct"): a Black mask (10) uncharged and
// sold as a Black mask is the same stock (three bought and sold that way on two accounts)
const SAME_ITEM = { 8901: "8921" }, sameItem = (id) => SAME_ITEM[id] || String(id);
// stock bought on one account and sold on another (150 Coconuts; 16 Mahogany planks): the same amount left over on one and
// sold with no buy on the other, after it was bought. Neither is waiting for anything. Returns [[listing, sale], ...]
// (Dec 28: or up to 2% fewer sold: 567 of 568 Harralander potions, one matched to an older buy there)
function movedPairs(toList, sold) {
  const used = new Set(), out = [];
  for (const x of toList || []) { const y = (sold || []).find((s) => !used.has(s) && x.qty > 1 && s.qty <= x.qty && s.qty >= 0.98 * x.qty && String(s.id) === String(x.id) && s.acct !== x.acct && s.at >= x.at); if (y) { used.add(y); out.push([x, y]); } }
  return out;
}
// the shared per-account stores (slots, cash): each account's entry goes by its own time (value._t: { account: ms }), so a
// device saving one account can't put another account back to an older copy (Dec 27: Flipping Hal's slots went back four
// times in two minutes). sources: [{ value, t }]; copies from before _t count whole, the newest one only
function mixAccounts(sources) {
  const list = (sources || []).filter((s) => s && s.value && typeof s.value === "object"), old = list.filter((s) => !s.value._t).sort((a, b) => b.t - a.t)[0], out = {}, T = {};
  for (const s of list) { const m = s.value._t; if (!m && s !== old) continue;
    for (const k of new Set(Object.keys(s.value).concat(Object.keys(m || {})))) { if (k === "_t") continue;
      const v = s.value[k], t = m ? m[k] || 0 : v && v.at > 0 ? v.at * 1000 : s.t; if (k in T && T[k] >= t) continue;
      T[k] = t; if (v === undefined) delete out[k]; else out[k] = v; } }
  return Object.assign(out, { _t: T });
}
// value: the store as it should be now; cur: as it was (from mixAccounts). Entries that changed or went get the time t
function stampAccounts(value, cur, t) {
  const v = Object.assign({}, value), T = Object.assign({}, cur && cur._t); delete v._t;
  for (const k of new Set(Object.keys(v).concat(Object.keys(cur || {})))) if (k !== "_t" && JSON.stringify(v[k]) !== JSON.stringify((cur || {})[k])) T[k] = t;
  return Object.assign(v, { _t: T });
}
function unlistedOf(offers, open, now, hours, ended) {
  // per item: completed buys as lots; each sale (and each open listing's unsold part, and each listing that ended
  // unrecorded) comes off the most recent lot that started before it ended. Dec 12 (Edd's Mystic robe top): oldest-
  // first matching let one old unsold robe from 9 Dec absorb this morning's sales, so one of today's 5 looked unlisted.
  // Lots start at the buy's start, so stock collected from a buy still filling can be sold before that buy ends.
  const lots = new Map(), outs = new Map(), from = now - (hours || 48) * 3600;
  const push = (m, id, x) => (m.get(id) || m.set(id, []).get(id)).push(x);
  // Dec 19 (Sam: "Bought, not listed looks wrong": 638 Magic logs whose sale RuneLite recorded at 11:13, but whose buy
  // was added from a screenshot at 14:52): a screenshot trade happened at or before the screenshot, at a time we don't
  // know, so a screenshot buy counts as starting before any sale
  for (const o of offers) if (o.buy && o.closed && o.qty > 0) push(lots, sameItem(o.id), { id: o.id, shot: !!o.fromShot, qty: o.qty, price: o.price, at: o.at, start: o.fromShot ? 0 : (o.start || o.at), name: o.name });
  for (const o of offers) if (!o.buy && o.qty > 0) push(outs, sameItem(o.id), { qty: o.qty, at: o.at || o.start });
  // listed now counts as handled. Dec 27 (58 Ranarr seeds shown as not listed, 55 of them sold): what a listing known from a
  // screenshot has sold is in no record yet, so all of it counts, less what RuneLite recorded of the same listing
  for (const o of open || []) if (!o.buy && o.asked - o.qty > 0) {
    const rec = !o.fromShot ? o.qty : offers.filter((x) => !x.buy && String(x.id) === String(o.id) && x.asked === o.asked && Math.abs(x.price - o.price) <= 1 && (x.at || x.start) >= (o.start || 0) - 600).reduce((a, x) => a + x.qty, 0);
    if (o.asked > rec) push(outs, sameItem(o.id), { qty: o.asked - rec, at: now }); }
  for (const v of ended || []) push(outs, sameItem(v.id), { qty: v.left, at: v.gone });
  const out = [];
  for (const [k, q] of lots) {
    const id_ = k, sales = (outs.get(id_) || []).sort((a, b) => a.at - b.at);
    for (const s of sales) {
      let rest = s.qty;
      // (Dec 27: a screenshot's buys by when it was taken, the ones before the sale first)
      const when = (l) => l.shot ? l.at : l.start, elig = q.filter((l) => l.qty > 0 && l.start <= s.at).sort((a, b) => (when(b) <= s.at) - (when(a) <= s.at) || (when(a) <= s.at ? when(b) - when(a) : when(a) - when(b)));
      for (const lot of elig) { if (rest <= 0) break; const n = Math.min(rest, lot.qty); lot.qty -= n; rest -= n; }
    }
    const keep = q.filter((l) => l.qty > 0 && l.at >= from); if (!keep.length) continue;
    const qty = keep.reduce((a, l) => a + l.qty, 0);
    out.push({ id: keep[0].id, name: keep[0].name || null, qty, cost: keep.reduce((a, l) => a + l.qty * l.price, 0) / qty, at: Math.max(...keep.map((l) => l.at)) });
  }
  return out.sort((a, b) => b.at - a.at);
}
// Dec 28 (Sam: "show a profit thing for what we will make at the sell price"): what the stock in an open listing cost, each:
// the account's latest buys of the item that no other sale took, for as many as are listed. offers: the account's trades; o: the
// listing. What's already recorded as sold from this same listing is part of it. null when under half of it has a known buy.
function listingCost(offers, o, now) {
  const k = sameItem(o.id), T = (x) => x.at || x.start || 0, mine = (offers || []).filter((x) => sameItem(x.id) === k && x.qty > 0);
  const lots = mine.filter((x) => x.buy).map((x) => ({ qty: x.qty, price: x.price, start: x.fromShot ? 0 : x.start || T(x), when: x.fromShot ? T(x) : x.start || T(x) }));
  const same = (x) => (x.uuid && x.uuid === o.uuid) || (x.asked === o.asked && x.asked > x.qty && Math.abs(x.price - o.price) <= 1 && T(x) >= (o.start || 0) - 600);
  const take = (n, at) => { const got = []; for (const l of lots.filter((l) => l.qty > 0 && l.start <= at).sort((a, b) => (b.when <= at) - (a.when <= at) || (a.when <= at ? b.when - a.when : a.when - b.when))) {
    if (n <= 0) break; const q = Math.min(n, l.qty); l.qty -= q; n -= q; got.push([q, l.price]); } return got; };
  for (const x of mine.filter((x) => !x.buy && !same(x)).sort((a, b) => T(a) - T(b))) take(x.qty, T(x));
  const got = take(o.asked, now), n = got.reduce((a, g) => a + g[0], 0);
  return n > 0 && n >= o.asked / 2 ? got.reduce((a, g) => a + g[0] * g[1], 0) / n : null;
}
// when the stock behind each open listing was bought: the latest completed buy of the item before the listing started
// (for the ladder in adviseOffer). offers: offersOf.
function withHeldSince(open, offers) {
  return open.map((o) => { if (o.buy) return o;
    const b = offers.filter((x) => x.buy && x.closed && x.id === String(o.id) && (!o.acct || !x.acct || x.acct === o.acct) && x.at <= (o.start || Infinity)).reduce((m, x) => Math.max(m, x.at), 0);
    return b ? Object.assign({}, o, { heldSince: b }) : o; });
}
// listing advice for stock bought but not listed: the screener's list price (what buyers pay), against the average cost
function adviseListing(h, r, now, net) {
  net = net || ((p) => p);
  const cost = Math.round(h.cost);
  if (!r || r.sell == null) return { act: "keep", price: null, text: "No recent trades in this item: list near your average cost " + cost.toLocaleString("en-GB") + " or above" };
  const per = net(r.sell, h.id) - h.cost;
  if (per > -0.5) return { act: "list", price: r.sell, text: "List at " + r.sell.toLocaleString("en-GB") + " (what buyers pay): " + (per < 0.5 ? "about break-even with" : "~" + Math.round(per).toLocaleString("en-GB") + " margin each over") + " your average " + cost.toLocaleString("en-GB") };
  return { act: "lower", price: r.sell, text: "Buyers pay ~" + r.sell.toLocaleString("en-GB") + ", below your average " + cost.toLocaleString("en-GB") + ": listing there loses ~" + Math.round(-per).toLocaleString("en-GB") + " each. List at " + r.sell.toLocaleString("en-GB") + " to get out, or higher and cut at each 2h check-in" };
}

// sales matched against earlier buys of the same item, the newest buy first; net(price, id) applies the GE tax
// Dec 29 (Sam: "Yes" to matching the most recent buy): it was the oldest first, so old cheap stock that was used up or sold untracked
// stood in as the cost of today's sales (3 Dragon boots bought at 1.09m and sold at 1.13m: 379k, not 116k)
function flipsOf(offers, net) {
  // Dec 8: buys enter at the time they were placed, sales at their last fill, so a sale of stock collected while its buy
  // was still filling is matched (by last-update time the sale came first and went unmatched). Sales with no stock to
  // match wait in a running list and take a buy placed up to 10 minutes after them (clock slop); anything left is stock
  // bought before tracking (flips.unmatched units).
  // Dec 19 (Sam: Flipping Hal's Burnt page flip, bought 2 at 2,756 and sold at 2,755, showed -1,568): each account's
  // sales come off that account's own buys only (it had taken Hal Raiser's older Burnt pages at 3,539)
  const lots = new Map(), wait = new Map(), flips = [], SLOP = 600, DAY = 86400, key = (o) => (o.acct || "") + "|" + sameItem(o.id);
  const ev = offers.map((o) => ({ o, t: o.buy ? (o.start || o.at) : (o.at || o.start) })).sort((a, b) => a.t - b.t || (a.o.buy ? -1 : 1));
  const flip = (sale, lot, n) => flips.push({ id: sale.id, qty: n, buy: lot.price, sell: sale.price, bought: lot.start, sold: sale.at, buyUuid: lot.uuid, saleUuid: sale.uuid, profit: n * (net(sale.price, sale.id) - lot.price) });
  for (const { o, t } of ev) {
    if (o.buy) {
      const lot = { qty: o.qty, price: o.price, start: o.start, uuid: o.uuid }, w = wait.get(key(o)) || [];
      // a screenshot buy (its real time unknown, at or before the screenshot) takes any waiting sale; others only one
      // up to 10 minutes before them. Dec 27: from the day before it at most (2,361 Oak planks bought today went to 1,990
      // sold four days earlier with no buy, so today's sale had none)
      for (let k = 0; k < w.length && lot.qty > 0;) { const s0 = w[k]; if (t - s0.t > (o.fromShot ? DAY : SLOP)) { k++; continue; }
        const n = Math.min(lot.qty, s0.left); flip(s0.o, lot, n); lot.qty -= n; s0.left -= n; if (!s0.left) w.splice(k, 1); else k++; }
      if (lot.qty > 0) (lots.get(key(o)) || lots.set(key(o), []).get(key(o))).push(lot);
      continue;
    }
    let left = o.qty; const q = lots.get(key(o)) || [];
    while (left > 0 && q.length) { const lot = q[q.length - 1], n = Math.min(left, lot.qty); flip(o, lot, n); lot.qty -= n; left -= n; if (!lot.qty) q.pop(); }
    if (left > 0) (wait.get(key(o)) || wait.set(key(o), []).get(key(o))).push({ o, t, left });
  }
  flips.unmatched = [...wait.values()].reduce((s, w) => s + w.reduce((a, x) => a + x.left, 0), 0);
  return flips;
}

// Dec 22 (Sam: "I'd like the log to just be a list of matched trades with pnl impact ... any unmatched items should be on
// the bit on the screener"). matchedSales: one entry per sale that matched a tracked buy, for the part that matched:
// { sale (the offer), qty, cost, profit, buys: [{ uuid, qty, price, at }], rest (units with no buy) }, newest first.
function matchedSales(offers, net) {
  const by = new Map((offers || []).map((o) => [o.uuid, o])), m = new Map();
  for (const f of flipsOf(offers || [], net || ((p) => p))) { const sale = by.get(f.saleUuid); if (!sale) continue;
    let x = m.get(f.saleUuid); if (!x) m.set(f.saleUuid, x = { sale, qty: 0, cost: 0, profit: 0, buys: [], rest: 0 });
    x.qty += f.qty; x.cost += f.qty * f.buy; x.profit += f.profit; x.buys.push({ uuid: f.buyUuid, qty: f.qty, price: f.buy, at: f.bought }); }
  for (const x of m.values()) x.rest = Math.max(0, x.sale.qty - x.qty);
  return [...m.values()].sort((a, b) => (b.sale.at || b.sale.start) - (a.sale.at || a.sale.start));
}
// soldNoBuy: the other side: what was sold in the last `hours` hours with no buy to match, one entry per account and
// item: { id, name, acct, qty, value (gp), sales (count), first, at }, newest first.
function soldNoBuy(offers, now, hours) {
  const from = now - (hours || 48) * 3600, got = new Map(matchedSales(offers).map((x) => [x.sale.uuid, x.qty])), m = new Map();
  for (const o of offers || []) { const t = o.at || o.start; if (o.buy || !(o.qty > 0) || !(t >= from)) continue;
    const n = o.qty - (got.get(o.uuid) || 0); if (n <= 0) continue;
    const k = (o.acct || "") + "|" + o.id; let x = m.get(k); if (!x) m.set(k, x = { id: o.id, name: o.name || null, acct: o.acct, qty: 0, value: 0, sales: 0, first: t, at: t });
    x.qty += n; x.value += n * o.price; x.sales++; x.first = Math.min(x.first, o.start || t, t); x.at = Math.max(x.at, t); }
  return [...m.values()].sort((a, b) => b.at - a.at);
}

// the screener's latest record for an item at or before a time (records sorted by ts)
function recordAt(records, id, ts) {
  let best = null;
  for (const r of records) { if (r.ts > ts) break; if (r.kind === "item" && r.ids[0] === id) best = r; }
  return best;
}

// the screener run (a backtest snapshot) in force when an offer was placed: the latest run at or before it, if within
// 30 minutes. Offers placed while no runs were logged (e.g. the Dec 7 19:03–21:50 outage) have none and are left out.
const RUN_GAP = 1800, POOL = 30, IDX = new WeakMap();
function runsIndex(records) {
  if (IDX.has(records)) return IDX.get(records);
  const runs = new Map();
  for (const r of records) { let m = runs.get(r.ts); if (!m) runs.set(r.ts, m = new Map()); if (r.kind === "item") m.set(String(r.ids[0]), r); }
  const ts = [...runs.keys()].sort((a, b) => a - b);
  // rank of each ranked item by score within its run, for "in the picker's pool" (top 30)
  for (const t of ts) { const ranked = [...runs.get(t).values()].filter((r) => r.sample !== "excluded" && r.score != null).sort((a, b) => b.score - a.score);
    ranked.forEach((r, i) => { r.rank = i + 1; }); }
  const out = { ts, runs, at(t) { let lo = 0, hi = ts.length - 1, best = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    return best >= 0 && t - ts[best] < RUN_GAP ? runs.get(ts[best]) : null; } };
  IDX.set(records, out); return out;
}

// Dec 8: what Edd's page showed. A view is { at, who, world, cash, slots, picks: [[id, kind, buy, list, qty]], top: [ids] },
// sent by the page each time its picks change (or every 30 minutes). Dec 9: a buy counts as on a shown pick if the item
// was a pick in any view from the 2 hours before it (5 minutes after allowed for clock differences), not only the
// latest view: once Edd places one buy the page re-ranks for the slots left, so the next buy's item is often missing
// from the newest view. lastShown buckets how long before each buy its item was last shown as a pick.
const VIEW_LOOKBACK = 7200, VIEW_SLOP = 300;
function lastShownPick(vs, o) {
  const id = String(o.id);
  for (let i = vs.length - 1; i >= 0; i--) { const v = vs[i]; if (v.at > o.start + VIEW_SLOP) continue; if (o.start - v.at > VIEW_LOOKBACK) break;
    const p = (v.picks || []).find((x) => String(x[0]) === id); if (p) return { v, p }; }
  return null;
}
function shownGap(buys, views) {
  const vs = (views || []).filter((v) => v && v.world === "hc").slice().sort((a, b) => a.at - b.at), d = [];
  for (const o of buys) { if (!o.price) continue; const hit = lastShownPick(vs, o); if (hit && hit.p[2]) d.push(o.price / hit.p[2] - 1); }
  if (!d.length) return null; d.sort((a, b) => a - b); const h = d.length >> 1; return d.length % 2 ? d[h] : (d[h - 1] + d[h]) / 2;
}
function viewsMatch(buys, views) {
  const vs = (views || []).filter((v) => v && v.world === "hc").slice().sort((a, b) => a.at - b.at);
  let withView = 0, onPicks = 0, inTop = 0, onLatest = 0; const buckets = { within5m: 0, within30m: 0, within2h: 0, notShown: 0 }, notShownWhy = {};
  for (const o of buys) {
    const any = vs.some((v) => v.at <= o.start + VIEW_SLOP && o.start - v.at <= VIEW_LOOKBACK); if (!any) continue;
    withView++; const id = String(o.id), hit = lastShownPick(vs, o);
    if (hit) { onPicks++; const ago = o.start - hit.v.at; buckets[ago <= 300 ? "within5m" : ago <= 1800 ? "within30m" : "within2h"]++; }
    else {
      buckets.notShown++;
      // why not (Dec 9 diagnostic): an earlier buy of the same item in the 6 hours before (a raised or re-placed
      // offer), or the item shown as a pick earlier the same day, or in the top 30 only, or never
      const earlier = buys.some((b) => b !== o && String(b.id) === id && b.start < o.start && o.start - b.start <= 6 * 3600);
      const shownDay = vs.some((v) => v.at <= o.start + VIEW_SLOP && o.start - v.at <= 86400 && (v.picks || []).some((p) => String(p[0]) === id));
      const topDay = vs.some((v) => v.at <= o.start + VIEW_SLOP && o.start - v.at <= 86400 && (v.top || []).map(String).includes(id));
      const k = earlier ? "rebuyWithin6h" : shownDay ? "pickEarlierIn24h" : topDay ? "top30Only24h" : "neverShown24h";
      notShownWhy[k] = (notShownWhy[k] || 0) + 1;
    }
    const inT = hit || vs.some((v) => v.at <= o.start + VIEW_SLOP && o.start - v.at <= VIEW_LOOKBACK && (v.top || []).map(String).includes(id)); if (inT) inTop++;
    let latest = null; for (let i = vs.length - 1; i >= 0; i--) if (vs[i].at <= o.start) { latest = vs[i]; break; }
    if (latest && o.start - latest.at < RUN_GAP && (latest.picks || []).some((p) => String(p[0]) === id)) onLatest++;
  }
  return { buysWithView: withView, buysOnShownPicks: withView ? onPicks / withView : null, buysInShownTop30: withView ? inTop / withView : null,
    buysOnLatestViewPicks: withView ? onLatest / withView : null, lastShown: buckets, notShownWhy };
}

// aggregate only: nothing here identifies a single trade
function summarise(offers, flips, records, views) {
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const buys = offers.filter((o) => o.buy), R = runsIndex(records);
  const matched = buys.map((o) => ({ o, run: R.at(o.start) })).filter((x) => x.run);
  const linked = matched.map((x) => ({ o: x.o, r: x.run.get(String(x.o.id)) })).filter((x) => x.r);
  const ranked = linked.filter((x) => x.r.sample !== "excluded");
  const fl = flips.map((f) => { const run = R.at(f.bought); return { f, r: run && run.get(String(f.id)) }; }), withRec = fl.filter((x) => x.r);
  const cost = sum(flips, (f) => f.qty * f.buy), profit = sum(flips, (f) => f.profit);
  return {
    offers: offers.length, buyOffers: buys.length, sellOffers: offers.length - buys.length,
    flips: flips.length, units: sum(flips, (f) => f.qty), cost, profit, roi: cost ? profit / cost : null,
    winning: flips.length ? flips.filter((f) => f.profit > 0).length / flips.length : null,
    // shares of the buys placed while the screener was logging (buysMatched); buysUnmatched had no run in the 30 minutes before
    buysMatched: matched.length, buysUnmatched: buys.length - matched.length,
    buysOnRanked: matched.length ? ranked.length / matched.length : null,
    buysInPool: matched.length ? ranked.filter((x) => x.r.rank && x.r.rank <= POOL).length / matched.length : null,
    ...(views ? Object.assign({ views: views.length }, viewsMatch(buys, views)) : {}),
    predictedMargin: withRec.length ? sum(withRec, (x) => (x.r.margin || 0) * x.f.qty) / sum(withRec, (x) => x.f.qty) : null,
    realisedMargin: withRec.length ? sum(withRec, (x) => x.f.profit) / sum(withRec, (x) => x.f.qty) : null,
    // Dec 9: with page views, the median of paid ÷ the buy price of the pick his page last showed for the item (the
    // backtest's own run can differ from his page, which made this +11.7% on Dec 9); without views, the old mean
    buyVsScreener: views ? shownGap(buys, views) : linked.length ? sum(linked, (x) => x.o.price / x.r.buy - 1) / linked.length : null,
    flipsMatched: withRec.length
  };
}

// Dec 17 (Sam): the accounts to track, in order (the first is the main one, which takes Dink lines with no player and
// slot files with no names): only the ones listed in TRACKED, spelt as their Flipping Utilities file is when there is
// one. Other accounts on Edd's PC (W Oz and older ones) are left out, so their offers neither show nor block picks.
const TRACKED = ["Hal Raiser", "Flipping Hal", "Hals Angel"];   // Dec 26 (Sam): Hals Angel, the third
function accountsOf(fileNames, tracked) {
  const files = fileNames || [];
  return (tracked || TRACKED).map((n) => files.find((f) => f.toLowerCase() === n.toLowerCase()) || n);
}
// Dec 24 (Sam's Flipping Hal checks): the price each of a stack can be a gp out (spent ÷ quantity, rounded), but one item's
// price is exact: a Tome of Fire bought at 4,200,002 is not the one bought at 4,200,001
const priceTol = (qty) => qty === 1 ? 0 : 1;
// the recorded offer that is part of a History row (RuneLite saw only some of it fill): the closest price, then the one
// that asked for exactly the row's quantity (Wyrmling bones: 2,904 at 1,148 is the rest of 196 of 2,904, not of the 859
// of 3,763 at 1,147)
function partOf(list, qty, price) {
  const off = (r) => Math.abs((r.price || 0) - (price || 0));
  // (Dec 25: not one RuneLite saw end: Atlatl darts, 4,882 of 11,000 sold at 145, cancelled, then the other 6,118 at 146)
  return list.filter((r) => !r.closed && r.qty > 0 && r.qty < qty && (r.asked || 0) >= qty)
    .sort((a, b) => off(a) - off(b) || (b.asked === qty) - (a.asked === qty))[0];
}
// a row of the History tab ({ id, side, qty, each }) against an account's recorded trades: { dup } when it's already
// there, or { part } the offer it finishes
// Dec 24 (Sam: Dragon bones, 62 of 1,000 bought and cancelled, then 450 at the same price: the 62 were taken off the 450):
// a row of exactly what an unfinished offer was last seen with means it ended there, { ends: its uuid }. The page keeps that
// (edit "ended"), and no later row is taken to finish such an offer
// Dec 25: nth: 2 for the second identical row in one screenshot (two Black masks at 1,450,000), which needs two recorded
function matchRow(x, offers, at, ended, nth) {
  const near = (o, days) => String(o.id) === String(x.id) && o.buy === (x.side === "buy") && at - (o.at || o.start || 0) < days * 86400
    && Math.abs((o.price || 0) - (x.each || 0)) <= priceTol(x.qty);
  const same = offers.filter((o) => near(o, 3) && (o.qty + (o.shotPart || 0)) === x.qty).length;
  const was = offers.find((o) => !o.manual && !o.closed && o.qty > 0 && o.qty < (o.asked || 0) && o.qty === x.qty && near(o, 3));
  const part = partOf(offers.filter((o) => !o.manual && !(ended && ended.has(o.uuid)) && near(o, 1)), x.qty, x.each) || null;
  // Dec 25 (Gold ore: 2,000 of 6,000 seen by RuneLite, the other 4,000 added by hand, then the row of 6,000): added by hand
  // at the same price in the day before, it's part of the row
  const got = (part ? part.qty : 0) + handPart(offers.filter((o) => near(o, 1)), x.qty - (part ? part.qty : 0)), dup = same >= (nth || 1) || got === x.qty;
  return { dup, ends: was && !(ended && ended.has(was.uuid)) ? was.uuid : null,
    part: dup ? null : got && (!part || got > part.qty) ? { qty: got } : part };
}
// Dec 29 (Sam: 105 Snapdragon seeds bought at 70,601, read as sold at 70,601): a new History row that is exactly a trade known the
// other way round (item, amount and price each, same account, last 3 days) is more likely a misread side than stock sold for
// what it cost: marked to check. Not when the screenshot has that other trade as well (rows: all of its rows)
function sideDoubt(x, rows, offers, at) {
  const buy = x.side === "buy"; if (!x.id || !(x.qty > 0) || !(x.each > 0)) return false;
  if ((rows || []).some((y) => y !== x && y.side !== x.side && String(y.id) === String(x.id) && y.qty === x.qty && y.each === x.each)) return false;
  return (offers || []).some((o) => String(o.id) === String(x.id) && !!o.buy !== buy && (o.qty + (o.shotPart || 0)) === x.qty && Math.abs((o.price || 0) - x.each) <= priceTol(x.qty) && at - (o.at || o.start || 0) < 3 * 86400);
}
// Dec 29 (Sam: 2 Dragon boots at 1,135,821 read as an Afro at 1.1M): the offer the board has in a screenshot's slot, when side, size and
// price (as the game shows it: big ones cut to 1.1M, 728.6K) are the same: what it is when the name can't be read clearly
function slotKnown(sl, open, acct) {
  const step = sl.approx ? (sl.price >= 1e6 ? 1e5 : 100) : 1;
  return (open || []).find((o) => o.acct === acct && o.slot != null && +o.slot === +sl.slot && !!o.buy === (sl.side === "buy") && +o.asked === +sl.asked && o.price > 0 && sl.price > 0
    && (sl.approx ? o.price >= sl.price && o.price < sl.price + step : Math.abs(o.price - sl.price) < 1)) || null;
}
// how much of a History row was already added by hand (list: near it in item, side, price and time), at most `room`
function handPart(list, room) {
  let n = 0; for (const o of list) if (o.manual && !o.fromShot && !o.done && o.qty > 0 && n + o.qty <= room) n += o.qty; return n;
}
// Dec 24 (Sam: three sales ticked and saved from a screenshot never arrived): edits wait in an outbox until the shared file
// has them. box: [{ e, sent }] (sent: ms it last went, 0 never); eids: what the file holds; listedAt: ms the file was asked
// for. Gone: those in it, older copies of the same store, and week-old ones. Due again: sent over 45 s before that
// and still not there. The same edit arriving twice is harmless (adds are kept by mid, states by time)
function outboxAfter(box, eids, listedAt) {
  const newest = {}; for (const x of box) if (x.e.op === "state") newest[x.e.store] = Math.max(newest[x.e.store] || 0, x.e.t);
  return box.filter((x) => !eids.has(x.e.eid) && listedAt - x.e.t < 7 * 86400e3 && !(x.e.op === "state" && x.e.t < newest[x.e.store]))
    .map((x) => x.sent && listedAt - x.sent > 45e3 ? Object.assign({}, x, { sent: 0 }) : x);
}
// Dec 26 (Sam: "Coal reading as casket"): which item a name read off a screenshot is. text: as the text reader gave it;
// price: the offer's price each; items: [{ id, n, tri, k }] from matchIndex; latest: the newest prices; known: Map of item id to
// the prices this account traded it at lately, or null. Two likenesses, the better one counts: shared letter triples (as
// before) and letters changed, where letters the game's font makes look alike (a/o/s, q/g, k/r) count a third: "Cosl" shares
// nothing much with Coal by triples and as much with Casket. Then times how well the price fits, as before.
// A dose or charge in brackets ("(4)" often reads as "(l)", or is lost): the variants of that name are told apart by the
// digit when it's clear and fits the price, else by the price. Returns { id, n, sc, sure } or null.
const LOOKS = {}; for (const g of ["aeosuc0", "gqy9", "krnhtv", "ilt1j|]f", "zfcs2", "dou0", "bh6l", "ceo", "uvwn", "mnw", "yvt", "lkt", "pg"]) for (const a of g) for (const b of g) if (a !== b) LOOKS[a + b] = 1;
const matchKey = (t) => String(t).toLowerCase().replace(/[^a-z0-9() ]/g, "").replace(/\s+/g, " ").trim();
const triOf = (k) => { const t = " " + k + " ", o = new Set(); for (let i = 0; i < t.length - 2; i++) o.add(t.slice(i, i + 3)); return o; };
const DOSE = /^(.*?) ?\((\d{1,2})\)$/;
function matchIndex(map) { return Object.keys(map).map((id) => { const n = map[id].n, k = matchKey(n.replace(/ \(tablet\)$/, "")), d = DOSE.exec(k); return { id, n, k, tri: triOf(k), base: d ? d[1] : k, dose: d ? d[2] : null }; }); }
function lettersOff(a, b, most) {   // the cost of turning a into b (most: give up past this)
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + (a[i - 1] === " " ? 0.5 : 1), c[j - 1] + (b[j - 1] === " " ? 0.5 : 1), p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : LOOKS[a[i - 1] + b[j - 1]] ? 0.35 : 1)); p = c; if (Math.min(...c) > most) return 99; }
  return p[b.length];
}
function itemMatch(text, price, items, latest, known) {
  const raw = String(text), br = /[(\[{]([^()[\]{}]{0,3})[)\]}|]?\s*$/.exec(raw) || /\s(\d{1,2})[)\]}]\s*$/.exec(raw), inner = br ? br[1].trim().replace(/[@OoQD]/g, "0").replace(/^S$/, "5") : null;
  const ten = br && /^[lI|1]0$/.test(inner) ? "10" : null, digit = ten || (br && /^\d{1,2}$/.test(inner) && inner !== "1" ? inner : null);
  const k = matchKey(br && !/[a-z]{3}/i.test(br[1]) ? raw.slice(0, br.index) : raw), q = triOf(k); if (k.length < 3) return null;
  const off = (id) => { const L = latest && latest[id], ps = L ? [L.low, L.high].filter((x) => x > 0) : []; if (!price || !ps.length) return null; const lo = Math.min(...ps), hi = Math.max(...ps); return price < lo ? Math.log(lo / price) : price > hi ? Math.log(price / hi) : 0; };
  const had = (id) => known && known.has(String(id)), paid = (id) => !!(price && had(id) && known.get && (known.get(String(id)) || []).some((p) => Math.abs(p - price) <= Math.max(1, 0.01 * price)));
  const fam = new Map();
  for (const x of items) {
    const name = br && x.dose ? x.base : x.k; let c = 0; for (const t of q) if (x.tri.has(t)) c++;
    const nt = Math.max(1, name === x.k ? x.tri.size : name.length), dice = 2 * c / (q.size + nt), gap = Math.abs(name.length - k.length);
    const o = off(x.id), pl = !price ? 1 : o == null ? 0.5 : o < 0.5 ? 1 : Math.exp(-(o - 0.5) * 2), long = Math.max(name.length, k.length);
    if (pl < 0.2 && dice < 0.9) continue;
    const sim = gap > 0.4 * long || dice === 1 ? dice : Math.max(dice, 1 - lettersOff(k, name, 0.5 * long) / long);
    if (sim < 0.3) continue;
    const sc = Math.min(1, sim) * pl * (had(x.id) ? 1.33 : 1), f = fam.get(x.base);
    if (!f) fam.set(x.base, { sc, all: [{ x, sc, o }] }); else { f.all.push({ x, sc, o }); f.sc = Math.max(f.sc, sc); }
  }
  const order = [...fam.values()].sort((a, b) => b.sc - a.sc), top = order[0]; if (!top || top.sc < 0.35) return null;
  let list = top.all, clear = true, best = null;
  const doses = list.filter((y) => y.x.dose), plain = list.find((y) => !y.x.dose);
  if (br && doses.length || !plain) {
    best = digit && doses.find((y) => y.x.dose === digit && (y.o == null || y.o < 0.5));
    if (!best) { const r = doses.map((y) => ({ y, d: paid(y.x.id) ? -1 : (y.o == null ? 2 : y.o) - (had(y.x.id) ? 0.05 : 0) })).sort((a, b) => a.d - b.d); best = r[0].y; clear = r.length < 2 || r[1].d - r[0].d > 0.1; }
  } else best = plain || list[0];
  const sc = top.sc, second = order[1] ? order[1].sc : 0;
  return { id: best.x.id, n: best.x.n, sc, sure: paid(best.x.id) || (clear && (k === best.x.k || sc >= 0.8 && sc >= second + 0.05 || sc >= 0.55 && sc >= 1.2 * second)) };
}
// Dec 26 (Sam: "If I click done ... it should add that completed sale to the log. Same for buys"): a trade logged by Done
// gives way to the same trade from a better source, each of which settles one: RuneLite's record of the offer (same
// account, item, side and size, at that price or better, from when it was placed to a day after Done: all of it once it
// ended or shows as much, else the part it saw), a History screenshot's row, or one added by hand (the same amount; for
// an estimated fill any amount at the price). Done itself is only the word that it filled
function settleDone(offers) {
  let list = offers || [], logs = list.filter((o) => o.done); const used = new Set(), cut = new Map(); if (!logs.length) return list;
  // Dec 26 (Coal, 5,996 at 276: Done at 18:21, then on the same offer RuneLite's older reading had put back, at 19:50): two for
  // one offer (same item, side, price, size and account, the later one placed before the earlier Done) are one, the bigger
  const twice = new Set(); logs.sort((x, y) => (x.at || 0) - (y.at || 0)).forEach((x, i) => { if (twice.has(x)) return; for (const y of logs.slice(i + 1)) if (!twice.has(y) && String(x.id) === String(y.id) && x.buy === y.buy && x.asked === y.asked && Math.abs(x.price - y.price) <= 1 && (x.acct || "") === (y.acct || "") && y.start < x.at) { if (y.qty > x.qty) { twice.add(x); break; } twice.add(y); } });
  if (twice.size) { list = list.filter((o) => !twice.has(o)); logs = logs.filter((o) => !twice.has(o)); }
  // (Dec 26, Sam: "on partial buys the amounts may be slightly wrong": any part fill is rough, read off the bar or estimated)
  const DAY = 86400, tOf = (o) => o.at || o.start || 0, rough = (d) => d.est || d.qty < d.asked;
  for (const d of logs.sort((a, b) => tOf(a) - tOf(b))) {
    const fit = list.filter((r) => !r.done && !used.has(r) && r.qty > 0 && String(r.id) === String(d.id) && r.buy === d.buy && (!r.acct || !d.acct || r.acct === d.acct)
      // (one still open at the same price can be from before the start the board had: a login starts the offer again)
      && tOf(r) >= d.start - (!r.manual && !r.closed && r.asked === d.asked && Math.abs(r.price - d.price) <= 1 ? DAY : 600) && (r.start || tOf(r)) <= tOf(d) + DAY && (!r.price || (d.buy ? r.price <= d.price * 1.005 + 1 && r.price >= d.price * 0.8 : r.price >= d.price * 0.995 - 1 && r.price <= d.price * 1.25)));
    const near = (a, b) => Math.abs(tOf(a) - tOf(d)) - Math.abs(tOf(b) - tOf(d));
    const own = fit.filter((r) => !r.manual && r.asked === d.asked).sort((a, b) => (b.closed && b.qty === d.qty) - (a.closed && a.qty === d.qty) || near(a, b))[0];
    const row = fit.filter((r) => r.manual && (r.qty + (r.shotPart || 0) === d.qty || (rough(d) && r.fromShot && r.qty + (r.shotPart || 0) <= d.asked && (Math.abs(r.price - d.price) <= 1 || Math.abs(r.qty + (r.shotPart || 0) - d.qty) <= 0.05 * d.asked)))).sort((a, b) => Math.abs(a.qty + (a.shotPart || 0) - d.qty) - Math.abs(b.qty + (b.shotPart || 0) - d.qty) || near(a, b))[0];
    if (own) used.add(own); if (row) used.add(row);
    if (row || (own && (own.closed || own.qty >= d.qty))) cut.set(d, 0); else if (own) cut.set(d, d.qty - own.qty);
  }
  // Dec 27 (Sam's "Check all correct": Rune arrow 11,000 logged by Done, 2,003 in the History; Belle's folly 3 v 2; Grapes 250 v
  // 1,250): what Done logged is the screener's word for how much filled, the History is the game's. So one still not settled
  // gives way to a History row of the same item, side, account and price from its time, whatever the amount
  for (const d of logs) { if (cut.has(d)) continue;
    const row = list.filter((r) => !r.done && r.manual && r.fromShot && !used.has(r) && r.qty > 0 && String(r.id) === String(d.id) && r.buy === d.buy && (!r.acct || !d.acct || r.acct === d.acct)
      && Math.abs(r.price - d.price) <= 1 && tOf(r) >= d.start - 600 && tOf(r) <= tOf(d) + DAY).sort((a, b) => Math.abs(tOf(a) - tOf(d)) - Math.abs(tOf(b) - tOf(d)))[0];
    if (row) { used.add(row); cut.set(d, 0); } }
  return list.filter((o) => cut.get(o) !== 0).map((o) => cut.has(o) ? Object.assign({}, o, { qty: cut.get(o), shotPart: o.qty - cut.get(o) }) : o);
}
// Dec 18 (Sam): a trade read from a History screenshot is dropped once RuneLite has recorded the same trade on the same
// account (same item, side and quantity, price within 1 gp, within 6 hours), so it isn't counted twice
function dropShotDupes(offers, ended) {
  // Dec 18 (Sam's Flipping Hal checks): also a screenshot trade saved twice (Dust rune sold 35,509 at 13, at 08:38 and
  // 08:45), and one that finishes an offer RuneLite saw only part of (Cake sold 545 at 842; RuneLite had 225 of 545):
  // only the part RuneLite didn't see is counted
  const list = offers || [], real = list.filter((o) => !o.manual && o.qty > 0);
  const tOf = (o) => o.at || o.start || 0, sameAcct = (a, b) => !a.acct || !b.acct || a.acct === b.acct;
  const like = (a, b) => String(a.id) === String(b.id) && a.buy === b.buy && Math.abs((a.price || 0) - (b.price || 0)) <= priceTol(b.qty) && sameAcct(a, b);
  const kept = [], done = [], out = [];
  for (const o of list) {
    if (!(o.manual && o.fromShot)) { out.push(o); continue; }
    // Dec 25 (Sam: two Black masks bought at 1,450,000 each, one counted): identical rows of one screenshot are different
    // trades (each row has its own time), so the second one is a copy only if two are recorded elsewhere
    const same = (r) => like(r, o) && r.qty === o.qty && Math.abs(tOf(r) - tOf(o)) <= 6 * 3600, shot = (r) => String(r.uuid).split("-").slice(0, 2).join("-");
    if (kept.some((k) => same(k) && shot(k) === shot(o) && tOf(k) === tOf(o))) continue;
    const nth = 1 + new Set(done.filter((k) => same(k) && shot(k) === shot(o) && tOf(k) !== tOf(o)).map(tOf)).size; done.push(o);
    if (real.filter(same).length >= nth || kept.filter((k) => same(k) && shot(k) !== shot(o)).length >= nth) continue;
    kept.push(o);
    const part = partOf(real.filter((r) => !(ended && ended.has(r.uuid)) && like(r, o) && Math.abs(tOf(r) - tOf(o)) <= 24 * 3600), o.qty, o.price);
    // Dec 25: and what was added by hand before the screenshot was saved (not after: that was added knowing the row; nor one
    // with a row of its own)
    const own = (h) => list.some((k) => k !== o && k.manual && k.fromShot && like(k, o) && k.qty === h.qty);
    const got = (part ? part.qty : 0) + handPart(list.filter((h) => h.manual && !h.fromShot && like(h, o) && (h.added || 0) < (o.added || 0) && tOf(h) <= tOf(o) && tOf(o) - tOf(h) <= 24 * 3600 && !own(h)), o.qty - (part ? part.qty : 0));
    if (got >= o.qty) continue;
    out.push(got ? Object.assign({}, o, { qty: o.qty - got, asked: o.qty - got, shotPart: got }) : o);
  }
  return settleDone(out);
}
// Dec 28 (Sam's "Check all working": Rosewood blowpipe 5 at 1,151,996 and Grapes 1,561 at 635 logged by Done, neither in the
// game's History saved after): every row of the History screenshots saved together (edit "history": { acct, to: when taken,
// rows: [[1 buy or 0 sell, id, qty, price each]] }; qty 0: not read) reaches back at least to the oldest trade in it that's known,
// so a Done trade placed after that and logged before the screenshots, with no row for it, didn't happen. Not used when more than one or two
// saved trades of that time are missing from the rows too (a page left out).
function dropUnseen(offers, histories) {
  let list = offers || [];
  for (const h of histories || []) {
    const tOf = (o) => o.at || o.start || 0, like = (o, r) => !!r[0] === !!o.buy && String(r[1]) === String(o.id) && r[2] === o.qty + (o.shotPart || 0) && Math.abs(r[3] - o.price) <= priceTol(o.qty);
    const mine = list.filter((o) => o.acct === h.acct && tOf(o) <= h.to && tOf(o) > h.to - 3 * 86400), known = mine.filter((o) => !o.done && o.closed), hit = mine.filter((o) => (o.done || o.closed) && h.rows.some((r) => like(o, r)));
    if (!hit.length) continue; const from = Math.min(...hit.map(tOf)), shots = known.filter((o) => o.fromShot && tOf(o) > from), miss = shots.filter((o) => !hit.includes(o)).length;
    if (miss > 1 + 0.1 * shots.length) continue;
    // Dec 28, later (Sam: "New unmatched trades": Soul rune 441 at 291 for the row's 279; Grimy snapdragon 320 for rows of 261 and 59):
    // rows of the same item and side, near its price, that no other trade from before accounts for, are what really happened
    const near = (d, r) => !!r[0] === !!d.buy && sameItem(r[1]) === sameItem(d.id);
    const gone = new Set(mine.filter((d) => { if (!d.done || d.shotPart || tOf(d) < from || h.rows.some((r) => like(d, r) || (!r[2] && !!r[0] === !!d.buy && (!r[1] || near(d, r))))) return false;
      if (h.rows.some((r) => near(d, r) && Math.abs(r[3] - d.price) <= 0.1 * d.price && !mine.some((o) => o !== d && like(o, r) && (o.done || tOf(o) < d.start)))) return true;
      return d.start >= from && !h.rows.some((r) => near(d, r) && Math.abs(r[3] - d.price) <= 1); }));
    if (gone.size) list = list.filter((o) => !gone.has(o));
  }
  return list;
}
// Dec 17 (Sam): GE slots read from a screenshot of an account played on mobile (no RuneLite there). store: { account:
// { at (unix s), slots: [{ slot, id, name, buy, qty, asked, price }] } }; syncBy: each account's last trade-file sync in ms.
// When a screenshot is newer than the file and than every open offer known for the account, its open slots (qty < asked)
// replace the account's open offers. Returns { open, used: { account: at } }.
// Dec 21 (Sam: the board showed "?" and old prices after a RuneLite login): Flipping Utilities picks up offers placed
// on mobile at its next login with no price, or an old one, while the real prices come with RuneLite's saved slots file
// (applySlots). So when the screenshot is newer than that file's reading for the account (slotsAtBy, unix s), an offer
// that was there before the screenshot (or has no price) takes the price of the screenshot's offer in the same slot, item
// and side. An offer placed after the screenshot keeps Flipping Utilities' price, which it saw placed.
function applyMobileSlots(open, store, syncBy, slotsAtBy) {
  let out = open || []; const used = {};
  for (const a of Object.keys(store || {})) {
    const m = store[a]; if (!m || !(m.at > 0) || !Array.isArray(m.slots)) continue;
    const mine = out.filter((o) => (o.acct || "") === a);
    const known = Math.max(((syncBy || {})[a] || 0) / 1000, ...mine.map((o) => o.at || o.start || 0));
    if (m.at <= known) {
      if (slotsAtBy && !(((slotsAtBy || {})[a] || 0) >= m.at)) out = out.map((o) => {
        if ((o.acct || "") !== a || (o.price && (o.start || 0) > m.at + 60)) return o;
        const x = m.slots.find((y) => y && String(y.id) === String(o.id) && !!y.buy === !!o.buy && (o.slot == null || y.slot == null || +y.slot === +o.slot));
        return x && +x.price && +x.price !== o.price ? Object.assign({}, o, { price: +x.price, approx: !!x.approx, priceFromShot: m.at }) : o; });
      continue;
    }
    const add = m.slots.filter((x) => x && x.id != null && +x.asked > (+x.qty || 0)).map((x) => ({ uuid: "shot-" + a + "-" + x.slot + "-" + x.id + "-" + x.price + "-" + (x.buy ? "b" : "s"),
      id: String(x.id), name: x.name || null, acct: a, slot: x.slot != null ? +x.slot : null, buy: !!x.buy, qty: +x.qty || 0, asked: +x.asked, price: +x.price || 0,
      // Dec 18 (Sam: a new screenshot reset the timers): an offer already there keeps when it was placed (since) and last
      // filled (last); seen is when its fill was last known, the start of the trades that count towards its estimated fill
      start: +x.since || m.at, at: +x.last || +x.since || m.at, seen: +x.seen || m.at, state: x.buy ? "BUYING" : "SELLING", listed: true, fromShot: true, approx: !!x.approx }));
    out = out.filter((o) => (o.acct || "") !== a).concat(add); used[a] = m.at;
  }
  return { open: out, used };
}
// Dec 17 (Sam): an estimated fill for an open offer from the market's trades since its fill was last known (the last
// sync). A trade on the far side of our price after that means our offer must have been used up first: a seller who
// sold under our bid, or a buyer who paid under it, would have filled us at our price; for a listing, the same above
// it. So any such trade means "filled" (a five-minute average past our price needs at least one trade past it). Trades
// at exactly our price may be ours or an offer ahead of us at the same price: "maybe", up to that many units.
// five: [[block start (unix s), { id: { avgHighPrice, highPriceVolume, avgLowPrice, lowPriceVolume } }], ...] (whole
// blocks starting at or after since count); latest: { id: { high, highTime, low, lowTime } }.
function estFill(o, five, latest, since) {
  const left = Math.max(0, (o.asked || 0) - (o.qty || 0)), P = o.price, id = String(o.id);
  if (!left || !P) return null;
  const past = (x) => o.buy ? x < P : x > P;
  let beyond = null, atVol = 0, atSeen = false, blocks = 0, lastAt = 0;
  const see = (p, v, t) => { if (p === P && v) lastAt = Math.max(lastAt, t || 0); if (p == null || !v) return; if (past(p)) { if (beyond == null || (o.buy ? p < beyond : p > beyond)) beyond = p; } else if (p === P) { atVol += v; atSeen = true; } };
  for (const [ts, d] of five || []) { if (ts < since) continue; blocks++; const x = d && d[id]; if (!x) continue;
    see(x.avgLowPrice, x.lowPriceVolume, +ts + 300); see(x.avgHighPrice, x.highPriceVolume, +ts + 300); }
  const L = latest && latest[id];
  if (L) { if (L.lowTime >= since) see(L.low, 1e-9, L.lowTime); if (L.highTime >= since) see(L.high, 1e-9, L.highTime); }
  if (beyond != null) return { est: "full", qty: o.asked, beyond, since, blocks };
  if (atSeen) { const up = Math.min(left, Math.max(1, Math.round(atVol))); return { est: "maybe", qty: (o.qty || 0) + up, upTo: up, since, blocks, lastAt }; }
  return { est: "none", qty: o.qty || 0, since, blocks };
}
// Dec 24 (Sam: "assume that items are bought or sold when blue and factor into advice"): the blue part of a slot's bar is
// what traded at its price since it was last seen. estDone: all of it, so the offer counts as finished. asFilled: the
// offer as it would be with the blue part filled, last filled when that last traded; judged like any part-filled offer
// Dec 25 (Sam: the Itemdex "in order of daily traded value"): gp traded per item over the hourly blocks given (24 of them)
function tradedValue(blocks) {
  const v = {};
  for (const b of blocks || []) for (const id in b || {}) { const x = b[id];
    const g = (x.avgLowPrice || 0) * (x.lowPriceVolume || 0) + (x.avgHighPrice || 0) * (x.highPriceVolume || 0); if (g > 0) v[id] = (v[id] || 0) + g; }
  return v;
}
// Dec 25 (Sam: "a pokedex page ... where we have owned the item or not"): every item with something bought or sold (selling
// one means having had it): when first, on which account, how many bought and sold, and who has had it
function ownedOf(offers, home) {
  const m = new Map();
  for (const o of offers || []) { if (!(o.qty > 0)) continue;
    const id = String(o.id), t = o.at || o.start || 0, a = o.acct || home || TRACKED[0]; if (!t) continue;
    let x = m.get(id); if (!x) m.set(id, x = { first: Infinity, by: a, accts: [], bought: 0, sold: 0 });
    if (t < x.first) { x.first = t; x.by = a; }
    if (!x.accts.includes(a)) x.accts.push(a);
    if (o.buy) x.bought += o.qty; else x.sold += o.qty; }
  return m;
}
// Dec 25: the chat's "Sold 1,520 / 4,000 x Magic logs" lines, roughly read: [{ side, qty, asked, name }], the newest last
function chatFills(text) {
  const num = (s) => { const t = s.replace(/[@OoQ]/g, "0").replace(/[,.]/g, ""); return /^\d+$/.test(t) ? +t : null; }, out = [];
  for (const l of String(text || "").split("\n")) {
    const m = /(b[ao]ught|s[ao]ld)\s+([\d,.@OoQ]+)\s+\S{1,2}\s*(\S+)\s+(?:\S{1,2}\s+)?(.{3,})$/i.exec(l.trim()); if (!m || num(m[2]) == null) continue;
    out.push({ side: /^b/i.test(m[1]) ? "buy" : "sell", qty: num(m[2]), asked: num(m[3]), name: m[4].replace(/[^A-Za-z0-9() ']/g, "").trim() }); }
  return out;
}
// how much of a slot has filled: its bar's share, or the chat's own number when a line for the same item and side agrees
// with the bar (from 1.2% of the offer under it to 3% over: the bar is drawn short, and a line can be from before it moved)
function fillOf(slot, lines) {
  const est = Math.round((slot.fill || 0) * slot.asked), tri = (s) => { const t = " " + s.toLowerCase().replace(/[^a-z0-9() ]/g, "") + " ", o = new Set(); for (let i = 0; i < t.length - 1; i++) o.add(t.slice(i, i + 2)); return o; };
  const a = tri(slot.name || ""); let got = null;
  for (const l of lines || []) { if (l.side !== slot.side || l.qty > slot.asked) continue;
    const b = tri(l.name); let c = 0; for (const x of a) if (b.has(x)) c++; if (2 * c / (a.size + b.size) < 0.5) continue;
    const d = l.qty - est; if (Math.abs(d) <= 1 || (d >= -0.012 * slot.asked && d <= 0.03 * slot.asked)) got = l.qty; }
  // Dec 26: for a buy, a stack in the bag of about that size (slot.bag: its stacks' numbers) is what was collected of it
  if (got == null && slot.side === "buy" && slot.fill > 0 && slot.fill < 1 && est >= 20) { const near = [...new Set(slot.bag || [])].filter((n) => n <= slot.asked && Math.abs(n - est) <= Math.max(2, 0.008 * slot.asked)); if (near.length === 1) return near[0]; }
  return got == null ? est : got;
}
// Dec 25 (Sam: "parse the character name to flag if the wrong account"): which account a roughly read name is ("© Flipping
// Hel:"), by the fewest wrong letters against the best-fitting part of the text; null when none is clearly nearest
function playerOf(text, accts) {
  const L = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""), t = L(text);
  const score = (a) => { const n = L(a); if (!n || t.length < 0.6 * n.length) return 0;
    let row = new Array(t.length + 1).fill(0);   // starts and ends anywhere in the text
    for (let i = 1; i <= n.length; i++) { const nx = [i]; for (let j = 1; j <= t.length; j++) nx[j] = Math.min(row[j] + 1, nx[j - 1] + 1, row[j - 1] + (n[i - 1] === t[j - 1] ? 0 : 1)); row = nx; }
    return 1 - Math.min(...row) / n.length; };
  const s = (accts || []).map((a) => [score(a), a]).sort((x, y) => y[0] - x[0]);
  return s.length && s[0][0] >= 0.7 && (s.length < 2 || s[0][0] - s[1][0] >= 0.2) ? s[0][1] : null;
}
const estDone = (o, ef) => !!ef && (ef.est === "full" || (ef.est === "maybe" && ef.qty >= (o.asked || 0)));
function asFilled(o, ef) {
  if (!ef || ef.est !== "maybe" || !(ef.qty > (o.qty || 0))) return o;
  return Object.assign({}, o, { qty: Math.min(ef.qty, o.asked), at: Math.max(o.at || 0, o.start || 0, ef.lastAt || 0), listed: o.listed === true || !o.qty });
}

// works in Node (backtest, tests) and in the page (Real trades tab), where it becomes window.Trades
// is the amount filled read off a screenshot's bar the one already known, give or take the bar's precision (2% of the offer)?
// Dec 27 (Sam: "Didn't read sale progress right"): 1 of 3 Belle's follies was kept at 0, as a difference of 1 always counted
// as the same; and a bar with something in it is never 0
const sameFill = (read, known, asked) => read === known || (known > 0 && Math.abs(read - known) <= 0.02 * asked);
const API = { slotKnown, sideDoubt, listingCost, dropUnseen, sameFill, movedPairs, mixAccounts, stampAccounts, itemMatch, matchIndex, settleDone, mergeRepeats, seenKey, matchedSales, soldNoBuy, dropShotDupes, matchRow, outboxAfter, settledByAdds, liveOnScreens, applyMobileSlots, slotsBasis, offerKey, accountsOf, TRACKED, chatFills, fillOf, ownedOf, tradedValue, playerOf, estFill, estDone, asFilled, geValue, offersOf, openOffersOf, slotOffersOf, dinkOffers, applyDink, geSlotsOf, knownSlots, applySlots, reconcileSlots, tradesFromSlots, mergeSlotTrades, vanishedListings, buyersFromHours, buyersFromFive, gapSales, applyEdits, allTrades, MANUAL_FILE, adviseOffer, unlistedOf, adviseListing, withHeldSince, flipsOf, recordAt, runsIndex, viewsMatch, summarise, lastShownPick, CLOSED, RAISE_RULE, ruleFor };
if (typeof module !== "undefined" && module.exports) module.exports = API; else window.Trades = API;
})();
