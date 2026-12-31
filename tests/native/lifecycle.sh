#!/usr/bin/env bash
set -euo pipefail

launcher=${1:-dist/native-window/table-view-window}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
harness=${2:-"$scratch/test"}
if [[ $# -lt 2 ]]; then
  (cd src/haskell && HASKELL_GI_GIR_SEARCH_PATH="${HASKELL_GI_GIR_SEARCH_PATH-/usr/share/gir-1.0:$PWD/vendored/gir}" \
    cabal exec -- ghc -threaded -package table-view-window -package unix \
      -outputdir "$scratch" ../../tests/native/Lifecycle.hs -o "$harness")
fi
export WEBKIT_DISABLE_DMABUF_RENDERER=1
cat >"$scratch/close.html" <<'HTML'
<script>
setTimeout(() => window.webkit.messageHandlers.quit.postMessage("closed"), 400);
</script>
HTML
cat >"$scratch/reload.html" <<'HTML'
<script>
const quit = message => window.webkit.messageHandlers.quit.postMessage(message);
window.__ingest = row => {
  if (row.id !== 42) return quit("unexpected payload");
  if (performance.navigation.type === 1) return quit("replayed");
  location.reload();
};
setTimeout(() => quit("missing snapshot"), 2500);
</script>
HTML
echo '{"id":42}' >"$scratch/feed"
failed=0
for interval in -1 0 4294967296 18446744073709551617; do
  status=0
  xvfb-run -a timeout 10s "$launcher" "file://$scratch/close.html" --feed "$scratch/feed" --poll "$interval" || status=$?
  if [[ $status != 1 ]]; then
    echo "Expected invalid poll interval $interval to exit 1, got $status"
    failed=1
  fi
done
output=$(xvfb-run -a timeout 15s "$launcher" "file://$scratch/reload.html" --feed "$scratch/feed" --poll 25)
echo "$output"
grep -Fxq 'quit replayed' <<<"$output" || failed=1
xvfb-run -a timeout 15s "$harness" "file://$scratch/close.html" || failed=1
exit "$failed"
