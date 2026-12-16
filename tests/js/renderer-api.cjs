"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const file = path.resolve(process.argv[2] || "src/js/table-view.js");
const browser = {};
browser.window = browser;
vm.runInNewContext(fs.readFileSync(file, "utf8"), browser, { filename: file });

for (const [mode, api] of [["classic script", browser.TableView], ["CommonJS", require(file)]]) {
  for (const name of ["mount", "cellHTML", "createController", "displayText", "comparator", "parseQuery"])
    assert.equal(typeof api?.[name], "function", mode + " must expose TableView." + name);
  assert.equal(api.cellHTML({key: "title"}, "<a&b>", false), "&lt;a&amp;b&gt;");
  assert.equal(api.displayText("[[url][label]]"), "label");
  assert.equal(api.parseQuery("state:DONE", ["state"])[0].value, "DONE");
  assert.ok(api.comparator({key: "count", type: "number"})(2, 10) < 0);
}
