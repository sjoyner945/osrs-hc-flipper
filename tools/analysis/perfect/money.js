// Perfect play: each account's money per day (coins plus what its open offers hold), the day's median, from the shared edit log
// (acctCash and mobileSlots, both within 15 minutes). A day without a reading keeps the last one. Reliable from 28 Dec 2026.
// Usage: node money.js <work dir> <first day> <last day>   reads raw/edits.jsonl, writes money.json (private: keep out of the repo)
"use strict";
const fs = require("fs"), path = require("path"), [W, FROM, TO] = process.argv.slice(2), A = ["Hal Raiser", "Flipping Hal", "Hals Angel"];
const num = (v) => { const m = String(v).replace(/,/g, "").match(/^([\d.]+)([kmb]?)$/i); return m ? +m[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1) : null; };
const ev = fs.readFileSync(path.join(W, "raw", "edits.jsonl"), "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
  .filter((x) => x && x.op === "state" && (x.store === "acctCash" || x.store === "mobileSlots")).sort((a, b) => a.t - b.t);
const cash = {}, slots = {}, got = {}, day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
for (const x of ev) for (const a of A) { const v = x.value && x.value[a]; if (v == null) continue;
  if (x.store === "acctCash") { const at = (x.value._t || {})[a], c = num(v); if (at && c != null) cash[a] = { c, at: at / 1000 }; } else slots[a] = v;
  if (!cash[a] || !slots[a] || Math.abs(cash[a].at - slots[a].at) >= 900) continue;
  const t = Math.max(cash[a].at, slots[a].at), k = a + "|" + day(t);
  (got[k] = got[k] || new Map()).set(t, cash[a].c + slots[a].slots.reduce((s, o) => s + Math.max(0, o.asked - (o.qty || 0)) * o.price, 0)); }
const days = []; for (let t = Date.parse(FROM + "T00:00:00Z"); t <= Date.parse(TO + "T00:00:00Z"); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
const m = {}; for (const a of A) { const read = (d) => { const g = got[a + "|" + d]; if (!g) return null; const v = [...g.values()].sort((p, q) => p - q); return +(v[v.length >> 1] / 1e6).toFixed(2); };
  let last = null; for (const k of Object.keys(got).filter((k) => k.startsWith(a + "|") && k.split("|")[1] < FROM).sort()) last = read(k.split("|")[1]);
  m[a] = days.map((d) => { const v = read(d); if (v != null) last = v; return last || 0; });
  console.log(a, days.map((d, i) => d.slice(5) + " " + m[a][i] + (read(d) == null ? " (no reading)" : "")).join(", ")); }
fs.writeFileSync(path.join(W, "money.json"), JSON.stringify({ from: FROM, m }));
