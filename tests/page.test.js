// The pop-out shows every factor with a display entry in index.html's FVAL; a factor missing there broke the pop-out
// on Dec 7. Check every factor in core.js has one.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const Core = require("../core.js");
test("every factor has a pop-out display entry", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const block = html.slice(html.indexOf("const FVAL = {"), html.indexOf("};", html.indexOf("const FVAL = {")));
  for (const [k] of Core.FACTORS) assert.ok(new RegExp("\\b" + k + ": \\(r\\)").test(block), "FVAL lacks " + k);
});

// Dec 31 (Sam): one set of recommendations: no "Next check in", the same weights for every account
test("no next-check setting, and one Hardcore weight set for every account", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(!/nextCheck"/.test(html.replace(/nextCheck: nextH\(\)/g, "")), "the Next check in control is back");
  assert.ok(html.includes("Core.bankWeights(world, NEXT_H, Core.BIG_BANK) || Core.defaultWeights(world, NEXT_H)"));
  assert.ok(!/makePlan\(\{[^}]*weights:/.test(html), "an account plans on its own weights");
  const w = Core.bankWeights("hc", 0.5, Core.BIG_BANK); assert.equal(w.profit, 0); assert.equal(w.persist, 20); assert.equal(w.liq, 40);
});
