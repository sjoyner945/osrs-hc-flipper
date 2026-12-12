/**
 * GE Value Screener: receiver for Edd's trades (Google Apps Script).
 *
 * Edd's Linux PC posts his Flipping Utilities trade file (~/.runelite/flipping/<account>.json) here every 10 minutes
 * from a cron job:  …/exec?key=WRITE_KEY&kind=flipping&name=<file name>
 * The script keeps the latest copy of each file in a Drive folder "GE screener trades" in the deploying account, and
 * serves it back with the read key:  …/exec?key=READ_KEY&kind=flipping&name=<file name>  (no name: list the files).
 *
 * Set two Script properties (Project Settings → Script properties) before deploying:
 *   WRITE_KEY  a long random string, used by Edd's cron job
 *   READ_KEY   a different long random string, used by the screener's backtest
 * Deploy → New deployment → Web app; Execute as: Me; Who has access: Anyone (the cron job can't sign in to Google;
 * the keys keep strangers out).
 *
 * Page views (Dec 8): a browser that has the read key and a "share as" name sends what the Screener showed each time it
 * ranks: POST …/exec?key=READ_KEY&kind=view with a small JSON body (time, name, cash and slots, picks, top 30). Each is
 * added as a line to "views-<UTC day>.jsonl" in a separate Drive folder "GE screener views", read back with
 * GET …/exec?key=READ_KEY&kind=views (no name: list the files). After changing this code: Deploy → Manage deployments →
 * edit the web app → Version: New version → Deploy (the URL stays the same).
 *
 * GE slot history (Dec 9, spec v2 test 2): each time Edd's PC posts ge-slots.json (RuneLite's saved GE slots, sent
 * every minute when they change), the copy is also added as a line to "slots-<UTC day>.jsonl" in a Drive folder
 * "GE screener slots", so the backtest can see when each buy filled. Read back with GET …/exec?key=READ_KEY&kind=slots
 * (no name: list the files).
 *
 * Dink GE messages (Dec 12, Edd: offers to update within seconds): the Dink plugin in Edd's RuneLite posts each finished,
 * part-filled or cancelled GE offer to …/exec?key=DINK_KEY&kind=dink. DINK_KEY is a third Script property, used only
 * here, so the address saved in Dink's settings can add GE messages and nothing else. Each message is kept as a short
 * line (time received, slot, state, item, quantity, prices, player) in "dink-<UTC day>.jsonl" in a Drive folder
 * "GE screener dink"; read back with GET …/exec?key=READ_KEY&kind=dink (no name: list the files).
 */
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function folder_() {
  const it = DriveApp.getFoldersByName("GE screener trades");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GE screener trades");
}

function safeName_(n) { return String(n || "flipping.json").replace(/[^A-Za-z0-9 ._-]/g, "_").slice(0, 100); }

function viewsFolder_() {
  const it = DriveApp.getFoldersByName("GE screener views");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GE screener views");
}

function slotsFolder_() {
  const it = DriveApp.getFoldersByName("GE screener slots");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GE screener slots");
}

// one line per post of ge-slots.json: { at, lines } as sent, in the file of that UTC day
function addSlots_(body) {
  let v; try { v = JSON.parse(body); } catch (err) { return; }
  if (!v || typeof v.at !== "number" || !v.lines) return;
  const name = "slots-" + new Date(v.at * 1000).toISOString().slice(0, 10) + ".jsonl", lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const f = slotsFolder_(), it = f.getFilesByName(name), line = JSON.stringify({ at: v.at, lines: v.lines }) + "\n";
    if (it.hasNext()) { const x = it.next(); x.setContent(x.getBlob().getDataAsString() + line); } else f.createFile(name, line, "application/json");
  } finally { lock.releaseLock(); }
}

function dinkFolder_() {
  const it = DriveApp.getFoldersByName("GE screener dink");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GE screener dink");
}

// Dink sends plain JSON, or multipart with the JSON in the "payload_json" part when a screenshot is attached
function dinkPayload_(e) {
  const body = (e.postData && e.postData.contents) || "";
  try { return JSON.parse(body); } catch (err) { /* multipart */ }
  const m = body.match(/name="payload_json"[^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)\r?\n--/);
  try { return m ? JSON.parse(m[1]) : null; } catch (err) { return null; }
}
function addDink_(e) {
  const v = dinkPayload_(e);
  if (!v || v.type !== "GRAND_EXCHANGE" || !v.extra || !v.extra.item) return json_({ ok: true, skipped: true });
  const x = v.extra, at = Math.floor(Date.now() / 1000);
  const line = JSON.stringify({ at, slot: x.slot, status: x.status, id: x.item.id, qty: x.item.quantity, priceEach: x.item.priceEach,
    targetPrice: x.targetPrice, targetQuantity: x.targetQuantity, player: v.playerName || null }) + "\n";
  const name = "dink-" + new Date(at * 1000).toISOString().slice(0, 10) + ".jsonl", lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const f = dinkFolder_(), it = f.getFilesByName(name);
    if (it.hasNext()) { const y = it.next(); y.setContent(y.getBlob().getDataAsString() + line); } else f.createFile(name, line, "application/json");
  } finally { lock.releaseLock(); }
  return json_({ ok: true });
}

function addView_(body) {
  if (!body || body.length > 20000) return json_({ ok: false, error: "too big" });
  let v; try { v = JSON.parse(body); } catch (err) { return json_({ ok: false, error: "not JSON" }); }
  if (!v || typeof v.at !== "number") return json_({ ok: false, error: "no time" });
  const name = "views-" + new Date(v.at * 1000).toISOString().slice(0, 10) + ".jsonl", lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const f = viewsFolder_(), it = f.getFilesByName(name), line = JSON.stringify(v) + "\n";
    if (it.hasNext()) { const x = it.next(); x.setContent(x.getBlob().getDataAsString() + line); } else f.createFile(name, line, "application/json");
  } finally { lock.releaseLock(); }
  return json_({ ok: true });
}

function doPost(e) {
  // page views: the read key is enough, since a browser only has that one
  if (e && e.parameter && e.parameter.kind === "view") {
    if (e.parameter.key !== prop_("READ_KEY") && e.parameter.key !== prop_("WRITE_KEY")) return json_({ ok: false, error: "bad key" });
    return addView_(e.postData && e.postData.contents);
  }
  if (e && e.parameter && e.parameter.kind === "dink") {
    const dk = prop_("DINK_KEY");
    if (!dk || e.parameter.key !== dk) return json_({ ok: false, error: "bad key" });
    return addDink_(e);
  }
  if (!e || !e.parameter || e.parameter.key !== prop_("WRITE_KEY")) return json_({ ok: false, error: "bad key" });
  if (e.parameter.kind !== "flipping") return json_({ ok: false, error: "unknown kind" });
  const body = e.postData && e.postData.contents;
  try { JSON.parse(body); } catch (err) { return json_({ ok: false, error: "not JSON" }); }
  const name = safeName_(e.parameter.name), f = folder_(), old = f.getFilesByName(name);
  if (old.hasNext()) old.next().setContent(body); else f.createFile(name, body, "application/json");
  if (name === "ge-slots.json") { try { addSlots_(body); } catch (err) { /* the latest copy is saved either way */ } }
  return json_({ ok: true, bytes: body.length });
}

function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== prop_("READ_KEY")) return json_({ ok: false, error: "bad key" });
  const k = e.parameter.kind, f = k === "views" ? viewsFolder_() : k === "slots" ? slotsFolder_() : k === "dink" ? dinkFolder_() : folder_();
  if (!e.parameter.name) {
    const out = [], it = f.getFiles();
    while (it.hasNext()) { const x = it.next(); out.push({ name: x.getName(), updated: x.getLastUpdated().toISOString(), bytes: x.getSize() }); }
    return json_({ ok: true, files: out });
  }
  const it = f.getFilesByName(safeName_(e.parameter.name));   // views and slots files are .jsonl: one JSON object per line
  if (!it.hasNext()) return json_({ ok: false, error: "no such file" });
  return ContentService.createTextOutput(it.next().getBlob().getDataAsString()).setMimeType(ContentService.MimeType.JSON);
}
