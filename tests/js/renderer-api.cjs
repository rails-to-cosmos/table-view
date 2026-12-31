"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const file = path.resolve(process.argv[2] || "src/js/table-view.js");
const script = new vm.Script(fs.readFileSync(file, "utf8"), {filename: file});
const names = ["cellHTML", "comparator", "createController", "displayText", "mount", "parseQuery"];
const browser = vm.createContext({});
browser.window = browser;
script.runInContext(browser);
const first = browser.TableView;
script.runInContext(browser);
assert.deepEqual(Reflect.ownKeys(browser).sort(), ["TableView", "window"]);

const combined = {module: {exports: {}}};
combined.window = combined;
script.runInNewContext(combined);
assert.equal(combined.TableView, combined.module.exports);
assert.deepEqual(Reflect.ownKeys(combined).sort(), ["TableView", "module", "window"]);

const globals = Reflect.ownKeys(globalThis);
const common = require(file);
assert.deepEqual(Reflect.ownKeys(globalThis), globals, "CommonJS must leave Node globals alone");

for (const [mode, api] of [["classic script", first], ["reloaded script", browser.TableView],
                           ["combined", combined.TableView], ["CommonJS", common]]) {
  assert.deepEqual(Reflect.ownKeys(api).sort(), names, mode);
  for (const name of names)
    assert.equal(typeof api?.[name], "function", mode + " must expose TableView." + name);
  assert.equal(api.cellHTML({key: "title"}, "<a&b>", false), "&lt;a&amp;b&gt;");
  assert.equal(api.displayText("[[url][label]]"), "label");
  assert.equal(api.parseQuery("state:DONE", ["state"])[0].value, "DONE");
  assert.ok(api.comparator({key: "count", type: "number"})(2, 10) < 0);
}
