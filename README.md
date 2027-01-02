# table-view

[![Emacs renderer](https://github.com/rails-to-cosmos/table-view/actions/workflows/emacs.yml/badge.svg)](https://github.com/rails-to-cosmos/table-view/actions/workflows/emacs.yml)
[![Emacs 28.1+](https://img.shields.io/badge/Emacs-28.1%2B-7F5AB6.svg)](src/lisp/table-view/table-view.el)
[![Version](https://img.shields.io/badge/version-0.15.4.1.20270102.1-176B62.svg)](CHANGELOG.md)

Turn your data into an interactive table with sorting, filtering, and live
row updates. Use the same row format in a browser, a GTK window, or Emacs.

[![Order queue with a filter, colored status badges, and an update button](docs/orders.png)](examples/orders.html)

## Try it in a browser

Download or clone this repository and open `examples/orders.html` from disk.
Type `pending` in the filter to see two orders, then clear it. Click **Items**
to sort by quantity. **Mark ORD-1042 packed** changes the order’s badge in place.
The demo runs offline with the checked-in JavaScript.

To make your own table, save this as `table.html` in the checkout root and
open it in a browser.

```html
<!doctype html>
<meta charset="utf-8">
<title>Orders</title>
<div id="orders"></div>
<script src="./src/js/table-view.js"></script>
<script>
  TableView.mount(document.querySelector("#orders"), {
    title: "Orders",
    columns: [
      { key: "order", header: "Order" },
      { key: "items", header: "Items", type: "number", sortable: true }
    ],
    rows: [
      { id: "1042", cells: { order: "ORD-1042", items: 12 } },
      { id: "1043", cells: { order: "ORD-1043", items: 4 } }
    ]
  });
</script>
```

See the [browser walkthrough](docs/guide.org#browser-renderer) for how to
update a row by ID.

For a desktop window, the [GTK guide](docs/native-window.org) shows how to
build the WebKitGTK launcher and load the same page.

## Use it in Emacs

Try a read-only table from the checkout root with
`emacs -Q -L src/lisp/table-view -l examples/minimal.el`. In the `*books*`
buffer, put point on a book and press `RET` to run its action.

Install on Emacs 29 or later with `package-vc-install`.

```elisp
(package-vc-install
 '(table-view :url "https://github.com/rails-to-cosmos/table-view"
   :lisp-dir "src/lisp/table-view"))
```

See the [installation guide](docs/guide.org#installation) for Emacs 28.1,
`use-package`, and straight.el.

## Documentation

- [User guide](docs/guide.org) for examples and API reference
- [Schema](SCHEMA.md) for the shared row and column contract
- [Design wiki](docs/index.org) for build and renderer design

## Development

Edit sources under [`src/`](src/). Run `make web-build` after TypeScript
changes and commit the regenerated JavaScript with the source. Run
`make check` for type checks and ERT. See the
[development guide](docs/guide.org#development) and
[Haskell style guide](CODESTYLE.md) for component checks.

## License

MIT © 2025-2027 Dmitry Akatov. See [LICENSE](LICENSE).
