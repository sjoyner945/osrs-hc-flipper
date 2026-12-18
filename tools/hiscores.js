#!/usr/bin/env node
// Dec 18 (Sam: a Herblore / Crafting training plan to come back to): the tracked accounts' skills from the official
// Hardcore Worlds hiscores, saved for the Skills page (skills.html), which can't read the hiscores itself (no CORS).
// Writes <data>/cache/hiscores.json: { at, accounts: { name: { skill: { level, xp, rank } } } }. Runs in the backtest
// Action at most once every 30 minutes; a failure never stops the chain.
"use strict";
const fs = require("fs"), path = require("path");
const Trades = require("./trades.js");
const DIR = process.argv[2] || "data", OUT = path.join(DIR, "cache", "hiscores.json");
const BASE = "https://secure.runescape.com/m=hiscore_oldschool_hardcore_mains/index_lite.json?player=";

(async () => {
  let prev = null; try { prev = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch (e) { /* first run */ }
  const now = Math.floor(Date.now() / 1000);
  if (prev && now - (prev.at || 0) < 1800) { console.log("Hiscores fetched " + Math.round((now - prev.at) / 60) + "m ago; skipping."); return; }
  const out = { at: now, accounts: (prev && prev.accounts) || {} };
  for (const name of Trades.TRACKED) {
    try {
      const r = await fetch(BASE + encodeURIComponent(name), { headers: { "User-Agent": "frawere" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json(), skills = {};
      for (const s of j.skills || []) skills[String(s.name).toLowerCase()] = { level: s.level, xp: s.xp, rank: s.rank };
      out.accounts[name] = { at: now, skills };
      console.log(name + ": " + Object.keys(skills).length + " skills");
    } catch (e) { console.log(name + ": " + e.message); }
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));
})();
