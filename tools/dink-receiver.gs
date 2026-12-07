/**
 * GE Value Screener: receiver for Edd's Grand Exchange trades (Google Apps Script, bound to a Google Sheet).
 *
 * Main use (Dec 7): Edd's Linux PC posts his Flipping Utilities trade file (~/.runelite/flipping/<account>.json) here
 * every 10 minutes from a cron job (…/exec?key=WRITE_KEY&kind=flipping&name=<file name>). The script keeps the latest
 * copy of each file in a Drive folder "GE screener trades" in your Drive, and serves it back with the read key
 * (…/exec?key=READ_KEY&kind=flipping&name=<file name>; without a name it lists the files).
 *
 * It also still accepts RuneLite's Dink plugin, which posts a message every time a GE offer buys, sells, progresses
 * or is cancelled: each becomes a row in the sheet's "trades" tab (…/exec?key=READ_KEY returns them).
 *
 * Set two Script properties (Project Settings → Script properties) before deploying:
 *   WRITE_KEY  a long random string; goes on the end of the URL Edd pastes into Dink (…/exec?key=WRITE_KEY)
 *   READ_KEY   a different long random string; only for reading the trades back (…/exec?key=READ_KEY)
 * Deploy → New deployment → Web app; Execute as: Me; Who has access: Anyone (Dink can't sign in to Google; the keys
 * keep strangers out).
 *
 * The player name Dink sends is not stored.
 */
const COLUMNS = ["received", "world", "accountType", "seasonalWorld", "slot", "status", "itemId", "item", "quantity",
  "priceEach", "marketPrice", "targetPrice", "targetQuantity", "sellerTax"];

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName("trades");
  if (!sh) { sh = ss.insertSheet("trades"); sh.appendRow(COLUMNS); sh.setFrozenRows(1); }
  return sh;
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function folder_() {
  const it = DriveApp.getFoldersByName("GE screener trades");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GE screener trades");
}

function safeName_(n) { return String(n || "flipping.json").replace(/[^A-Za-z0-9 ._-]/g, "_").slice(0, 100); }

function doPost(e) {
  if (!e || !e.parameter || e.parameter.key !== prop_("WRITE_KEY")) return json_({ ok: false, error: "bad key" });
  if (e.parameter.kind === "flipping") {
    // a whole Flipping Utilities file: keep the latest copy, replacing the previous one
    const body = e.postData && e.postData.contents;
    try { JSON.parse(body); } catch (err) { return json_({ ok: false, error: "not JSON" }); }
    const name = safeName_(e.parameter.name), f = folder_(), old = f.getFilesByName(name);
    if (old.hasNext()) old.next().setContent(body); else f.createFile(name, body, "application/json");
    return json_({ ok: true, bytes: body.length });
  }
  let p = null;
  // plain JSON when there is no screenshot; with a screenshot Dink sends multipart and the JSON is in payload_json
  try { p = JSON.parse(e.postData.contents); } catch (err) {
    try { p = JSON.parse(e.parameter.payload_json); } catch (err2) { return json_({ ok: false, error: "unreadable" }); }
  }
  if (!p || p.type !== "GRAND_EXCHANGE" || !p.extra || !p.extra.item) return json_({ ok: true, ignored: true });
  const x = p.extra, it = x.item;
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date().toISOString(), p.world == null ? "" : p.world, p.accountType || "", !!p.seasonalWorld,
      x.slot, x.status, it.id, it.name, it.quantity, it.priceEach, x.marketPrice, x.targetPrice, x.targetQuantity,
      x.sellerTax == null ? "" : x.sellerTax]);
  } finally { lock.releaseLock(); }
  return json_({ ok: true });
}

// GET …/exec?key=READ_KEY[&since=ISO time] → { ok, trades: [ {received, world, …}, … ] }
function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== prop_("READ_KEY")) return json_({ ok: false, error: "bad key" });
  if (e.parameter.kind === "flipping") {
    const f = folder_();
    if (!e.parameter.name) { const out = [], it = f.getFiles(); while (it.hasNext()) { const x = it.next(); out.push({ name: x.getName(), updated: x.getLastUpdated().toISOString(), bytes: x.getSize() }); } return json_({ ok: true, files: out }); }
    const it = f.getFilesByName(safeName_(e.parameter.name));
    if (!it.hasNext()) return json_({ ok: false, error: "no such file" });
    return ContentService.createTextOutput(it.next().getBlob().getDataAsString()).setMimeType(ContentService.MimeType.JSON);
  }
  const rows = sheet_().getDataRange().getValues(), head = rows.shift(), since = e.parameter.since || "";
  const trades = rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] instanceof Date ? r[i].toISOString() : r[i]])))
    .filter((t) => !since || String(t.received) > since);
  return json_({ ok: true, trades });
}
