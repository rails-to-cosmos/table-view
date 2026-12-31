#!/usr/bin/env bash
set -euo pipefail

delivery=${1:-dist/native-window}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

cp "$delivery/table-view.js" "$scratch/"
cat >"$scratch/index.html" <<'HTML'
<!doctype html>
<title>table-view native smoke test</title>
<div id="mount" style="height: 300px"></div>
<script src="table-view.js"></script>
<script>
  const quit = window.webkit.messageHandlers.quit;
  try {
    const root = document.querySelector("#mount");
    TableView.mount(root, {
      columns: [{key: "name", header: "Name"}],
      rows: [{id: "smoke", cells: {name: "Native smoke row"}}]
    });
    const row = root.querySelector('tr[data-id="smoke"]');
    if (row?.textContent !== "Native smoke row") throw new Error("Missing rendered row");
    quit.postMessage("native smoke passed");
  } catch (error) {
    quit.postMessage(String(error));
  }
</script>
HTML

output=$(WEBKIT_DISABLE_DMABUF_RENDERER=1 xvfb-run -a timeout 30s \
  "$delivery/table-view-window" "file://$scratch/index.html")
printf '%s\n' "$output"
grep -Fxq 'quit native smoke passed' <<<"$output"
