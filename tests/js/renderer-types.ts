function consumeRenderer(container: Element, adapter: TableViewControllerAdapter) {
  const view: TableViewView = {
    columns: [{key: "name", wordBoundary: true}, {key: "path", detail: true},
              {key: "tags", fitContent: true, sourceTags: true}],
    rows: [{id: "a", cells: {name: "App", path: null}}],
    views: [{name: "recent", query: "name:App"}],
  };
  const table: TableViewHandle = TableView.mount(container, view, {
    icons: true,
    persistentFilter: true,
    onAction: (_command, id, row) => table.select(row.id || id),
  });
  const columns: readonly TableViewColumn[] = table.getColumns();
  const preview: string = TableView.cellHTML(columns[0], "App");
  const definition: TableViewDefinition = {
    id: "apps", columns: view.columns, source: {kind: "local", rows: table.getRows()},
  };
  const widget = TableView.mount(container, definition, {bindKeys: true}, {restore: table.snapshot()});
  const result: TableViewUpdateResult = widget.update({
    kind: "patch", base: 1, revision: 2, ops: [{op: "delete", index: 0}],
  });
  const controller: TableViewController = TableView.createController(adapter, definition);
  const tokens: TableViewToken[] = TableView.parseQuery(controller.state().query);
  const text: string = TableView.displayText(tokens[0]?.value);
  const order: number = TableView.comparator(view.columns[0])(text, null);
  // @ts-expect-error Row IDs are strings.
  widget.select(1);
  // @ts-expect-error A patch needs the revision it applies to.
  widget.update({kind: "patch", revision: 2, ops: []});
  return {result, order, preview};
}
