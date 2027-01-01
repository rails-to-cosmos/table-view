# table-view

[![Emacs renderer](https://github.com/rails-to-cosmos/table-view/actions/workflows/emacs.yml/badge.svg)](https://github.com/rails-to-cosmos/table-view/actions/workflows/emacs.yml)
[![Emacs 28.1+](https://img.shields.io/badge/Emacs-28.1%2B-7F5AB6.svg)](src/lisp/table-view/table-view.el)
[![Version](https://img.shields.io/badge/version-0.15.4.1.20270101.0-176B62.svg)](CHANGELOG.md)

Declarative, producer-agnostic table views for Emacs 28.1+. `table-view`
renders an alist or JSON-derived spec as a sortable, filterable, read-only
buffer and dispatches actions to consumer handlers.

The repository also includes a dependency-free browser renderer and a GTK host.

## Install

```elisp
(package-vc-install
 '(table-view :url "https://github.com/rails-to-cosmos/table-view"
   :lisp-dir "src/lisp/table-view"))
```

For `use-package`, straight.el, and manual installation, see the
[user guide](docs/guide.org#installation).

## Example

```elisp
(require 'table-view)

(table-view-display
 "*books*"
 '((title . "Books")
   (columns . (((key . "title") (header . "Title") (sortable . t))
               ((key . "year") (header . "Year")
                (type . "number") (sortable . t))))
   (rows . (((id . "1") (cells . ((title . "SICP") (year . 1996))))
            ((id . "2") (cells . ((title . "PAIP") (year . 1992)))))))
 nil)
```

Runnable examples cover streaming updates, custom sorting, bulk actions,
pagination, and Org links in [`examples/`](examples/).

## Documentation

- [User guide](docs/guide.org): installation, keys, spec, API, pagination,
  Org links, browser renderer, and development
- [Schema](SCHEMA.md): shared producer contract
- [Design wiki](docs/index.org): architecture, proposals, and reviews
- [Web renderer design](docs/web-renderer.org): filtering, layout, interaction,
  and streaming rules

## Development

Edit sources under [`src/`](src/). The [layout guide](docs/system-design/2026-12-16-source-layout-system-design.org) maps each language to its package and checkout paths.

Edit the [TypeScript renderer modules](src/ts/) and run `make web-build`
to regenerate `src/js/table-view.js`. Commit the source and bundle together. The
[build guide](docs/system-design/2026-12-16-typescript-renderer-system-design.org)
explains how browsers, Glance, and the GTK window load the script.

Run `make check` for type checks and the full ERT suite. See the
[development guide](docs/guide.org#development) for individual targets.

The [Haskell code style](CODESTYLE.md) applies to the owned Haskell sources in
[`src/haskell/`](src/haskell/). Vendored packages retain their upstream
conventions.

## License

MIT © 2025-2026 Dmitry Akatov. See [LICENSE](LICENSE).
