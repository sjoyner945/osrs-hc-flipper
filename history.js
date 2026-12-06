// Reads Grand Exchange history rows from OCR lines. Shared by the page and the tests.
// A row in the in-game history looks like:   Sold:   Logs      [icon]   31410 coins
//                                                    x 90               = 349 each
// The OCR returns lines with boxes; "Sold:" often lands on the second line, so rows are grouped by position, not order.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.History = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const num = (t) => { const s = String(t).replace(/[oO]/g, "0").replace(/[lI|]/g, "1").replace(/[^\d]/g, ""); return s ? +s : null; };
  const NUM = "(\\d[\\d,.oOlI]*)";
  // lines: [{ text, y0, y1 }] in image pixels. Returns [{ side, nameText, qty, each, total, check, raw }]
  function parse(lines) {
    lines = lines.map((l) => ({ text: String(l.text || "").trim(), y0: l.y0, y1: l.y1, c: (l.y0 + l.y1) / 2, h: Math.max(1, l.y1 - l.y0) })).filter((l) => l.text);
    // anchor each row on its "… coins" line (the total), else on a Bought/Sold line
    let anchors = lines.filter((l) => /c[o0]in/i.test(l.text));
    if (!anchors.length) anchors = lines.filter((l) => sideOf(l.text));
    if (!anchors.length) return [];
    const rows = anchors.map((a) => ({ centre: a.c + 0.5 * a.h, parts: [] }));
    for (const l of lines) {
      let best = null; for (const r of rows) { const d = Math.abs(l.c - r.centre); if (!best || d < best.d) best = { r, d }; }
      best.r.parts.push(l);
    }
    return rows.map((r) => readRow(r.parts.sort((a, b) => a.y0 - b.y0).map((l) => l.text).join(" ")));
  }
  function sideOf(t) {
    if (/\bs[aoe0]ld\b|\bsell/i.test(t)) return "sell";
    if (/\bb[o0]u?ght\b|\bbuy/i.test(t)) return "buy";
    return null;
  }
  function readRow(raw) {
    const side = sideOf(raw);
    const tm = raw.match(new RegExp(NUM + "\\s*c[o0]ins?", "i")), em = raw.match(new RegExp(NUM + "\\s*[ec][a@o]ch", "i"));
    const xm = raw.match(new RegExp("\\bx\\s*" + NUM, "i")) || raw.match(new RegExp(NUM + "\\s*x\\b", "i"));
    const total = tm ? num(tm[1]) : null, qtyRead = xm ? num(xm[1]) : null, eachRaw = em ? num(em[1]) : null;
    let each = eachRaw, qty = qtyRead, check = false;
    if (total && eachRaw) {
      // "= 349 each" is often read as "2349": try dropping the first digit too, and keep the reading that divides the total
      const cands = [eachRaw]; const s = String(eachRaw); if (s.length > 1) cands.push(+s.slice(1));
      const fits = cands.filter((c) => c > 0 && Number.isInteger(total / c)), agree = fits.filter((c) => qtyRead && total / c === qtyRead);
      const pick = agree[0] || fits[0];
      if (pick) { each = pick; qty = total / pick; if (qtyRead && qtyRead !== qty) check = true; }
      else { check = true; if (qtyRead) each = Math.round(total / qtyRead); }
    } else if (total && qtyRead) each = Math.round(total / qtyRead);
    else if (!total) check = true;
    if (!qty) { qty = 1; check = true; }
    if (!side) check = true;
    const nameText = raw.replace(/\b(bought|b[o0]ught|sold|s[aoe0]ld|buy|sell|c[o0]ins?|[ec][a@o]ch)\b:?/gi, " ")
      .replace(/\bx\s*[\d,.]+/gi, " ").replace(/[\d,.]+/g, " ").replace(/[^A-Za-z'()\- ]/g, " ").replace(/\s+/g, " ").trim();
    return { side: side || "buy", nameText, qty, each: each || 0, total, check, raw: raw.replace(/\s+/g, " ").trim() };
  }
  // best item for noisy OCR text: tries every run of up to 6 words, so stray letters either side don't drag the score
  function matchName(text, names, tris) {
    const words = text.split(" ").filter(Boolean), out = { score: 0, i: -1 };
    for (let a = 0; a < words.length; a++) for (let b = a + 1; b <= Math.min(words.length, a + 6); b++) {
      const q = trigrams(words.slice(a, b).join(" ")); if (q.size < 3) continue;
      for (let i = 0; i < names.length; i++) { const t = tris[i]; let c = 0; for (const x of q) if (t.has(x)) c++; const sc = 2 * c / (q.size + t.size); if (sc > out.score) { out.score = sc; out.i = i; } }
    }
    return out;
  }
  function trigrams(t) { t = " " + t.toLowerCase().replace(/[^a-z0-9() ]/g, "") + " "; const o = new Set(); for (let i = 0; i < t.length - 2; i++) o.add(t.slice(i, i + 3)); return o; }
  return { parse, readRow, matchName, trigrams, num };
});
