#!/usr/bin/env node
/* Shadow backtest (review spec, change 1). Run by .github/workflows/backtest.yml every 15 minutes (logging at most every 25).

   For each game mode it:
     1. keeps a cache of 5-minute blocks (last 13h) and hourly blocks (last 7 days), fetching only what's missing;
     2. runs the same ranking core as the page (core.js) with the settings in tools/backtest-config.json;
     3. logs a record for every pick, every ranked item, and the excluded items (all on Hardcore, 200 sampled on the main game);
     4. evaluates earlier records at 4h, 8h and 12h against the blocks that followed them (no look-ahead).

   Usage: node tools/backtest.js <data-dir>      (data-dir = a checkout of the backtest-data branch)
   Files written under data-dir:
     records/YYYY-MM-DD-<mode>.jsonl.gz   one JSON record per line
     results/YYYY-MM-DD-<mode>.jsonl.gz   one line per record and horizon
     cache/blocks-<mode>.json.gz          block cache (not needed by the page)
     cache/meta.json.gz                   mapping, sets, tax-exempt list (refreshed daily)
     hist7-<mode>.json.gz                 7 days of hourly prices for the page (new-factors spec) and the market index
     index.json                           files available, last run, config
*/
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const Core = require("../core.js");

const UA = "frawere";                       // the User-Agent this project uses with the wiki API
const BASES = { hc: "https://prices.runescape.wiki/api/v2/osrs-hc/", main: "https://prices.runescape.wiki/api/v2/osrs/" };
const WIKI = "https://oldschool.runescape.wiki/api.php";
const HORIZONS = [4, 8, 12];
const KEEP_DAYS = 30, FIVE_KEEP_H = 13, HOUR_KEEP_H = 168, MAX_FETCH = 200, CONCURRENCY = 4;
const TOP_N = { hc: Infinity, main: Infinity }, EXCLUDED_N = { hc: Infinity, main: 200 };   // Dec 8: every excluded Hardcore item (was 50 sampled), 200 sampled on the main game   // every ranked item in both modes (main game from Dec 7), so the logged set doesn't depend on the weights
const DIR = path.resolve(process.argv[2] || "data");
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "backtest-config.json"), "utf8"));

// ---------- io ----------
const readGz = (f, dflt) => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (e) { return dflt; } };
const writeGz = (f, obj) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(obj))); };
const readLines = (f) => { try { return zlib.gunzipSync(fs.readFileSync(f)).toString().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
const writeLines = (f, rows) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n")); };
const day = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA } });
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
    } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  throw new Error("fetch failed: " + url);
}
async function pool(jobs, n) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++](); })); }

// blocks are stored compactly: { ts: { id: [avgLow, lowVol, avgHigh, highVol] } }
const pack = (data) => { const o = {}; for (const id in data) { const x = data[id]; o[id] = [x.avgLowPrice, x.lowPriceVolume, x.avgHighPrice, x.highPriceVolume]; } return o; };
const unpack = (o) => { const d = {}; for (const id in o) { const x = o[id]; d[id] = { avgLowPrice: x[0], lowPriceVolume: x[1], avgHighPrice: x[2], highPriceVolume: x[3] }; } return d; };

// ---------- shared metadata (daily) ----------
async function loadMeta() {
  const f = path.join(DIR, "cache", "meta.json.gz"), m = readGz(f, null);
  if (m && Date.now() - m.at < 864e5) return m;
  const mapping = await get(BASES.hc + "mapping"), map = {};
  for (const x of mapping) map[x.id] = { n: x.name, l: x.limit || null, m: x.members ? 1 : 0, d: /dose/i.test(x.examine || "") ? 1 : 0, ha: x.highalch || 0 };
  const byName = {}; for (const id in map) byName[map[id].n.toLowerCase()] = id;
  let sets = null, exempt = [];
  try {
    const j = await get(WIKI + "?action=parse&page=Item_set&prop=wikitext&format=json&formatversion=2");
    sets = {};
    for (const sg of j.parse.wikitext.split("{{#vardefineecho:set").slice(1)) {
      const mm = sg.match(/GEP\|([^}|]+)/); if (!mm) continue;
      const pi = sg.indexOf("vardefineecho:pieces"), pe = sg.indexOf("vardefineecho:profit"); if (pi < 0) continue;
      const parts = [...sg.slice(pi, pe > pi ? pe : undefined).matchAll(/\{\{GEP\|([^}|]+)\}\}/g)].map((x) => x[1].trim());
      if (parts.length) sets[mm[1].trim()] = parts;
    }
  } catch (e) { console.warn("sets:", e.message); }
  try {
    const j = await get(WIKI + "?action=query&list=categorymembers&cmtitle=Category:Items_exempt_from_Grand_Exchange_tax&cmlimit=500&cmnamespace=0&format=json&formatversion=2");
    exempt = j.query.categorymembers.map((x) => byName[x.title.toLowerCase()]).filter(Boolean);
  } catch (e) { console.warn("exempt:", e.message); }
  exempt.push("13190");
  const meta = { at: Date.now(), map, sets, exempt };
  writeGz(f, meta);
  return meta;
}

// ---------- per mode ----------
async function runMode(mode, meta) {
  const B = BASES[mode], cf = path.join(DIR, "cache", "blocks-" + mode + ".json.gz");
  const cache = readGz(cf, { five: {}, hour: {} });
  const [latest, f0, h0] = await Promise.all([get(B + "latest"), get(B + "5m"), get(B + "1h")]);
  const T5 = f0.timestamp, T1 = h0.timestamp;
  cache.five[T5] = pack(f0.data); cache.hour[T1] = pack(h0.data);

  // which blocks we need: 4h window for ranking, plus everything since the oldest record still awaiting evaluation
  const pending = pendingRecords(mode);
  const oldest = pending.length ? Math.min(...pending.map((r) => r.ts)) : T5;
  const from5 = Math.max(T5 - FIVE_KEEP_H * 3600, Math.min(T5 - 47 * 300, oldest - (oldest % 300)));
  const jobs = [];
  for (let ts = T5 - 300; ts >= from5 && jobs.length < MAX_FETCH; ts -= 300) {
    if (!cache.five[ts]) jobs.push(async () => { const j = await get(B + "5m?timestamp=" + ts); if (j && j.data) cache.five[ts] = pack(j.data); });
  }
  for (let k = 1; k < HOUR_KEEP_H; k++) {
    const ts = T1 - k * 3600;
    if (!cache.hour[ts]) jobs.push(async () => { const j = await get(B + "1h?timestamp=" + ts); if (j && j.data) cache.hour[ts] = pack(j.data); });
  }
  let main24 = {};
  if (mode === "hc") jobs.push(async () => { const j = await get(BASES.main + "24h"); main24 = (j && j.data) || {}; });
  await pool(jobs, CONCURRENCY);
  archiveFive(mode, cache.five);   // before the cache drops blocks older than 13h
  for (const ts of Object.keys(cache.five)) if (+ts < T5 - FIVE_KEEP_H * 3600) delete cache.five[ts];
  for (const ts of Object.keys(cache.hour)) if (+ts <= T1 - HOUR_KEEP_H * 3600) delete cache.hour[ts];
  writeGz(cf, cache);

  // ---- 1. rank and log ----
  const now = T5 + 300;
  const five = new Map(), hour = new Map();
  for (const ts of Object.keys(cache.five).map(Number).filter((t) => t > T5 - 48 * 300).sort((a, b) => b - a)) five.set(ts, unpack(cache.five[ts]));
  for (const ts of Object.keys(cache.hour).map(Number).filter((t) => t > T1 - 24 * 3600).sort((a, b) => b - a)) hour.set(ts, unpack(cache.hour[ts]));
  // 7 days of hourly blocks as per-item arrays (new-factors spec): { ts: [oldest → newest], items: { id: [lows, highs, lowVols, highVols] } }
  const hts = Object.keys(cache.hour).map(Number).sort((a, b) => a - b), hist7 = { ts: hts, items: {} };
  hts.forEach((t, i) => { const b = cache.hour[t]; for (const id in b) { const x = b[id];
    const a = hist7.items[id] || (hist7.items[id] = [new Array(hts.length).fill(0), new Array(hts.length).fill(0), new Array(hts.length).fill(0), new Array(hts.length).fill(0)]);
    a[0][i] = x[0] || 0; a[1][i] = x[2] || 0; a[2][i] = x[1] || 0; a[3][i] = x[3] || 0; } });
  const index = Core.marketIndex(hist7);
  // for the page: prices only, items with at least 24 two-sided hours, plus the index (volumes stay here)
  const pageItems = {};
  for (const id in hist7.items) { const [lo, hi] = hist7.items[id]; let n = 0; for (let i = 0; i < lo.length; i++) if (lo[i] && hi[i]) n++;
    if (n >= 24) pageItems[id] = [lo.map((x) => Math.round(x)), hi.map((x) => Math.round(x))]; }
  writeGz(path.join(DIR, "hist7-" + mode + ".json.gz"), { at: T1, ts: hts, index: index && { v: index.v.map((x) => round(x, 3)), basket: index.basket }, items: pageItems });
  const snap = { world: mode, map: meta.map, latest: latest.data, five, hour, main24, series: {}, sets: meta.sets, exempt: new Set(meta.exempt), locks: [], hist7, index };
  const settings = Object.assign({}, CONFIG.settings[mode], { now });
  // the exact inputs of this run, overwritten each time: lets any run be reproduced, and seeds test fixtures
  const packMap = (m) => { const o = {}; for (const [ts, d] of m) o[ts] = pack(d); return o; };
  writeGz(path.join(DIR, "cache", "snapshot-" + mode + ".json.gz"), { mode, now, settings, map: meta.map, latest: latest.data,
    five: packMap(five), hour: packMap(hour), main24, sets: meta.sets, exempt: meta.exempt });
  const E = Core.engine(snap, settings);
  const rows = E.analyse(), plan = E.makePlan();
  const recs = [], seen = new Set();
  const settingsKey = JSON.stringify(CONFIG.settings[mode]);
  const base = (r) => ({ ts: now, mode, settings: settingsKey, ref: r.ref, sigma: r.sigma, score: round(r.score, 2), zBasis: r.zBasis });
  const factors = (r) => { const o = {}; for (const [k] of Core.FACTORS) o[k] = [round(factorValue(k, r), 6), round(r["f_" + k], 4)]; return o; };
  // the latest trades at ranking time (Dec 6): the alternative bid "last instant-sell + 1" is scored from these
  const lastOf = (id) => { const x = latest.data[id] || {};
    return { lastLo: x.low != null ? x.low : null, lastLoT: x.lowTime || null, lastHi: x.high != null ? x.high : null, lastHiT: x.highTime || null }; };
  const itemRec = (r, extra) => Object.assign(base(r), lastOf(r.id), {
    kind: "item", ids: [String(r.id)], Q: r.Q, buy: r.buy, list: r.sell, ibuy: r.ibuy, isell: r.isell, mkt: round(r.curLo, 2), mktHi: round(r.curHi, 2),
    lvl: r.lvlDir ? { dir: r.lvlDir, age: round(r.lvlAge, 1), gap: round(r.lvlGap, 4), post: r.lvlPost.map((x) => round(x, 2)), buy: r.lvlBuy, list: r.lvlSell } : null,
    margin: r.margin, fillQ: r.fillQ, fillTimeH: round(r.fillH, 3), p4h: r.p4h, factors: factors(r), failedChecks: r.failed || [], nf: nfOf(r),
    legs: [{ id: String(r.id), side: "buy", qty: r.Q, price: r.buy }, { id: String(r.id), side: "sell", qty: r.Q, price: r.sell }], bondFee: r.conv || 0
  }, extra);
  plan.picks.forEach((p, i) => {
    let rec;
    if (p.kind === "decant") rec = Object.assign(base(p), { kind: "decant", ids: [String(p.a.id), String(p.b.id)], Q: p.Q, buy: p.a.buy, list: p.b.sell, margin: null, fillQ: p.Q,
      fillTimeH: round(p.fillH, 3), p4h: round(p.p4h, 0), factors: factors(p), failedChecks: [],
      legs: [{ id: String(p.a.id), side: "buy", qty: p.Q, price: p.a.buy }, { id: String(p.b.id), side: "sell", qty: p.nB, price: p.b.sell }], bondFee: 0 });
    else if (p.kind === "set") rec = Object.assign(base(p), { kind: "set", ids: [String(p.set.id), ...p.pieces.map((x) => String(x.id))], Q: p.Q, buy: p.set.buy, list: p.sell, margin: null,
      fillQ: p.Q, fillTimeH: round(p.fillH, 3), p4h: round(p.p4h, 0), factors: factors(p), failedChecks: [],
      legs: [{ id: String(p.set.id), side: "buy", qty: p.Q, price: p.set.buy }, ...p.pieces.map((x) => ({ id: String(x.id), side: "sell", qty: p.Q, price: x.sell }))], bondFee: 0 });
    else { const orig = rows.find((x) => x.id === p.id); rec = itemRec(p, { factors: factors(orig || p) }); }
    Object.assign(rec, { picked: true, slotIndex: i, sample: "pick" });
    recs.push(rec); seen.add(rec.kind + rec.ids.join(","));
  });
  rows.slice().sort((a, b) => b.score - a.score).slice(0, TOP_N[mode]).forEach((r) => {
    const rec = itemRec(r, { picked: false, slotIndex: null, sample: "top" });
    const key = "item" + rec.ids.join(",");
    if (seen.has(key)) { const p = recs.find((x) => x.kind + x.ids.join(",") === key); if (p) p.alsoTop = true; return; }
    recs.push(rec); seen.add(key);
  });
  const excluded = Object.values(E.all).filter((r) => !r.ok && r.failed && r.failed.length && r.Q >= 1 && r.buy > 0);
  shuffle(excluded).slice(0, EXCLUDED_N[mode]).forEach((r) => recs.push(itemRec(r, { picked: false, slotIndex: null, sample: "excluded", score: null })));
  recs.forEach((r) => r.id = r.ts + "-" + mode + "-" + r.kind + "-" + r.ids.join("."));
  const rf = path.join(DIR, "records", day(now) + "-" + mode + ".jsonl.gz");
  const existing = readLines(rf);
  // at most one logging round every 25 minutes per mode, however often the Action fires
  // (a settings change logs straight away, so a new experiment starts without waiting)
  const last = existing.length ? existing[existing.length - 1] : null;
  const logged = !last || now - last.ts >= 1500 || last.settings !== settingsKey;
  if (logged) writeLines(rf, existing.concat(recs));

  // ---- 2. evaluate earlier records whose horizon has passed ----
  const lastBlockEnd = Math.max(...Object.keys(cache.five).map(Number)) + 300;
  const net = (p, id) => E.net(p, id);
  const byDay = {};
  for (const rec of pendingRecords(mode)) {
    const done = doneSet(mode, rec.ts);
    for (const H of HORIZONS) {
      if (done.has(rec.id + "@" + H) || rec.ts + H * 3600 > lastBlockEnd) continue;
      const res = evaluate(rec, H, cache.five, CONFIG.settings[mode].share / 100, net, CONFIG.checkInH);
      if (!res) continue;
      (byDay[day(rec.ts)] = byDay[day(rec.ts)] || []).push(Object.assign({ id: rec.id, h: H }, res));
    }
  }
  for (const d in byDay) { const f = path.join(DIR, "results", d + "-" + mode + ".jsonl.gz"); writeLines(f, readLines(f).concat(byDay[d])); }
  return { picks: plan.picks.length, records: logged ? recs.length : 0, evaluated: Object.values(byDay).reduce((s, a) => s + a.length, 0) };
}

// ---- Edd's real trades (Dec 7): read via the TRADES_URL secret; only an aggregate summary is written ----
async function realTrades(meta) {
  const url = process.env.TRADES_URL; if (!url) return null;
  const T = require("./trades.js"), sep = url.includes("?") ? "&" : "?";
  // own fetch: the URL holds the read key, so errors never include it (the summary lands on the public data branch)
  const getT = async (u) => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u); if (r.ok) return await r.json(); } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1))); } throw new Error("trades receiver did not answer"); };
  const list = await getT(url + sep + "kind=flipping");
  if (!list || !list.ok) throw new Error("trades list: " + (list && list.error || "no answer"));
  const out = {}, mode = "hc";     // Edd plays Hardcore; his file sits in the plugin's hc folder
  const records = [];
  for (const f of fs.existsSync(path.join(DIR, "records")) ? fs.readdirSync(path.join(DIR, "records")).filter((f) => f.endsWith("-" + mode + ".jsonl.gz")).sort() : [])
    for (const r of readLines(path.join(DIR, "records", f))) records.push({ ts: r.ts, kind: r.kind, ids: r.ids, sample: r.sample, picked: r.picked, margin: r.margin, buy: r.buy, score: r.score });
  records.sort((a, b) => a.ts - b.ts);
  const net = (p) => p;           // Hardcore worlds: no GE tax
  let offers = [], bodies = [];
  const F = require("./fillcheck.js");
  for (const file of list.files || []) {
    const body = await getT(url + sep + "kind=flipping&name=" + encodeURIComponent(file.name));
    if (body && body.trades) { offers = offers.concat(T.offersOf(body)); bodies.push(body); }
  }
  // the history of RuneLite's GE slots (Dec 9): fill times for the fill check, and trades Flipping Utilities missed
  // (offers placed or collected on mobile, seen when RuneLite next logs in), added to his offers
  let snaps = [];
  try {
    const sl = await getT(url + sep + "kind=slots");
    for (const sf of (sl && sl.ok && sl.files) || []) {
      if (!/^slots-\d{4}-\d{2}-\d{2}\.jsonl$/.test(sf.name)) continue;
      let txt = null;
      for (let i = 0; i < 3 && txt == null; i++) { try { const r = await fetch(url + sep + "kind=slots&name=" + encodeURIComponent(sf.name)); if (r.ok) txt = await r.text(); } catch (e) { /* retry */ } }
      for (const line of (txt || "").split("\n")) { if (!line.trim()) continue; try { snaps.push(JSON.parse(line)); } catch (e) { /* skip a bad line */ } }
    }
  } catch (e) { console.warn("slots: not read"); }
  const accounts = (list.files || []).map((f) => String(f.name).replace(/\.json$/i, "")).filter((n) => n !== "ge-slots");
  const fileOffers = offers, merged = T.mergeSlotTrades(fileOffers, T.tradesFromSlots(snaps, (snap) => T.geSlotsOf(snap, accounts)));
  offers = merged.offers;
  // Dec 11: listings that went while nothing was recording count as sold when the archived blocks show buyers at their
  // price meanwhile, and the trade tape's edits (views-1970-01-01.jsonl) apply, as on the page (trades.js allTrades)
  const ad5 = path.join(DIR, "archive"), five5 = {};
  for (const f of fs.existsSync(ad5) ? fs.readdirSync(ad5).filter((f) => f.startsWith("five-" + mode + "-")) : []) Object.assign(five5, readGz(path.join(ad5, f), {}));
  const blocks5 = Object.keys(five5).map(Number).sort((a, b) => a - b).map((t) => ({ t, d: five5[t] }));
  let edits = [];
  try {
    let txt = null;
    for (let i = 0; i < 3 && txt == null; i++) { try { const r = await fetch(url + sep + "kind=views&name=" + encodeURIComponent(T.MANUAL_FILE)); if (r.ok) txt = await r.text(); } catch (e) { /* retry */ } }
    for (const line of (txt || "").split("\n")) { if (!line.trim()) continue; try { edits.push(JSON.parse(line)); } catch (e) { /* skip a bad line (or "no such file") */ } }
  } catch (e) { console.warn("trade edits: not read"); }
  const vanished = T.vanishedListings(snaps, (snap) => T.geSlotsOf(snap, accounts), offers);
  const every = T.allTrades(offers, vanished, T.buyersFromFive(blocks5), edits);
  offers = every.offers;
  // what Edd's page showed (Dec 8): views shared as CONFIG.tradesViewer, for the days he traded and the day before;
  // matched to his buys in the summary only, never written to the data branch
  let views = null;
  try {
    const vl = await getT(url + sep + "kind=views"), want = new Set();
    for (const o of offers) { want.add(day(o.start)); want.add(day(o.start - 86400)); }
    views = [];
    for (const vf of (vl && vl.ok && vl.files) || []) {
      const m = vf.name.match(/^views-(\d{4}-\d{2}-\d{2})\.jsonl$/); if (!m || !want.has(m[1])) continue;
      let txt = null;
      for (let i = 0; i < 3 && txt == null; i++) { try { const r = await fetch(url + sep + "kind=views&name=" + encodeURIComponent(vf.name)); if (r.ok) txt = await r.text(); } catch (e) { /* retry */ } }
      for (const line of (txt || "").split("\n")) { if (!line.trim()) continue; try { const v = JSON.parse(line);
        if (String(v.who || "").toLowerCase() === String(CONFIG.tradesViewer || "").toLowerCase()) views.push(v); } catch (e) { /* skip a bad line */ } }
    }
  } catch (e) { console.warn("views: not read"); views = null; }
  const flips = T.flipsOf(offers, net), byDay = {};
  for (const o of offers) (byDay[day(o.start)] = byDay[day(o.start)] || { offers: [], flips: [] }).offers.push(o);
  for (const f of flips) (byDay[day(f.sold)] = byDay[day(f.sold)] || { offers: [], flips: [] }).flips.push(f);
  for (const d in byDay) out[d] = T.summarise(byDay[d].offers, byDay[d].flips, records, views && views.filter((v) => day(v.at) === d));
  const all = Object.assign(T.summarise(offers, flips, records, views), { tradesFromSlots: merged.added, fileOffers: fileOffers.length, salesAssumed: every.assumed, tradesAdded: every.added, tradesHidden: every.hidden.size, listingsEnded: every.ended.length });
  fs.mkdirSync(path.join(DIR, "trades"), { recursive: true });
  // test 2 (spec v2, Dec 9): the backtest's fill rule replayed at Edd's real buys over the archived five-minute
  // blocks; totals only (trades/fillcheck-hc.json)
  try {
    const ad = path.join(DIR, "archive"), five = {};
    for (const f of fs.existsSync(ad) ? fs.readdirSync(ad).filter((f) => f.startsWith("five-" + mode + "-")) : []) Object.assign(five, readGz(path.join(ad, f), {}));
    const blocks = Object.keys(five).map(Number).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
    const sp = F.slotPaths(snaps, (snap) => T.geSlotsOf(snap, accounts));
    const fc = sp.length ? F.fillCheck(sp, blocks, CONFIG.settings[mode].share / 100) : null;
    const extra = { source: sp.length ? "GE slot history" : "waiting for GE slot history", slotSnapshots: snaps.length,
      data: F.fileShape(bodies), vsShown: views ? F.vsShown(offers, views, T.lastShownPick) : null };
    fs.writeFileSync(path.join(DIR, "trades", "fillcheck-" + mode + ".json"), JSON.stringify(Object.assign({ updated: Math.floor(Date.now() / 1000) }, fc || {}, extra)));
  } catch (e) { console.warn("fill check: " + e.message); }
  fs.writeFileSync(path.join(DIR, "trades", "summary-" + mode + ".json"), JSON.stringify({ updated: Math.floor(Date.now() / 1000), files: (list.files || []).length, all, byDay: out }));
  return { files: (list.files || []).length, offers: offers.length, flips: flips.length };
}

// records from the last 13h that still lack a result for some horizon
function pendingRecords(mode) {
  const nowS = Date.now() / 1000, out = [];
  for (const d of [day(nowS - 86400), day(nowS)]) {
    const recs = readLines(path.join(DIR, "records", d + "-" + mode + ".jsonl.gz"));
    if (!recs.length) continue;
    const done = doneSet(mode, recs[0].ts);
    for (const r of recs) if (r.ts > nowS - 13.5 * 3600 && HORIZONS.some((H) => !done.has(r.id + "@" + H))) out.push(r);
  }
  return out;
}
const doneCache = {};
function doneSet(mode, ts) {
  const f = path.join(DIR, "results", day(ts) + "-" + mode + ".jsonl.gz");
  // only results from the current evaluator count as done, so a change to it re-scores recent records
  if (!doneCache[f]) doneCache[f] = new Set(readLines(f).filter((x) => x.v === EVAL_VERSION).map((x) => x.id + "@" + x.h));
  return doneCache[f];
}

/* Evaluate a record over horizon H hours using only blocks that start after rec.ts. Buys fill from `share` of the
   instant-sell volume priced at or below each bid, from the start.
   - seq (check-in model, the semi-AFK default): at every check-in (every checkInH hours after the record) whatever has
     been bought so far and not yet listed is put up for sale; listed stock then fills from `share` of the instant-buy
     volume at or above the list price. Unfilled buys stay open.
   - par: listings fill from the start, as if bought stock could be sold immediately (an upper bound).
   Anything bought but unsold at the horizon is valued at the window's last-hour instant-sell VWAP, after tax. */
const EVAL_VERSION = 4;   // 4: unsold listings re-priced down at each check-in; salesPL / heldNow / heldAtList
function evaluate(rec, H, five, share, net, checkInH) {
  const end = rec.ts + H * 3600, C = (checkInH || 2) * 3600;
  const blocks = Object.keys(five).map(Number).filter((t) => t >= rec.ts && t < end).sort((a, b) => a - b).map((t) => ({ t, d: five[t] }));
  if (!blocks.length) return null;
  const buys = rec.legs.filter((l) => l.side === "buy"), sells = rec.legs.filter((l) => l.side === "sell");
  const run = (parallel) => {
    const got = buys.map(() => 0), sold = sells.map(() => 0), px = sells.map((l) => l.price), steps = sells.map(() => 0), rev = sells.map(() => 0);
    const fracNow = () => Math.min(...buys.map((l, i) => got[i] / l.qty));
    // the last hour's VWAPs before time t: [instant-sell, instant-buy]
    const vwaps = (id, t) => { let a = 0, av = 0, b_ = 0, bv = 0;
      for (const b of blocks) { if (b.t >= t || b.t < t - 3600) continue; const x = b.d[id]; if (!x) continue;
        if (x[0] != null && x[1]) { a += x[0] * x[1]; av += x[1]; } if (x[2] != null && x[3]) { b_ += x[2] * x[3]; bv += x[3]; } }
      return [av ? a / av : null, bv ? b_ / bv : null]; };
    let listed = parallel ? 1 : 0, nextCheck = rec.ts + C;   // listed = fraction of each sell leg put up so far
    for (const b of blocks) {
      if (b.t >= nextCheck) {
        // check-in: whatever was already listed and hasn't sold is re-priced (v4): to the buyers' price now, then a
        // step further into the gap to the sellers' price each check-in (Core.LADDER), then at the sellers' price;
        // never raised. Then list what was bought since (sequential model).
        sells.forEach((l, i) => { if ((parallel ? fracNow() : listed) <= 0 || sold[i] >= (parallel ? fracNow() : listed) * l.qty - 1e-9) return;
          const [lo, hi] = vwaps(l.id, b.t), k = steps[i]++; if (lo == null || hi == null) return;
          const f = k < Core.LADDER.length ? Core.LADDER[k] : 1; px[i] = Math.min(px[i], Math.round(hi - f * (hi - lo))); });
        if (!parallel) listed = fracNow();
        while (nextCheck <= b.t) nextCheck += C;
      }
      buys.forEach((l, i) => { const x = b.d[l.id]; if (x && x[0] != null && x[0] <= l.price) got[i] = Math.min(l.qty, got[i] + share * x[1]); });
      const avail = parallel ? fracNow() : listed;
      sells.forEach((l, i) => { const x = b.d[l.id]; if (x && x[2] != null && x[2] >= px[i]) { const before = sold[i];
        sold[i] = Math.min(avail * l.qty, sold[i] + share * x[3]); if (sold[i] > before) rev[i] += (sold[i] - before) * (net(px[i], l.id) - (rec.bondFee || 0)); } });
    }
    const frac = fracNow();
    let proceeds = 0, cost = 0, unsoldValue = 0, unsoldAtList = 0, adverse = false;
    buys.forEach((l, i) => cost += got[i] * l.price);
    sells.forEach((l, i) => {
      const can = frac * l.qty, s_ = Math.min(sold[i], can), u = can - s_, exit = exitPrice(blocks, l.id);
      proceeds += sold[i] > 0 ? rev[i] * s_ / sold[i] : 0;
      unsoldValue += u * ((exit != null ? net(exit, l.id) : 0) - (rec.bondFee || 0));
      unsoldAtList += u * (net(px[i], l.id) - (rec.bondFee || 0));
      if (rec.kind === "item" && exit != null && exit < rec.buy) adverse = true;
    });
    const planned = buys.reduce((s_, l) => s_ + l.qty * l.price, 0);
    const realised = proceeds + unsoldValue - cost;
    // the split: profit on what sold, and the stock still held valued two ways, both after tax: sold to buyers now
    // (the worst case, what "realised" uses) and if the current listing fills
    const soldShare = frac > 0 && sells.length ? sells.reduce((s_, l, i) => s_ + Math.min(sold[i], frac * l.qty) / (frac * l.qty), 0) / sells.length : 0;
    return {
      bought: round(frac * (buys[0] ? buys[0].qty : 0), 2), boughtFrac: round(frac, 4),
      sold: round(sells.reduce((s_, l, i) => s_ + Math.min(sold[i], frac * l.qty), 0), 2),
      soldFrac: round(soldShare, 4),
      realised: round(realised, 0), roi: round(planned ? realised / planned : 0, 5), adverse,
      salesPL: round(proceeds - cost * soldShare, 0), heldNow: round(unsoldValue - cost * (1 - soldShare), 0), heldAtList: round(unsoldAtList - cost * (1 - soldShare), 0),
      lastList: sells.length === 1 ? px[0] : undefined, cuts: Math.max(0, ...steps)
    };
  };
  const out = { v: EVAL_VERSION, checkInH: checkInH || 2, seq: run(false), par: run(true), predicted: rec.p4h };
  // alternative bid (Dec 6, logged only): when the latest instant-sell is below the past-hour sell VWAP, the bid that
  // filled at the VWAP has likely gone, so bid latest instant-sell + 1 gp instead. Scored the same way (seq only).
  const alt = altBid(rec);
  if (alt != null) {
    const r2 = Object.assign({}, rec, { lvl: null, buy: alt, legs: rec.legs.map((l) => l.side === "buy" ? Object.assign({}, l, { price: alt }) : l) });
    const a = evaluate(r2, H, five, share, net, checkInH);
    if (a) out.alt = { buy: alt, seq: a.seq };
  }
  // alternative listing (Dec 7, logged only): the mirror of the alternative bid. When the latest instant-buy is above
  // the past-hour buy VWAP (e.g. Cosmic rune at 19:50: buyers paying 195 vs a 177 VWAP), list at that trade - 1 gp
  // instead of under the VWAP; the same 2h price-cut ladder applies. Scored the same way (seq only), real bid kept.
  const al = altList(rec);
  if (al != null) {
    const r4 = Object.assign({}, rec, { lastLo: null, lvl: null, list: al, legs: rec.legs.map((l) => l.side === "sell" ? Object.assign({}, l, { price: al }) : l) });
    const a = evaluate(r4, H, five, share, net, checkInH);
    if (a) out.altList = { list: al, seq: a.seq };
  }
  // price break (Dec 7, logged only): on items where both sides moved to a new level in the 4h window, the prices
  // anchored to the trades since the break, scored the same way (seq only)
  const lv = lvlPrices(rec);
  if (lv) {
    const r3 = Object.assign({}, rec, { buy: lv.buy, list: lv.list, legs: rec.legs.map((l) => Object.assign({}, l, { price: l.side === "buy" ? lv.buy : lv.list })) });
    delete r3.lastLo;   // so the alternative-bid branch doesn't run again inside
    const a = evaluate(r3, H, five, share, net, checkInH);
    if (a) out.lvl = { buy: lv.buy, list: lv.list, dir: rec.lvl.dir, seq: a.seq };
  }
  return out;
}
function lvlPrices(rec) {
  if (rec.kind !== "item" || !rec.lvl || rec.lvl.buy == null || rec.lvl.list == null) return null;
  if (rec.lvl.buy === rec.buy && rec.lvl.list === rec.list) return null;
  return { buy: rec.lvl.buy, list: rec.lvl.list };
}
function altBid(rec) {
  if (rec.kind !== "item" || rec.lastLo == null || rec.mkt == null || rec.buy < 100 || !(rec.lastLo < rec.mkt)) return null;
  const b = rec.lastLo + 1;
  return b < rec.buy ? b : null;
}
function altList(rec) {
  if (rec.kind !== "item" || rec.lastHi == null || rec.mktHi == null || rec.list == null || rec.list < 100 || !(rec.lastHi > rec.mktHi)) return null;
  const l = rec.lastHi - 1;
  return l > rec.list ? l : null;
}
function exitPrice(blocks, id) {
  const last = blocks.slice(-12); let pv = 0, v = 0;
  for (const b of last) { const x = b.d[id]; if (x && x[0] != null && x[1]) { pv += x[0] * x[1]; v += x[1]; } }
  if (v) return pv / v;
  for (let i = blocks.length - 1; i >= 0; i--) { const x = blocks[i].d[id]; if (x && x[0] != null) return x[0]; }
  return null;
}
// new-factors spec measures, logged with every item record so the backtest can judge them before they carry weight
function nfOf(r) {
  const o = {}; for (const k of ["rhoL", "rhoH", "VL", "VH", "neffL", "neffH", "maxL", "maxH", "veffL", "veffH", "steady", "flowNow", "flow24", "flow",
    "persist", "persist24", "crash", "q05", "worst", "crashH", "zRel", "drift", "slope6", "drift6", "pSell", "evMargin", "buyAct", "buyAct1", "buyAge", "sellSpread", "buyDir", "sizeH"]) o[k] = round(r[k], 5);
  return o;
}
function factorValue(k, r) {
  const v = { profit: r.p4h, roi: r.roi, nowroi: r.nowRoi, msig: r.msig, entry: r.entry, cons: r.cons, cheap: r.z == null ? null : -r.z,
    main: r.gap == null ? null : -r.gap, speed: r.fillH == null ? null : -r.fillH, liq: r.liq, trend: r.trend, alch: r.alchFloor,
    steady: r.steady, persist: r.persist, flow: r.flow, crash: r.crash == null ? null : -r.crash,
    buyAct: r.buyAct, buyAct1: r.buyAct1, buyFresh: r.buyAge == null ? null : -r.buyAge, sellTight: r.sellSpread == null ? null : -r.sellSpread,
    buyDir: r.buyDir, gpMargin: r.margin, sizeFit: r.sizeH == null ? null : -r.sizeH }[k];
  return v == null || !isFinite(v) ? null : v;
}
const round = (x, d) => x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Dec 8: every five-minute block is archived by UTC day (archive/five-<mode>-<day>.json.gz, { ts: packed block } as in
// the cache), so new ideas can be replayed over all past prices instead of the cache's last 13 hours. Hardcore is kept
// for good; the main game (ranking on hold) for ARCHIVE_MAIN_DAYS days.
const ARCHIVE_MAIN_DAYS = 7;
function archiveFive(mode, five, dir = path.join(DIR, "archive"), now = Date.now() / 1000) {
  const byDay = {};
  for (const ts in five) (byDay[day(+ts)] = byDay[day(+ts)] || {})[ts] = five[ts];
  for (const d in byDay) {
    const f = path.join(dir, "five-" + mode + "-" + d + ".json.gz"), cur = readGz(f, {});
    let added = 0; for (const ts in byDay[d]) if (!cur[ts]) { cur[ts] = byDay[d][ts]; added++; }
    if (added) writeGz(f, cur);
  }
  if (mode === "main" && fs.existsSync(dir)) {
    const cutoff = day(now - ARCHIVE_MAIN_DAYS * 86400);
    for (const f of fs.readdirSync(dir)) { const m = f.match(/^five-main-(\d{4}-\d{2}-\d{2})\.json\.gz$/); if (m && m[1] < cutoff) fs.unlinkSync(path.join(dir, f)); }
  }
}

function prune() {
  const cutoff = day(Date.now() / 1000 - KEEP_DAYS * 86400);
  for (const sub of ["records", "results"]) {
    const d = path.join(DIR, sub); if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) if (f.slice(0, 10) < cutoff) fs.unlinkSync(path.join(d, f));
  }
}
function writeIndex(summary) {
  const list = (sub) => { const d = path.join(DIR, sub); return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".jsonl.gz")).sort() : []; };
  fs.writeFileSync(path.join(DIR, "index.json"), JSON.stringify({ updated: Math.floor(Date.now() / 1000), config: CONFIG, horizons: HORIZONS,
    records: list("records"), results: list("results"), lastRun: summary }, null, 1));
}

if (require.main === module) (async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const meta = await loadMeta();
  const summary = {};
  for (const mode of ["hc", "main"]) {
    try { summary[mode] = await runMode(mode, meta); }
    catch (e) { console.error(mode, e); summary[mode] = { error: String(e.message || e) }; }
  }
  try { const t = await realTrades(meta); if (t) summary.trades = t; }
  catch (e) { console.error("trades", e); summary.trades = { error: String(e.message || e) }; }
  // "play like Edd" simulation over every archived price block (Dec 8): one summary per run, sim/summary-hc.json
  try {
    const S = require("./sim.js"), { runs, blocks } = S.load(DIR, "hc", 0), cash = CONFIG.settings.hc.cash;
    if (runs.length && blocks.length) {
      const variants = {}; for (const [label, o] of S.VARIANTS) variants[label] = S.simulate(runs, blocks, Object.assign({ cash }, o));
      fs.mkdirSync(path.join(DIR, "sim"), { recursive: true });
      fs.writeFileSync(path.join(DIR, "sim", "summary-hc.json"), JSON.stringify({ updated: Math.floor(Date.now() / 1000), from: blocks[0].t, to: blocks[blocks.length - 1].t + 300,
        cash, defaults: S.DEFAULTS, variants }));
      summary.sim = { runs: runs.length, blocks: blocks.length };
    }
  } catch (e) { console.error("sim", e); summary.sim = { error: String(e.message || e) }; }
  prune();
  writeIndex(summary);
  console.log(JSON.stringify(summary));
  if (Object.values(summary).every((s) => s.error)) process.exit(1);
})();

module.exports = { evaluate, exitPrice, altBid, altList, lvlPrices, archiveFive, realTrades, EVAL_VERSION };
