// The pop-out shows every factor with a display entry in index.html's FVAL; a factor missing there broke the pop-out
// on Dec 7. Check every factor in core.js has one.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const Core = require("../core.js");
test("every factor has a pop-out display entry", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const block = html.slice(html.indexOf("const FVAL = {"), html.indexOf("};", html.indexOf("const FVAL = {")));
  for (const [k] of Core.FACTORS) assert.ok(new RegExp("\\b" + k + ": \\(r\\)").test(block), "FVAL lacks " + k);
});
