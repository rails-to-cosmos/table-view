import { displayText } from "./cells";

type Cell = TableViewCell;

// Producer rows opt all cells into editing regardless of the column's editable flag.
type Column = TableViewColumn;

// Producer rows follow their anchor or come first without one. They sit outside normal filtering, paging, marking, and navigation.
type Row = TableViewRow;
type CellEditKind = "cell" | "header";
type RendererCommand = TableViewCommand | (Omit<Exclude<TableViewCommand, string>, "key"> & { key: null });
type PageTurn = { page: number; commit(): void; land(): void };
type RendererController = TableViewController & {
  dispatch(command: RendererCommand): TableViewCommandResult;
  read(turn?: PageTurn): Promise<void>;
  startSource(): void;
};

/** One table policy over the renderer's authoritative interaction state. */
function createController(a: TableViewControllerAdapter, initial: TableViewDefinition, services?: TableViewWidgetHost, managePageReads = false): RendererController {
  let definition = initial;
  const host = services || {};
  let closed = false, suspended = false, loading = false, resyncing = false, generation = 0, epoch = 0;
  let revision: TableViewRevision|null = initial.source.revision ?? null;
  let source: AbortController|null = null;
  let unsubscribe: void|(() => void);
  let pendingTurn: PageTurn|undefined;
  type Job = { controller: AbortController; result: Promise<TableViewActionResult | void> | null; confirming?: boolean };
  const jobs = new Map<string, Job>();
  let draft: null | {row: TableViewRow & {cells: Record<string, Cell>}; basis: unknown; initialColumn?: string} = null;
  let deferredRestore: TableViewSnapshot|null = null;
  let blockedFrame: {frame: TableViewDataFrame; turn?: PageTurn; sourceEpoch?: number}|null = null;
  let error = "", sourceError = "";
  let editSession: (Pick<TableViewFrozenEdit, "id" | "key" | "raw" | "row"> & { contract: TableViewColumnEditor; basis: unknown }) | null = null;
  let matchTexts: WeakMap<TableViewRow, string> = new WeakMap();
  const active = () => !closed && !suspended && (!host.active || host.active());
  const dataRows = () => a.rows().filter(row => !row.producer);
  const mode = (): TableViewMode => draft ? "producer" : a.editor() ? "edit" : a.filter().open ? "filter" : "rows";
  const producerValue = () => draft ? {initialColumn: draft.initialColumn, cells: Object.assign({}, draft.row.cells), basis: draft.basis, under: draft.row.under ?? null} : null;
  function stateValue(): TableViewWidgetState {
    const point = a.point(), columns = a.columns();
    return {id: definition.id, mode: mode(), point: {id: point.id, column: point.col === null ? null : columns[point.col]?.key || null},
      query: a.query(), draft: a.filter().value, revision,
      marked: a.marked(), flagged: a.flagged(), producer: producerValue(), pending: [...jobs.keys()], error: error || sourceError, suspended, loading, total: a.total ? a.total() : a.rows().length - (draft ? 1 : 0)};
  }
  function changed(interacted = false) {
    if (closed) return;
    if (interacted) generation++;
    if (host.changed) host.changed(stateValue());
  }
  function report(message: string, failed = false) {
    if (failed) error = message;
    a.status(message);
    if (host.report) host.report(message, failed ? "error" : "info");
    changed();
  }
  function reportSource(message: string) {
    sourceError = message;
    a.status(message);
    if (host.report) host.report(message, "error");
    changed();
  }
  function delivered<T>(work: () => T): T | Promise<T | undefined> | undefined {
    if (closed) return;
    return host.deliver ? host.deliver(() => closed ? undefined : work()) : work();
  }
  function fail(reason: string) { return {handled: true, ok: false, reason}; }
  function handled() { return {handled: true, ok: true}; }
  function leaveState() {
    if (jobs.size) return "pending";
    if (error || sourceError) return "failed";
    if (draft || a.editor()) return "dirty";
    return "clean";
  }
  function schemaAllows(columns: readonly Column[]) {
    const editing = a.editor();
    if (!editing) return true;
    const old = a.columns().find(column => column.key === editing.key);
    const next = columns.find(column => column.key === editing.key);
    const before = editing.kind === "header" ? old?.headerEditor : old?.editor;
    const after = editing.kind === "header" ? next?.headerEditor : next?.editor;
    return !!next && !!after && (before?.kind || "text") === (after.kind || "text")
      && before?.id === after.id && !!before?.when === !!after.when && !!before?.capture === !!after.capture && !!before?.commit === !!after.commit && !!before?.cancel === !!after.cancel;
  }
  function takeBlockedFrame() {
    const waiting = blockedFrame;
    blockedFrame = null;
    if (waiting?.turn === pendingTurn) pendingTurn = undefined;
    return waiting;
  }
  function update(frame: TableViewDataFrame, turn?: PageTurn, sourceEpoch?: number): TableViewUpdateResult {
    if (closed) return {ok: false, reason: "destroyed"};
    if (frame.kind === "producer") {
      if (!draft) return {ok: false, reason: "definition"};
      if (jobs.has("@submit")) return {ok: false, reason: "pending"};
      if (frame.columns && !schemaAllows(frame.columns)) return {ok: false, reason: "dirty-schema"};
      stageDraft();
      Object.assign(draft.row.cells, frame.cells);
      if ("basis" in frame) draft.basis = frame.basis;
      const creating = producerDefinition();
      if (creating?.derive) Object.assign(draft.row.cells, creating.derive(draft.row.cells));
      if (frame.columns) a.apply({kind: "snapshot", rows: dataRows(), columns: frame.columns});
      a.putProducer(draft.row);
      const editing = a.editor();
      if (editing && frame.cells && Object.prototype.hasOwnProperty.call(frame.cells, editing.key)) a.writeEditor(String(draft.row.cells[editing.key] ?? ""));
      if (editSession && "basis" in frame) { editSession.basis = frame.basis; if (a.editBasis) a.editBasis(frame.basis); }
      changed();
      return {ok: true};
    }
    if (frame.kind === "snapshot" && typeof frame.revision === "number" && typeof revision === "number" && frame.revision < revision) return {ok: false, reason: "basis"};
    if (frame.kind === "patch" && frame.base !== revision) {
      reportSource("table update has a stale source basis");
      if (!resyncing) {
        resyncing = true;
        const basisEpoch = epoch;
        Promise.resolve().then(() => {
          if (basisEpoch !== epoch) return;
          pendingTurn = undefined;
          read(turn);
        });
      }
      return {ok: false, reason: "basis"};
    }
    if (frame.kind === "snapshot" && frame.columns && !schemaAllows(frame.columns)) return {ok: false, reason: "dirty-schema"};
    const editing = a.editor();
    if (editing?.id && (!draft || editing.id !== draft.row.id)) {
      let ids = frame.kind === "snapshot" ? frame.rows.map(row => row.id) : (a.visible ? a.visible() : a.rows()).filter(row => !row.producer).map(row => row.id);
      if (frame.kind === "patch") for (const op of frame.ops) {
        if (op.op === "reset") ids = op.rows.map(row => row.id);
        else if (op.op === "insert") ids.splice(op.index, 0, op.row.id);
        else if (op.op === "upsert") { if (!ids.includes(op.row.id)) ids.push(op.row.id); }
        else if (op.op === "delete") ids.splice(op.index, 1);
      }
      if (!ids.includes(editing.id)) {
        blockedFrame = {frame, turn, sourceEpoch};
        report("the edited Row is absent from the new source; finish or cancel its draft first", true);
        return {ok: false, reason: "dirty-row"};
      }
    }
    takeBlockedFrame();
    if (turn === pendingTurn) pendingTurn = undefined;
    if (frame.kind === "snapshot" && frame.actions) definition = Object.assign({}, definition, {actions: frame.actions});
    matchTexts = new WeakMap();
    turn?.commit();
    a.apply(frame);
    // A snapshot can request landing at the top after a new query.
    if (frame.kind === "snapshot" && frame.land === "first") {
      const first = (a.visible ? a.visible() : a.rows()).find(row => !row.producer);
      if (first) a.select(first.id, a.point().col ?? undefined);
    }
    if (definition.filter?.kind === "match") filterInput(a.query(), false);
    turn?.land();
    if (!a.point().id) a.move(1);
    if (frame.kind === "snapshot") { resyncing = false; if (sourceError) { sourceError = ""; a.status(error); } }
    revision = frame.revision ?? revision;
    if (deferredRestore) {
      const kept = deferredRestore;
      deferredRestore = null;
      a.restore(kept);
    }
    changed();
    return {ok: true};
  }
  function stopSource() {
    const previous = source;
    const cleanup = unsubscribe;
    source = null;
    unsubscribe = undefined;
    pendingTurn = undefined;
    loading = false;
    if (blockedFrame?.sourceEpoch !== undefined) blockedFrame = null;
    previous?.abort();
    cleanup?.();
  }
  function startSource() {
    const startingEpoch = epoch;
    Promise.resolve().then(() => { if (startingEpoch === epoch) read(); });
  }
  async function read(turn?: PageTurn) {
    if (closed || definition.source.kind !== "remote") return;
    if (turn && pendingTurn?.page === turn.page) return;
    const reading = definition.source;
    const ownEpoch = ++epoch;
    stopSource();
    if (closed || ownEpoch !== epoch) return;
    const controller = source = new AbortController();
    pendingTurn = turn;
    const snap = a.snapshot();
    const request = {query: a.query(), sort: snap.sort, page: turn?.page ?? snap.page, pageSize: a.pageSize ? a.pageSize() : definition.presentation?.pageSize || 0, epoch: ownEpoch};
    const current = () => !closed && ownEpoch === epoch && !controller.signal.aborted;
    let failedTurn = false;
    const receive = (frame: TableViewDataFrame) => {
      if (!current() || failedTurn) return;
      return delivered(() => {
        if (!current() || failedTurn) return;
        const landing = frame.kind === "producer" ? undefined : pendingTurn;
        const result = update(frame, landing, ownEpoch);
        if (!result.ok && result.reason !== "dirty-row" && !reading.subscribe &&
            landing && current() && pendingTurn === landing) pendingTurn = undefined;
      });
    };
    loading = !!reading.read; changed();
    if (!current()) return;
    try {
      const cleanup = reading.subscribe?.(request, receive, controller.signal);
      if (!current()) { cleanup?.(); return; }
      unsubscribe = cleanup;
      // A remote read may omit its frame when the renderer already has the latest rows.
      if (reading.read) {
        const frame = await reading.read(request, controller.signal);
        if (frame) await receive(frame);
        else if (current() && !reading.subscribe) pendingTurn = undefined;
      }
    } catch (failure) {
      if (current()) {
        failedTurn = !!pendingTurn;
        pendingTurn = undefined;
        await delivered(() => { if (current()) reportSource(failure instanceof Error ? failure.message : String(failure)); });
      }
    } finally { if (current()) { loading = false; changed(); } }
  }
  function matchRows(rows: readonly Row[]): Row[] {
    if (definition.filter?.kind !== "match") return rows.slice();
    const value = a.query();
    const needle = String(definition.filter.normalize ? definition.filter.normalize(value) : value).trim().toLowerCase();
    const primary = definition.primaryColumn || a.columns()[0]?.key;
    const result = rows.filter(row => {
      if (row.producer || row.custom) return true;
      let text = matchTexts.get(row);
      if (text === undefined) { text = a.columns().map(column => displayText(row.cells?.[column.key]).toLowerCase()).join("\u001f"); matchTexts.set(row, text); }
      return text.includes(needle);
    });
    const rank = (row: Row) => row.custom || needle && displayText(row.cells?.[primary!]).toLowerCase() === needle ? 0 : 1;
    return needle ? result.sort((left, right) => rank(left) - rank(right)) : result;
  }
  function filterInput(value: string, interacted = true) {
    if (definition.filter?.kind !== "match" || !a.matchValue || closed) return false;
    const rows = a.rows().filter(row => !row.custom);
    const typed = value.trim(), primary = definition.primaryColumn || a.columns()[0]?.key;
    const folded = String(definition.filter.normalize ? definition.filter.normalize(typed) : typed).toLowerCase();
    let literal: Row | null = null;
    if (typed && definition.filter.allowCustom && !definition.filter.validate?.(typed)
      && !rows.some(row => displayText(row.cells?.[primary!]).toLowerCase() === folded)) {
      let id = `@table-literal:${definition.id}`;
      while (rows.some(row => row.id === id)) id += ":";
      literal = {id, custom: true, cells: Object.assign({[primary!]: typed}, definition.filter.customCells ? definition.filter.customCells(typed) : {})};
    }
    a.matchValue(value, literal);
    const matching = matchRows(a.rows()).filter(row => !row.producer);
    const first = matching[0];
    if (first && (interacted || !matching.some(row => row.id === a.point().id))) a.select(first.id);
    changed(interacted);
    if (interacted && definition.source.kind === "remote") read();
    return true;
  }
  function filterKey(event: KeyboardEvent) {
    if (definition.filter?.kind !== "match" || !active()) return false;
    const key = host.key ? host.key(event) : event.key;
    const down = ["ArrowDown", "<down>", "C-n"].includes(key!) || event.ctrlKey && event.key === "n";
    const up = ["ArrowUp", "<up>", "C-p"].includes(key!) || event.ctrlKey && event.key === "p";
    if (down || up) { event.preventDefault(); event.stopPropagation(); a.move(down ? 1 : -1); changed(true); return true; }
    if (["Enter", "RET"].includes(key!)) {
      event.preventDefault(); event.stopPropagation();
      const invalid = definition.filter.validate?.(a.filter().value.trim());
      if (invalid) { report(invalid, true); return true; }
      if (!a.point().id) return true;
      a.closeFilter(); command("activate"); return true;
    }
    if (["Escape", "ESC"].includes(key!)) { event.preventDefault(); event.stopPropagation(); a.closeFilter(); changed(true); return true; }
    return false;
  }
  function targetRows(action: TableViewActionDefinition) {
    const point = a.point().id, marked = a.marked();
    const ids = action.targets === "flagged" ? a.flagged()
      : action.targets === "marked-or-point" && marked.length ? marked : point ? [point] : [];
    const rows = dataRows();
    return ids.map(id => rows.find(row => row.id === id) || {id}).filter(row => !rows.includes(row) || !action.eligible || action.eligible(row));
  }
  function frozenRow(row: Row) {
    return Object.freeze(Object.assign({}, row, {cells: Object.freeze(Object.assign({}, row.cells))}));
  }
  function applyResult(result: TableViewActionResult | void, request: TableViewFrozenRequest, started: number) {
    const answer = result || {};
    const editing = a.editor();
    if (editing?.id && answer.identities?.[editing.id]) {
      const id = answer.identities[editing.id];
      if (editSession) { editSession.id = id; editSession.row = Object.assign({}, editSession.row, {id}); }
      if (a.editIdentity) a.editIdentity(id);
    }
    if (draft?.row.under && answer.identities?.[draft.row.under]) draft.row.under = answer.identities[draft.row.under];
    if (answer.data) update(answer.data);
    const outcomes = answer.outcomes || request.ids.map(id => ({id, status: answer.ok === false ? "failure" : "success", message: answer.error}));
    const succeeded = new Set(outcomes.filter(outcome => outcome.status === "success").map(outcome => outcome.id));
    const identities = answer.identities || {};
    const flags = a.flagged(), marks = a.marked();
    const nextFlags = flags.filter(id => request.action !== definition.flaggedAction || !succeeded.has(id)).map(id => identities[id] || id);
    const nextMarks = marks.map(id => identities[id] || id);
    const sameIds = (left: string[], right: string[]) => left.length === right.length && left.every((id, index) => id === right[index]);
    if (!sameIds(flags, nextFlags)) a.setFlags(nextFlags);
    if (!sameIds(marks, nextMarks)) a.setMarks(nextMarks);
    const point = a.point();
    if (point.id && identities[point.id]) a.select(identities[point.id], point.col ?? undefined);
    if (answer.point && started === generation) {
      const col = answer.point.column ? a.columns().findIndex(column => column.key === answer.point!.column) : undefined;
      a.select(answer.point.id, col);
    }
    const failures = outcomes.filter(outcome => outcome.status !== "success");
    error = answer.error || failures.map(outcome => outcome.message || `${outcome.id}: ${outcome.status}`).join("; ");
    if (error) report(error, true);
    changed();
    return answer;
  }
  function run(action: TableViewActionDefinition) {
    // A new press supersedes a pending confirmation. A running action keeps ownership of its job.
    const held = jobs.get(action.id);
    if (held && !held.confirming) return fail("pending");
    if (held) { held.controller.abort(); jobs.delete(action.id); }
    if (!(action.modes || ["rows"]).includes(mode())) return fail("mode");
    const rows = targetRows(action);
    if (!rows.length && action.targets !== undefined) return fail("no-target");
    const frozen = Object.freeze(rows.map(frozenRow));
    const value = definition.filter?.kind === "match" ? a.filter().value : undefined;
    const request = Object.freeze({action: action.id, ids: Object.freeze(rows.map(row => row.id)), rows: frozen, revision,
      basis: action.capture ? action.capture({rows: frozen, loaded: dataRows(), revision, value}) : undefined, value});
    const controller = new AbortController(), started = generation;
    error = "";
    // Ask synchronously so the next key can answer the confirmation.
    let asked;
    try {
      if (action.confirm) {
        const question = typeof action.confirm === "function" ? action.confirm(request) : action.confirm;
        if (!host.confirm) throw new Error("table action requires a confirmation host");
        asked = host.confirm(typeof question === "string" ? {title: question} : question, request);
      } else asked = true;
    } catch (failure) { asked = Promise.reject(failure); }
    const job: Job = {controller, result: null, confirming: !!action.confirm};
    const result = Promise.resolve(asked).then(async accepted => {
      job.confirming = false;
      // Release a declined confirmation before another press.
      if (!accepted || closed || controller.signal.aborted) { if (jobs.get(action.id) === job) jobs.delete(action.id); return; }
      const answer = await action.run(request, controller.signal);
      return await delivered(() => applyResult(answer, request, started));
    }).catch(failure => delivered(() => {
      report(failure instanceof Error ? failure.message : String(failure), true);
      return {ok: false, error};
    })).finally(() => {
      if (jobs.get(action.id) === job) jobs.delete(action.id);
      changed();
    });
    job.result = result;
    jobs.set(action.id, job);
    changed();
    return {handled: true, ok: true, pending: result};
  }
  function flag(action: TableViewActionDefinition | undefined, all: boolean, remove = false) {
    const eligible = (row: Row) => !row.producer && !row.custom && (!action?.eligible || action.eligible(row));
    const flags = new Set(a.flagged());
    if (all) {
      const rows = definition.flaggedScope === "filtered" ? a.filtered?.() : dataRows();
      if (!rows) return fail("filtered-rows-unavailable");
      flags.clear();
      for (const row of rows) if (eligible(row)) flags.add(row.id);
    } else {
      const id = a.point().id, row = dataRows().find(row => row.id === id);
      if (!row) return fail("no-target");
      if (remove) flags.delete(row.id);
      else if (!eligible(row)) return fail("ineligible");
      else flags.add(row.id);
    }
    a.setFlags([...flags]);
    if (!all && !remove) a.move(1);
    changed();
    return handled();
  }
  function producerDefinition() {
    return definition.create && "submit" in definition.create ? definition.create : null;
  }
  function draftFields() {
    const fields = producerDefinition()?.fields?.(draft?.row.cells || {});
    return a.columns().filter(column => (!fields || fields.includes(column.key)) && column.editor).map(column => column.key);
  }
  function openProducer() {
    const creating = definition.create;
    if (!creating) return fail("no-producer");
    if ("action" in creating) return command({type: creating.action});
    if (draft) { openEditor(draft.row.id, draft.initialColumn || creating.initialColumn || draftFields()[0]); return handled(); }
    if (jobs.has("@producer")) return fail("pending");
    const controller = new AbortController();
    const point = a.point();
    const result = Promise.resolve().then(() => typeof creating.initial === "function" ? creating.initial({point, rows: dataRows()}) : creating.initial)
      .then(seed => delivered(() => {
        if (closed || controller.signal.aborted || jobs.get("@producer")?.controller !== controller) return;
        let id = `@table-producer:${definition.id}`;
        while (a.rows().some(row => row.id === id)) id += ":";
        draft = {row: {id, producer: true, under: seed.under === undefined ? point.id : seed.under, cells: Object.assign({}, seed.cells)}, basis: seed.basis, initialColumn: seed.initialColumn || creating.initialColumn};
        if (creating.derive) Object.assign(draft.row.cells, creating.derive(draft.row.cells));
        a.putProducer(draft.row);
        openEditor(id, seed.initialColumn || creating.initialColumn || draftFields()[0]);
        changed();
      })).catch(failure => delivered(() => { if (!controller.signal.aborted) report(String(failure), true); })).finally(() => { if (jobs.get("@producer")?.controller === controller) { jobs.delete("@producer"); changed(); } });
    jobs.set("@producer", {controller, result}); changed();
    return {handled: true, ok: true, pending: result};
  }
  function stageDraft() {
    const editing = a.editor(), creating = producerDefinition();
    if (!draft || !editing || editing.id !== draft.row.id) return;
    draft.row.cells[editing.key] = editing.value;
    if (creating?.derive) Object.assign(draft.row.cells, creating.derive(draft.row.cells));
    a.putProducer(draft.row);
  }
  // Stage the open value before moving to another field on the same draft.
  function moveDraft(key: string) {
    const editing = a.editor();
    if (!draft || !editing || editing.id !== draft.row.id || !draftFields().includes(key!)) return false;
    stageDraft();
    return openEditor(draft.row.id, key);
  }
  function canEdit(id: string | null, key: string, kind: CellEditKind = "cell") {
    const column = a.columns().find(candidate => candidate.key === key);
    const row = kind === "header" ? {id: "", cells: {}} : a.rows().find(candidate => candidate.id === id);
    const editor = kind === "header" ? column?.headerEditor : column?.editor;
    return !!row && !!column && !!editor && (!editor.when || editor.when({row, column,
      value: kind === "header" ? column.header : row.cells?.[key], producer: !!row.producer, dark: a.dark ? a.dark() : false}));
  }
  function editorOpened() {
    const editing = a.editor();
    if (!editing) { editSession = null; return; }
    if (!canEdit(editing.id, editing.key, editing.kind)) { a.closeEditor(); return; }
    const column = a.columns().find(candidate => candidate.key === editing.key)!;
    const row = editing.kind === "header" ? {id: "", cells: {}} : a.rows().find(candidate => candidate.id === editing.id)!;
    const contract = (editing.kind === "header" ? column.headerEditor : column.editor)!;
    const basis = contract.capture ? contract.capture({row, column, value: row.cells?.[editing.key], producer: !!row.producer, dark: a.dark ? a.dark() : false})
      : draft && editing.id === draft.row.id ? draft.basis : undefined;
    editSession = {id: editing.id, key: editing.key, raw: editing.raw, contract, basis, row};
    if (a.editBasis) a.editBasis(basis);
  }
  function editorClosed() { editSession = null; }
  function openEditor(id: string | null, key: string, kind: CellEditKind = "cell") {
    if (!canEdit(id, key, kind)) return false;
    if (kind === "cell" && id !== null && a.point().id !== id) a.select(id, a.columns().findIndex(column => column.key === key));
    return a.edit(id!, key, kind);
  }
  function validation(value: string | TableViewValidation | void): TableViewValidation { return typeof value === "string" ? {error: value} : value || {}; }
  async function commit() {
    if (!active()) return;
    const editing = a.editor();
    if (!editing || jobs.has("@editor") || jobs.has("@submit")) return;
    const creating = draft && editing.id === draft.row.id ? producerDefinition() : null;
    stageDraft();
    const column = a.columns().find(candidate => candidate.key === editing.key);
    const editor = editSession?.contract || editing.contract || (editing.kind === "header" ? column?.headerEditor : column?.editor);
    const frozen = Object.freeze({id: editing.id, key: editing.key, value: editing.value, raw: editSession ? editSession.raw : editing.raw,
      row: editSession?.row ? frozenRow(editSession.row) : editing.row ? frozenRow(editing.row) : null, basis: editSession ? editSession.basis : editing.basis});
    const values = producerValue();
    let refused;
    try { refused = validation(creating ? creating.validate?.(values!) : editor?.validate?.(frozen)); }
    catch (failure) { refused = {error: failure instanceof Error ? failure.message : String(failure)}; }
    if (refused.error) {
      report(refused.error, true);
      if (draft) {draft.row.refused = refused.error; a.putProducer(draft.row);}
      if (draft && refused.column) openEditor(draft.row.id, refused.column);
      return {ok: false, error: refused.error};
    }
    const name = creating ? "@submit" : "@editor";
    const controller = new AbortController(), started = generation;
    error = ""; a.editStatus(true);
    const execute = creating ? () => creating.submit(Object.freeze(values!), controller.signal)
      : () => editor?.commit?.(frozen, controller.signal);
    const current = () => !closed && !controller.signal.aborted && jobs.get(name)?.controller === controller;
    const result = Promise.resolve().then(() => current() ? execute() : undefined).then(answer => delivered(() => {
      if (!current()) return;
      if (answer && "basis" in answer) {
        if (creating && draft) draft.basis = answer.basis;
        if (editSession) editSession.basis = answer.basis;
        if (a.editBasis) a.editBasis(answer.basis);
      }
      if (answer?.ok === false || answer?.error) {
        applyResult(Object.assign({}, answer, {error: answer.error || "edit failed"}),
          {action: name, ids: editing.id ? [editing.id] : [], rows: [], revision}, started);
        if (draft) { draft.row.refused = answer.error || "edit failed"; a.putProducer(draft.row); }
        report(answer.error || "edit failed", true); return answer;
      }
      takeBlockedFrame();
      if (creating) { draft = null; a.closeEditor(); a.putProducer(null); }
      else {
        a.closeEditor();
        if (!answer?.data && editing.kind === "header" && !editor?.commit) {
          update({kind: "snapshot", columns: a.columns().map(column => column.key === editing.key ? Object.assign({}, column, {header: editing.value}) : column), rows: dataRows()});
        }
        if (!answer?.data && editing.id !== null && !editor?.commit) {
          const row = dataRows().find(candidate => candidate.id === editing.id);
          if (row) update({kind: "snapshot", rows: dataRows().map(candidate => candidate === row ? Object.assign({}, row, {cells: Object.assign({}, row.cells, {[editing.key]: editing.value})}) : candidate)});
        }
      }
      const request = {action: name, ids: editing.id ? [editing.id] : [], rows: [], revision};
      return applyResult(answer, request, started);
    })).catch(failure => delivered(() => { if (!current()) return; report(failure instanceof Error ? failure.message : String(failure), true); return {ok: false, error}; }))
      .finally(() => { if (jobs.get(name)?.controller === controller) { jobs.delete(name); if (!closed) { a.editStatus(false); changed(); } } });
    jobs.set(name, {controller, result}); changed();
    return result;
  }
  function cancel() {
    const editing = a.editor();
    const previous = editSession;
    const produced = producerValue();
    const creating = draft ? producerDefinition() : null;
    const opening = jobs.get("@producer");
    if (opening) { opening.controller.abort(); jobs.delete("@producer"); }
    for (const name of ["@editor", "@submit"]) {
      const pending = jobs.get(name);
      if (pending) { pending.controller.abort(); jobs.delete(name); }
    }
    a.editStatus(false);
    a.closeEditor();
    if (draft) { draft = null; a.putProducer(null); }
    error = "";
    try {
      if (creating?.cancel && produced) creating.cancel(produced);
      else if (previous?.contract.cancel && editing) previous.contract.cancel(Object.freeze({id: editing.id, key: editing.key,
        value: editing.value, raw: previous.raw, row: previous.row, basis: previous.basis}));
    } catch (failure) { if (!closed) report(failure instanceof Error ? failure.message : String(failure), true); }
    const waiting = takeBlockedFrame();
    if (waiting && (waiting.sourceEpoch === undefined || waiting.sourceEpoch === epoch))
      update(waiting.frame, waiting.turn, waiting.sourceEpoch);
    changed(); return handled();
  }
  function editorKey(event: KeyboardEvent) {
    const key = host.key ? host.key(event) : event.key === "Enter" ? "RET" : event.key === "Escape" ? "ESC" : event.key === "Tab" ? event.shiftKey ? "S-TAB" : "TAB" : null;
    if (!["RET", "ESC", "TAB", "S-TAB"].includes(key!)) return false;
    event.preventDefault();
    if (key !== "ESC" && (jobs.has("@editor") || jobs.has("@submit"))) return true;
    if (key === "ESC") { cancel(); return true; }
    if (key === "RET") { if (!event.repeat) commit(); return true; }
    const editing = a.editor();
    if (!editing) return true;
    if (draft && editing.id === draft.row.id) {
      const editor = editSession?.contract || a.columns().find(column => column.key === editing.key)?.editor;
      let refused;
      try { refused = validation(editor?.validate?.(Object.freeze({id: editing.id, key: editing.key, value: editing.value, raw: editSession?.raw ?? editing.raw, row: editSession?.row || editing.row || null, basis: editSession?.basis ?? editing.basis}))); }
      catch (failure) { refused = {error: failure instanceof Error ? failure.message : String(failure)}; }
      if (refused.error) { report(refused.error, true); return true; }
      stageDraft();
      const fields = draftFields(), index = fields.indexOf(editing.key), by = key === "TAB" ? 1 : -1;
      openEditor(draft.row.id, fields[(index + by + fields.length) % fields.length]);
    } else {
      const cols = a.columns(), at = cols.findIndex(column => column.key === editing.key), by = key === "TAB" ? 1 : -1;
      const next = cols.slice().map((column, index) => ({column, index})).filter(value => value.column.editor);
      // Wrap navigation inside the row. Leaving a single editable field open preserves its state.
      const ring = by > 0 ? next : next.slice().reverse();
      const after = ring.find(value => by > 0 ? value.index > at : value.index < at) || ring[0];
      if (!after || after.index === at) return true;
      commit().then(result => { if (result?.ok !== false && after && active()) openEditor(editing.id, after.column.key); });
    }
    changed(); return true;
  }
  const keyCommands = {n: "next", j: "next", "<down>": "next", ArrowDown: "next", "C-n": "next", p: "previous", k: "previous", "<up>": "previous", ArrowUp: "previous", "C-p": "previous",
    f: "forward", l: "forward", "<right>": "forward", ArrowRight: "forward", b: "backward", h: "backward", "<left>": "backward", ArrowLeft: "backward",
    "<next>": "page-next", PageDown: "page-next", "<prior>": "page-previous", PageUp: "page-previous", "<home>": "first", Home: "first", "<end>": "last", End: "last",
    RET: "activate", Enter: "activate", "/": "filter", "C-s": "filter", ".": "query", "C-DEL": "clear-filter", d: "flag", D: "flag-all", u: "unflag", x: "execute", "+": "create", ESC: "back", Escape: "back", DEL: "back", Backspace: "back", q: "back", m: "mark", M: "mark-all", U: "clear-marks"};
  function command(supplied: RendererCommand): TableViewCommandResult {
    if (!active()) return fail(closed ? "destroyed" : "inactive");
    generation++;
    const cmd = typeof supplied === "string" ? {type: supplied} : supplied;
    let type = cmd.type;
    if (type === "key") {
      const own = (definition.actions || []).find(action => action.keys?.includes(cmd.key!));
      if (own) type = own.id;
      else type = keyCommands[cmd.key! as keyof typeof keyCommands] || "";
      if (!type) return {handled: false, ok: false};
      if ((host.repeating && cmd.event ? host.repeating(cmd.event) : cmd.event?.repeat) && !["next", "previous", "forward", "backward"].includes(type)) return handled();
      if (a.editor() && !["back"].includes(type)) return {handled: false, ok: false};
      if (a.filter().open) return {handled: false, ok: false};
    }
    const action = (definition.actions || []).find(candidate => candidate.id === type || candidate.commands?.includes(type));
    if (action) return run(action);
    if (a.editor() && !["commit", "cancel", "back"].includes(type)) return fail("mode");
    const flagAction = (definition.actions || []).find(candidate => candidate.id === definition.flaggedAction);
    if (["flag", "flag-all", "unflag", "execute"].includes(type)) {
      if (!flagAction) return {handled: false, ok: false};
      return type === "execute" ? run(Object.assign({}, flagAction, {targets: "flagged"})) : flag(flagAction, type === "flag-all", type === "unflag");
    }
    const point = a.point();
    if (type === "next" || type === "previous") { a.move((cmd.step || 1) * (type === "next" ? 1 : -1)); changed(); return handled(); }
    if (type === "forward" || type === "backward") {
      if (point.id && (point.col !== null || type === "forward")) { const count = a.columns().length;
        const col = point.col === null ? 0 : point.col + (type === "forward" ? 1 : -1);
        a.select(point.id, col < 0 || col >= count ? undefined : col); }
      changed(); return handled();
    }
    if (type === "filter" || type === "query") {
      if (cmd.value !== undefined) { a.setQuery(cmd.value); changed(); read(); }
      else a.openFilter(type === "filter");
      return handled();
    }
    if (type === "clear-filter") {
      if (a.clearQuery) a.clearQuery();
      else { a.setQuery(""); read(); }
      changed();
      return handled();
    }
    if (type === "page-next" || type === "page-previous") {
      if (!a.page?.(type === "page-next" ? 1 : -1)) return fail("page");
      changed(); if (!managePageReads) read(); return handled();
    }
    if (type === "first" || type === "last") { a.edge?.(type === "last"); changed(); return handled(); }
    if (type === "sort") { const key = cmd.column || (point.col === null ? "" : a.columns()[point.col]?.key); if (!key || !a.sort(key)) return fail("column"); changed(); read(); return handled(); }
    if (type === "mark" || type === "unmark" || type === "mark-all" || type === "clear-marks") {
      if (!definition.marks) return {handled: false, ok: false};
      const marks = new Set(a.marked());
      if (type === "clear-marks") marks.clear();
      else if (type === "mark-all") {
        const rows = dataRows().filter(row => !row.custom);
        if (rows.length && rows.every(row => marks.has(row.id))) marks.clear();
        else for (const row of rows) marks.add(row.id);
      }
      else if (type === "unmark") {
        const flags = a.flagged();
        if (point.id && flags.includes(point.id)) a.setFlags(flags.filter(id => id !== point.id));
        else if (point.id) marks.delete(point.id);
      }
      else if (point.id) marks.has(point.id) ? marks.delete(point.id) : marks.add(point.id);
      a.setMarks([...marks]); if (type === "mark" || type === "unmark") a.move(1); changed(); return handled();
    }
    if (type === "create") return openProducer();
    if (type === "commit") { const result = commit(); return {handled: true, ok: true, pending: result}; }
    if (type === "cancel") return cancel();
    if (type === "back") {
      if (a.editor() || draft) return cancel();
      if (a.filter().open) { a.closeFilter(); changed(); return handled(); }
      if (a.marked().length) { a.setMarks([]); changed(); return handled(); }
      if (definition.filter?.kind === "match" && a.query()) { filterInput(""); return handled(); }
      if (a.dropQuery()) { changed(); return handled(); }
      if (host.back) host.back(); return handled();
    }
    if (type === "edit") {
      const id = cmd.id || point.id, key = cmd.column || (point.col === null ? definition.primaryColumn : a.columns()[point.col]?.key);
      return id && key && openEditor(id, key) ? handled() : fail("read-only");
    }
    if (type === "activate") {
      if (!point.id) return fail("no-target");
      const column = point.col === null ? null : a.columns()[point.col];
      const activation = column?.activate || definition.activate;
      if (activation && "action" in activation) return command(activation.action);
      const key = activation && "edit" in activation ? activation.edit === true ? column?.key : activation.edit : column?.editor ? column.key : null;
      return point.id && key && openEditor(point.id, key) ? handled() : fail("no-activation");
    }
    return {handled: false, ok: false};
  }
  const schema = () => a.columns().map(column => `${column.key}|${column.editor ? (column.editor.kind || "text") + ":" + (column.editor.id || "") : "readonly"}|${column.headerEditor ? (column.headerEditor.kind || "text") + ":" + (column.headerEditor.id || "") : "readonly"}`);
  function snapshot() {
    const kept = a.snapshot();
    kept.schema = schema();
    kept.id = definition.id;
    // A submitting draft belongs to its request and is excluded from a restorable snapshot.
    kept.producer = jobs.has("@submit") ? undefined : producerValue() || undefined;
    return kept;
  }
  function restore(kept: TableViewSnapshot): TableViewUpdateResult {
    if (closed) return {ok: false, reason: "destroyed"};
    if (kept.id !== definition.id || kept.schema.join("\u0000") !== schema().join("\u0000")) return {ok: false, reason: "definition"};
    a.restore(kept);
    if (definition.filter?.kind === "match") { filterInput(kept.filter.value, false); if (kept.point.id) a.select(kept.point.id, kept.point.column ? a.columns().findIndex(column => column.key === kept.point.column) : undefined); }
    if (kept.editor && editSession) {
      editSession.raw = kept.editor.raw; editSession.basis = kept.editor.basis;
      if (a.editBasis) a.editBasis(kept.editor.basis);
    }
    if (kept.point.id && !dataRows().some(row => row.id === kept.point.id)) deferredRestore = kept;
    if (kept.producer && producerDefinition()) {
      draft = {row: {id: `@table-producer:${definition.id}`, producer: true, under: kept.producer.under, cells: Object.assign({}, kept.producer.cells)}, basis: kept.producer.basis, initialColumn: kept.producer.initialColumn};
      a.putProducer(draft.row);
      if (kept.editor) { openEditor(draft.row.id, kept.editor.column); a.writeEditor(kept.editor.value); }
    }
    changed(); return {ok: true};
  }
  function reset(next: TableViewDefinition): TableViewUpdateResult {
    if (closed) return {ok: false, reason: "destroyed"};
    if (draft || a.editor() || jobs.size) return {ok: false, reason: "dirty-schema"};
    epoch++;
    stopSource();
    blockedFrame = null; deferredRestore = null; resyncing = false;
    definition = next; revision = next.source.revision ?? null; error = ""; sourceError = ""; matchTexts = new WeakMap();
    a.configure(next); a.status(""); changed();
    if (next.initialFocus === "filter") a.openFilter(true); else { a.closeFilter(); if (active() && next.initialFocus !== "none") a.focus("rows"); }
    read(); return {ok: true};
  }
  return {
    dispatch: command, update: frame => update(frame), reset, state: stateValue, moveDraft, snapshot, restore, changed: () => changed(true), read, startSource, canEdit, editorOpened, editorClosed, filterInput, filterKey, matchRows, editorKey, commit, producer: producerValue, leaveState,
    focus(target = "rows") { if (active()) a.focus(target); },
    suspend() { if (suspended) return; suspended = true; a.suspend(true); changed(); },
    resume() { if (!suspended) return; suspended = false; a.suspend(false); changed(); },
    start() { if (definition.filter?.kind === "match") filterInput(a.query(), false); if (!a.point().id) { const first = dataRows()[0]; if (first) a.select(first.id); } if (definition.initialFocus === "filter") a.openFilter(true); else if (active() && definition.initialFocus !== "none") a.focus("rows"); startSource(); },
    destroy() { if (closed) return; closed = true; editSession = null; epoch++; stopSource(); for (const job of jobs.values()) job.controller.abort(); jobs.clear(); },
  };
}

export { createController };

export type { PageTurn, RendererCommand, RendererController };
