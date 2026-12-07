/**
 * GE Value Screener: receiver for Edd's Grand Exchange trades (Google Apps Script, bound to a Google Sheet).
 *
 * RuneLite's Dink plugin posts a message every time a GE offer buys, sells, progresses or is cancelled. This script
 * stores each one as a row in the sheet's "trades" tab, and serves the rows as JSON for the screener's backtest.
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

function doPost(e) {
  if (!e || !e.parameter || e.parameter.key !== prop_("WRITE_KEY")) return json_({ ok: false, error: "bad key" });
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
  const rows = sheet_().getDataRange().getValues(), head = rows.shift(), since = e.parameter.since || "";
  const trades = rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] instanceof Date ? r[i].toISOString() : r[i]])))
    .filter((t) => !since || String(t.received) > since);
  return json_({ ok: true, trades });
}
