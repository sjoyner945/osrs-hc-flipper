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
  if (!e || !e.parameter || e.parameter.key !== prop_("WRITE_KEY")) return json_({ ok: false, error: "bad key" });
  if (e.parameter.kind !== "flipping") return json_({ ok: false, error: "unknown kind" });
  const body = e.postData && e.postData.contents;
  try { JSON.parse(body); } catch (err) { return json_({ ok: false, error: "not JSON" }); }
  const name = safeName_(e.parameter.name), f = folder_(), old = f.getFilesByName(name);
  if (old.hasNext()) old.next().setContent(body); else f.createFile(name, body, "application/json");
  return json_({ ok: true, bytes: body.length });
}

function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== prop_("READ_KEY")) return json_({ ok: false, error: "bad key" });
  const f = e.parameter.kind === "views" ? viewsFolder_() : folder_();
  if (!e.parameter.name) {
    const out = [], it = f.getFiles();
    while (it.hasNext()) { const x = it.next(); out.push({ name: x.getName(), updated: x.getLastUpdated().toISOString(), bytes: x.getSize() }); }
    return json_({ ok: true, files: out });
  }
  const it = f.getFilesByName(safeName_(e.parameter.name));   // views files are .jsonl: one JSON object per line
  if (!it.hasNext()) return json_({ ok: false, error: "no such file" });
  return ContentService.createTextOutput(it.next().getBlob().getDataAsString()).setMimeType(ContentService.MimeType.JSON);
}
