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
    let anchors = lines.filter((l) => /c[oa0]in/i.test(l.text));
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
    const tm = raw.match(new RegExp(NUM + "\\s*c[oa0]ins?", "i")), em = raw.match(new RegExp(NUM + "\\s*[ec][a@o]ch", "i"));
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
  // ---- reading the history straight from the pixels (PC screenshots at the game's own scale) ----
  // The value column uses the game's small font, so its digits are exact bitmaps: [rows from the line top, pattern].
  const GLYPHS = {"0":[0,".###./#...#/#...#/#...#/#...#/#...#/#...#/.###."],"1":[0,".#./##./.#./.#./.#./.#./.#./###"],
    "2":[0,".###./#...#/....#/...#./..#../.#.../#..../#####"],"3":[0,".##./#..#/...#/.##./...#/...#/#..#/.##."],
    "4":[0,"#.../#.../#.../#.#./#.#./####/..#./..#."],"5":[0,"####/#.../#.../###./...#/...#/#..#/.##."],
    "6":[0,"..##./.#..#/#..../#.##./##..#/#...#/#...#/.###."],"7":[0,"####/...#/..#./..#./.#../.#../#.../#..."],
    "8":[0,".###./#...#/#...#/.###./#...#/#...#/#...#/.###."],"9":[0,".###./#...#/#...#/.#..#/..###/....#/....#/....#"],
    "=":[3,"####/..../####"],",":[5,"##/.#/#."]};
  const GL = Object.entries(GLYPHS).map(([ch, [top, p]]) => { const rows = p.split("/"); return { ch, top, h: rows.length, w: rows[0].length, bits: rows.join("") }; });
  // runs of true in a boolean array, split where at least `gap` falses sit between them
  function bands(has, gap) { const out = []; let s = -1, last = -1;
    for (let i = 0; i < has.length; i++) if (has[i]) { if (s < 0) s = i; else if (i - last - 1 >= gap) { out.push([s, last]); s = i; } last = i; }
    if (s >= 0) out.push([s, last]); return out; }
  // text mask: the game's orange/white text, not the icon's yellow stack number. px = RGBA bytes
  function textMask(px, w, h) { const m = new Uint8Array(w * h);
    for (let i = 0, k = 0; k < w * h; i += 4, k++) { const r = px[i], g = px[i + 1], b = px[i + 2];
      const yellow = r > 200 && g > 200 && b < 90, white = r > 200 && g > 200 && b > 200, orange = r > 200 && g > 100 && g < 215 && b < 110;
      m[k] = (orange || white) && !yellow ? 1 : 0; }
    return m; }
  // the font pixel size: the commonest horizontal run of text pixels (1 at the game's own scale)
  function fontUnit(m, w, h) { const runs = {}; for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x <= w; x++) { if (x < w && m[y * w + x]) n++; else if (n) { runs[n] = (runs[n] || 0) + 1; n = 0; } } }
    return +(Object.entries(runs).sort((a, b) => b[1] - a[1])[0] || [1])[0] || 1; }
  function readMask(m, w, h) {
    const at = (x, y) => m[y * w + x];
    const rowBands = bands(Array.from({ length: h }, (_, y) => { for (let x = 0; x < w; x++) if (at(x, y)) return true; return false; }), 5);
    const out = [];
    for (const [y0, y1] of rowBands) {
      const colN = Array.from({ length: w }, (_, x) => { let c = 0; for (let y = y0; y <= y1; y++) c += at(x, y); return c; });
      const segs = bands(colN.map((c) => c > 0), 8).filter(([a, b]) => b - a >= 4 && colN.slice(a, b + 1).reduce((s, c) => s + c, 0) >= 15);
      if (segs.length < 3) continue;
      const val = segs[segs.length - 1], name = segs[segs.length - 2], side = segs[segs.length - 3];
      const lines = bands(Array.from({ length: y1 - y0 + 1 }, (_, i) => { for (let x = val[0]; x <= val[1]; x++) if (at(x, y0 + i)) return true; return false; }), 1).map(([a, b]) => [a + y0, b + y0]);
      if (lines.length < 2) continue;
      const total = readNumber(lines[0]), each = readNumber(lines[1]);
      function readNumber([ly0, ly1]) {
        // glyphs = runs of columns, words = glyphs 3+ empty columns apart; the number is the first word made only of digits
        const gs = bands(Array.from({ length: val[1] - val[0] + 1 }, (_, i) => { for (let y = ly0; y <= ly1; y++) if (at(val[0] + i, y)) return true; return false; }), 1)
          .map(([a, b]) => { a += val[0]; b += val[0]; let t = ly1, bt = ly0; for (let y = ly0; y <= ly1; y++) for (let x = a; x <= b; x++) if (at(x, y)) { t = Math.min(t, y); bt = Math.max(bt, y); }
            let bits = ""; for (let y = t; y <= bt; y++) for (let x = a; x <= b; x++) bits += at(x, y) ? "#" : ".";
            let ch = null; for (const g of GL) if (g.w === b - a + 1 && g.h === bt - t + 1 && Math.abs(g.top - (t - ly0)) <= 1) { let d = 0; for (let i = 0; i < bits.length; i++) if (bits[i] !== g.bits[i]) d++; if (d <= 1) { ch = g.ch; break; } }
            return { a, b, ch }; });
        const words = []; let cur = [];
        for (const g of gs) { if (cur.length && g.a - cur[cur.length - 1].b - 1 >= 3) { words.push(cur); cur = []; } cur.push(g); } if (cur.length) words.push(cur);
        for (const wd of words) if (wd.every((g) => g.ch && /[\d,]/.test(g.ch)) && wd.some((g) => /\d/.test(g.ch))) return +wd.map((g) => g.ch).join("").replace(/,/g, "");
        return null;
      }
      let qty = null, check = false;
      if (total && each && Number.isInteger(total / each)) qty = total / each; else check = true;
      // the item name is the top line of the name column: stop at the emptiest row in the middle of the row band
      let split = y1, best = Infinity;
      for (let y = Math.round(y0 + 0.35 * (y1 - y0)); y <= Math.round(y0 + 0.65 * (y1 - y0)); y++) { let c = 0; for (let x = name[0]; x <= name[1]; x++) c += at(x, y); if (c < best) { best = c; split = y; } }
      out.push({ side: side[1] - side[0] + 1 >= 29 ? "buy" : "sell", total, each, qty: qty || 1, check, nameBox: [name[0], y0, name[1], split] });
    }
    return out;
  }
  return { parse, readRow, matchName, trigrams, num, textMask, fontUnit, readMask, bands };
});
