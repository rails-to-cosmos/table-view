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
- Edit the browser renderer modules under `src/ts/`. The bundle entry is
  `src/ts/table-view.ts`. Keep the public API in
  `src/js/table-view.d.ts`. Run `make web-build` and commit the generated
  `src/js/table-view.js` with the source. Verify it with `make web-check`.
  Preserve the global and CommonJS exports. See the [build guide](docs/system-design/2026-12-16-typescript-renderer-system-design.org)
  and [browser design](docs/web-renderer.org).

## Checks

Run `make compile` for byte-compiler warnings and `make test` for batch ERT.
For ERT alone, use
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

- Keep the Emacs renderer independent of the standalone Rust program.
- Encode direction as a boolean. Accept `[col asc]` as nulls-last and an
  optional third value of `"first"` or `"last"`.
- The standalone server owns generation and revision. Write `$/delta` before
  the patch reply. Encode deletions in descending index order, followed by
  insertions in ascending order. Report updated counts even for empty operations.
- Consumers apply deltas on the current connection only and resync on a
  `baseRev` or `gen` mismatch.
- Rebuild stale `StrCol` ranks lazily before sorting. A rank is stale exactly
  when `rank.len() != values.len()`. Store missing strings as `""` and
  missing numbers as `0`. Numeric columns ignore null placement.

## Release

Use `make bump-version` with `BUMP=major`, `minor`, `patch`, `build` or `rev` to
update the Lisp header. Follow `MAJOR.MINOR.PATCH.BUILD.YYYYMMDD.REV`.
Version the standalone Rust crate independently.
