# table-view

Declarative, producer-agnostic tables for Emacs. Edit canonical files under
[`src/`](src/). See [source layout](docs/system-design/2026-12-16-source-layout-system-design.org)
for compatibility links, packages and delivery paths.

## Documentation

- Write project documents in Org. Keep the public [README](README.md) and
  portable [Haskell style manifest](CODESTYLE.md) in Markdown. Distribute the
  manifest with [fourmolu.yaml](fourmolu.yaml).
- Put design notes, proposals and reviews in the [wiki](docs/index.org).
  Link each new document from the index and related documents, and link back.
  Use Org file links such as `[[file:other.org][Title]]` or heading links
  such as `[[file:other.org::*Heading][Title]]`.
- State points directly. Avoid negation followed by a reveal in all generated
  text, including comments and commit messages.

## Comments and docstrings

- Keep implementation comment-only lines below 10% unless checker-readable
  type annotations require more. Comment only on hazards, ordering constraints,
  deliberate differences, failed obvious approaches or the owning design.
- Public docstrings must preserve facts, use correct English, pass checkdoc,
  start with a complete imperative sentence and capitalize argument names.
- In `src/js/table-view.js`, attach one JSDoc block per documented function.
  Limit descriptions to two lines. Preserve facts and complete `@param`,
  `@returns`, `@type` and `@typedef` tags for `make web-check`. Stacked blocks
  hide tags. Refer to the [guide](docs/guide.org) for rendering and
  [browser design](docs/web-renderer.org) for geometry, filter grammar and
  suggestion order.

## Checks

Run `make compile` for byte-compiler warnings and `make test` for batch ERT.
For core tests alone, use
`emacs -Q -batch -L src/lisp/table-view -L tests/lisp -l table-view-test.el -f ert-run-tests-batch-and-exit`.

## Rendering and paging

Preserve the [incremental rendering invariants](docs/reviews/incremental-render.org).

- Never mutate consumer rows. Copy only the list spine. Diffs use `eq`, so
  `--compute-cells` and `--strip-cell` must return unchanged rows by identity.
  `apply-delta` must reuse pooled `equal` rows.
- Run `table-view--link-cache-check` first in `table-view--render`. When link
  rendering changes, clear link, width and render caches and redraw fully.
- Keep one line per row. `--str` replaces control characters with spaces
  because `--nth-row-pos` counts with `forward-line`.
- Key row caches by ID. Refresh marked payloads by ID on `set-page`,
  `apply-delta` and upsert. Cached widths must match fresh computation.
  Incremental rendering requires unchanged columns, gutter presence and
  widths. Redraw fully when the help legend changes.
- In paged mode the producer owns ordering. Commit position, including keyset
  cursor and direction, only on successful `set-page`.
- Leave `g` unbound. Inherit `special-mode`'s `revert-buffer` and set
  `revert-buffer-function` to `table-view-revert`.

## Accelerator

- Keep the core standalone. Only loading the optional bridge sets
  `table-view--native-display-function` from its default nil.
- Resolve sorts in `table-view--sort-key-spec` and derive `--comparator`
  from it. Mirror collation, sort, null and filter changes in Lisp and Rust.
  Check parity with `tvn-test-differential-native-equals-elisp`.
- Encode direction as a boolean. Accept `[col asc]` as nulls-last and an
  optional third value of `"first"` or `"last"`.
- The accelerator owns generation and revision. Write `$/delta` before the
  patch reply. Apply deltas on the current connection only. Resync on a
  `baseRev` or `gen` mismatch. Apply deletes in descending order then inserts
  in ascending order. Refresh counts even for empty operations.
- Keep Rust `PROTOCOL` equal to `table-view-native-protocol` and name the
  cached binary `tvx-p%d`.
- Rebuild stale `StrCol` ranks lazily before sorting. A rank is stale exactly
  when `rank.len() != values.len()`. Store missing strings as `""` and
  missing numbers as `0`. Numeric columns ignore null placement.

## Release

Use `make bump-version` with `BUMP=major`, `minor` or `patch` to update both
Lisp headers, the core dependency, Cargo manifest and lockfile together.
Never edit one version independently.
