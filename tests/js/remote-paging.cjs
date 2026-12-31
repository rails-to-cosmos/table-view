"use strict";

const assert = require("node:assert/strict");
const {test, before, after, beforeEach, afterEach} = require("node:test");
const {chromium} = require("playwright");
const path = require("node:path");

let browser, page, errors;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });
beforeEach(async () => {
  page = await browser.newPage();
  errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setContent('<div id="mount" style="height:300px"></div>');
  await page.addScriptTag({path: path.resolve(__dirname, "../../src/js/table-view.js")});
  await page.evaluate(() => {
    window.calls = [];
    window.rows = Array.from({length: 6}, (_, i) => ({id: String(i), cells: {name: "Row " + i}}));
    window.definition = (id, pageSize, initialQuery = "") => ({
      id, columns: [{key: "name"}], presentation: {pageSize, initialQuery},
      source: {
        kind: "remote", paging: true,
        subscribe(request, receive, signal) { window.subscription = {receive, signal}; },
        async read({query, page, pageSize}) {
          calls.push({id, query, page, pageSize});
          if (window.fail) { window.fail = false; throw new Error("offline"); }
          const data = id === "A" ? rows : [{id: "B", cells: {name: "Replacement"}}];
          return {kind: "snapshot", total: data.length, rows: data.slice(page * pageSize, (page + 1) * pageSize)};
        }
      }
    });
    window.table = TableView.mount(document.querySelector("#mount"), definition("A", 2, "Row"), {bindKeys: true});
  });
});
afterEach(async () => { await page.close(); assert.deepEqual(errors, []); });

async function check(pages, current, selected) {
  const state = await page.evaluate(() => ({
    pages: calls.map(call => call.page), current: table.pageInfo().page,
    visible: table.getVisible().map(row => row.id),
    selected: document.querySelector("tr.tv-sel")?.dataset.id
  }));
  const first = 2 * (current - 1);
  assert.deepEqual(state, {pages, current, visible: [String(first), String(first + 1)], selected: String(selected)});
}

for (const query of ["", "Replacement"]) {
  test("reset isolates the new source with " + (query || "empty query"), async () => {
    await page.keyboard.press("PageDown");
    await check([0, 1], 2, 2);
    const result = await page.evaluate(async query => {
      const old = subscription;
      const reset = table.reset(definition("B", 3, query));
      await new Promise(resolve => setTimeout(resolve, 0));
      await old.receive({kind: "snapshot", rows, total: rows.length});
      return {ok: reset.ok, aborted: old.signal.aborted, request: calls.at(-1),
        query: table.getQuery(), visible: table.getVisible().map(row => row.id)};
    }, query);
    assert.deepEqual(result, {ok: true, aborted: true, request: {id: "B", query, page: 0, pageSize: 3},
      query, visible: ["B"]});
  });
}

for (const forward of [true, false]) {
  const key = forward ? "End" : "Home";
  const method = forward ? "nextPage" : "previousPage";
  test(key + " moves within a page, crosses the edge and stops at the boundary", async () => {
    if (!forward) {
      await page.keyboard.press("PageDown");
      await page.evaluate(() => table.select("3"));
    }
    await page.keyboard.press(key);
    await check(forward ? [0] : [0, 1], forward ? 1 : 2, forward ? 1 : 2);
    await page.keyboard.press(key);
    await check(forward ? [0, 1] : [0, 1, 0], forward ? 2 : 1, forward ? 3 : 0);
    if (forward) await page.keyboard.press(key);
    await page.keyboard.press(key);
    await check(forward ? [0, 1, 2] : [0, 1, 0], forward ? 3 : 1, forward ? 5 : 0);
  });

  test(key + " retries the same page after failure", async () => {
    if (!forward) await page.keyboard.press("PageDown");
    await page.evaluate(id => { table.select(id); window.fail = true; }, forward ? "1" : "2");
    await page.keyboard.press(key);
    await check(forward ? [0, 1] : [0, 1, 0], forward ? 1 : 2, forward ? 1 : 2);
    await page.keyboard.press(key);
    await check(forward ? [0, 1, 1] : [0, 1, 0, 0], forward ? 2 : 1, forward ? 3 : 0);
  });

  test(method + " reads one adjacent page", async () => {
    if (!forward) await page.keyboard.press("PageDown");
    assert.equal(await page.evaluate(method => table[method](), method), true);
    await check(forward ? [0, 1] : [0, 1, 0], forward ? 2 : 1, forward ? 2 : 1);
  });
}

test("failed read keeps the current page and permits retry", async () => {
  await page.evaluate(() => { window.fail = true; });
  await page.keyboard.press("PageDown");
  await check([0, 1], 1, 0);
  await page.keyboard.press("PageDown");
  await check([0, 1, 1], 2, 2);
});

test("local page turns and continuous cursor navigation stay local", async () => {
  await page.evaluate(() => table.reset({...definition("local", 2), source: {kind: "local", rows}}));
  await page.keyboard.press("End");
  await page.keyboard.press("End");
  await check([0], 2, 3);
  await page.evaluate(() => table.selectStep(1));
  await page.waitForSelector('tr.tv-sel[data-id="4"]', {timeout: 2000});
  await check([0], 3, 4);
  assert.equal(await page.evaluate(() => table.snapshot().continuous), true);
});

for (const step of [1, -1]) {
  test("pager click reads the adjacent page in direction " + step, async () => {
    if (step < 0) await page.keyboard.press("PageDown");
    await page.locator(`.tv-pg[data-pg="${step}"]`).click({timeout: 2000});
    await check(step > 0 ? [0, 1] : [0, 1, 0], step > 0 ? 2 : 1, step > 0 ? 2 : 1);
  });
}

test("reset and destroy release each subscription once", async () => {
  const released = await page.evaluate(() => {
    const log = [];
    for (const id of ["B", "C"]) {
      const next = definition(id, 2);
      next.source.subscribe = () => () => log.push(id);
      table.reset(next);
    }
    table.destroy();
    return log;
  });
  assert.deepEqual(released, ["B", "C"]);
});

for (const failure of [false, true]) {
  test("reset ignores queued source " + (failure ? "failure" : "snapshot"), async () => {
    const result = await page.evaluate(async failure => {
      table.destroy();
      const old = definition("A", 2);
      if (failure) old.source.read = async () => { throw new Error("old source offline"); };
      const queue = [];
      const host = {deliver: work => new Promise(resolve => queue.push(() => resolve(work())))};
      const next = TableView.mount(document.querySelector("#mount"), old, host);
      const tick = () => new Promise(resolve => setTimeout(resolve, 0));
      await tick();
      const late = queue.shift();
      next.reset(definition("B", 2));
      await tick();
      queue.shift()();
      await tick();
      late();
      await tick();
      return {error: next.state().error, visible: next.getVisible().map(row => row.id)};
    }, failure);
    assert.deepEqual(result, {error: "", visible: ["B"]});
  });
}

for (const subscribed of [true, false]) {
  test("rejected revision permits " + (subscribed ? "fresh subscription delivery" : "another page read"), async () => {
    await page.evaluate(subscribed => {
      const next = definition("A", 2);
      window.snapshotAt = (offset, revision) => ({
        kind: "snapshot", total: rows.length, rows: rows.slice(offset, offset + 2), revision
      });
      calls.length = 0;
      if (subscribed) {
        delete next.source.read;
        next.source.subscribe = ({page}, receive) => { calls.push({page}); window.send = receive; };
      } else {
        delete next.source.subscribe;
        next.source.read = ({page}) => {
          calls.push({page});
          return snapshotAt(2 * page, [10, 9, 11][calls.length - 1]);
        };
      }
      table.reset(next);
      if (subscribed) send(snapshotAt(0, 10));
    }, subscribed);
    await page.evaluate(subscribed => {
      table.nextPage();
      if (subscribed) send(snapshotAt(2, 9));
    }, subscribed);
    await check([0, 1], 1, 0);
    await page.evaluate(subscribed => {
      if (subscribed) send(snapshotAt(2, 11));
      else table.nextPage();
    }, subscribed);
    await check(subscribed ? [0, 1] : [0, 1, 1], 2, 2);
  });
}

test("cancel edit resumes a blocked page turn with its page and landing", async () => {
  await page.evaluate(() => {
    const next = definition("A", 2);
    next.columns[0].editor = {kind: "text"};
    delete next.source.read;
    calls.length = 0;
    next.source.subscribe = ({page}, receive) => { calls.push({page}); window.send = receive; };
    table.reset(next);
    send({kind: "snapshot", total: 6, rows: rows.slice(0, 2)});
    table.nextPage();
    if (!table.editCell("0", 0)) throw new Error("editor did not open");
    send({kind: "snapshot", total: 6, rows: rows.slice(2, 4)});
  });
  await check([0, 1], 1, 0);
  await page.evaluate(() => { table.dispatch("cancel"); });
  await check([0, 1], 2, 2);
});

test("host can queue a read delivery without returning a promise", async () => {
  await page.evaluate(async () => {
    table.destroy();
    calls.length = 0;
    const queue = [];
    const next = definition("A", 2);
    delete next.source.subscribe;
    table = TableView.mount(document.querySelector("#mount"), next, {deliver: work => { queue.push(work); }});
    window.flushDelivery = async () => { await new Promise(resolve => setTimeout(resolve, 0)); queue.shift()(); };
    await flushDelivery();
  });
  await check([0], 1, 0);
  await page.evaluate(() => { table.nextPage(); });
  await check([0, 1], 1, 0);
  await page.evaluate(() => flushDelivery());
  await check([0, 1], 2, 2);
});
