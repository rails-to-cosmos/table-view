/*
 * table-view.ts — browser renderer for the table-view contract (../../SCHEMA.md).
 *
 * Renders a View object as an interactive HTML table: badges, alignment,
 * sortable columns, a filter with suggestions, Org-link cells, action dispatch
 * and streaming updates.  The generated browser script has no runtime dependencies.
 *
 *   const tv = TableView.mount(el, view, { onAction, onLink, onFilter });
 *
 * See ../../docs/guide.org for the public handle and ../../docs/web-renderer.org
 * for geometry, filter grammar, and suggestion order.
 *
 * - `composer: true' — the bar and the chips ARE the widget, with no table
 *   behind them; the query still commits to `onFilter' and reads back off
 *   `getQuery'.
 * - `inline: true' — the mount is a small box inside someone else's chrome: the
 *   chips stay, the filter box is summoned by `openFilter' onto the chips' own
 *   line, and the title, the hint line, the sort marks and the page furniture
 *   go. The window is capped rather than filling, Escape out of the filter is
 *   ONE step, and Backspace over an emptied box puts that box away rather than
 *   taking a chip. What a picker hung at a caret wants.
 * - `filterDock: "overlay" | "strip"' — WHERE a summoned box lands: over the
 *   page behind the veil, or on the chip strip's own row. `palette' docks
 *   overlay and `inline' docks strip unless the option says otherwise; on a
 *   plain mount it is what makes the box summoned at all, and the rest of that
 *   mount — the filling table, the sort marks, the hint line — stays.
 * - `setPinned(on)' — the chip strip's pin badge, drawn only under `onPin'.
 * - Emits DOM CustomEvents on the container: `tableview-action'
 *   ({detail:{command,id,row}}) and `tableview-link' ({detail:{target,row}}).
 * - Selection is drawn as GROUNDS on the cells.  An absolutely positioned
 *   highlight bar was tried and thrown away: it duplicates row geometry it
 *   cannot own, so collapsed borders and sub-pixel metrics drift it off the row.
 *
 * `make web-perf' benchmarks a 13k-row view headlessly (src/js/perf-driver.js).
 */

"use strict";

import {
  ORG_TAGS,
  cellHTML,
  darkNow,
  displayText,
  esc,
  tagRoom,
  tagsCh,
  tagsIn,
} from "./cells";

import {
  ACTIVE_META,
  AC_SHIFT,
  ALT,
  CMPS,
  CMP_GE,
  CMP_LE,
  COLUMNS_KEY,
  DATE_LIT,
  DAY_WORD_LIST,
  EMPTY_META,
  META,
  PLANNED_KEY,
  RANGE,
  SHAPING_KEYS,
  SHIFT_SIGNS,
  SORT_KEY,
  SUBSTRING_KEY,
  UNITS,
  VIEW_KEY,
  alternatives,
  cmpTest,
  compacted,
  dateValue,
  dated,
  halfShift,
  literalIn,
  localDay,
  meant,
  opensWith,
  parseQuery,
  reserved,
  shapesView,
  shiftBase,
  signMark,
  spells,
  splitAt,
  starless,
  undecorated,
} from "./query";

import {
  NONE_META,
  SORT_ARROW,
  comparator,
  declaredMetas,
  domainValues,
  sortKeyOf,
  sortSegments,
  sortToken,
  sortsIn,
} from "./sort";

import { injectStyle } from "./styles";

import { createController } from "./controller";

import type { PageTurn, RendererCommand, RendererController } from "./controller";

declare const module: { exports: TableViewApi };

type Cell = TableViewCell;

// Producer rows opt all cells into editing regardless of the column's editable flag.
type Column = TableViewColumn;

// Direction takes precedence over nullsFirst. The getter returns nullsFirst for round-tripping.
type Sort = TableViewSort;

type SortKey = TableViewSortKey;

// Producer rows follow their anchor or come first without one. They sit outside normal filtering, paging, marking, and navigation.
type Row = TableViewRow;

type View = TableViewView;

type Op = TableViewOp;

// A crumb holds a label and a producer-owned query.
type Crumb = TableViewCrumb;

// An editor keeps its original value and token across repaints.
type OpenCell = TableViewOpenCell;

// The producer gets first claim on keys typed in an open cell.
type MountOptions = TableViewMountOptions;

type RowState = { ids: Set<string>, shows: (id: string) => boolean, toggle: (id: string) => boolean, drop: (id: string) => void, addAll: (rows: Row[]) => number, clear: () => void, list: () => string[] };

// Cache lowercased search text beside the per-cell text and widths.
type RowText = { search: string, len: number[], cells: string[] };

// Token offsets include the leading sign.
type Token = TableViewToken;
type CellEditKind = "cell" | "header";

// See ../../docs/web-renderer.org for badge ink and contrast.

// Chrome intercepts C-n and C-p. Other browsers can use these keys for navigation.
function swallowsCtrlN() {
  const ua = typeof navigator === "object" && navigator ? navigator.userAgent || "" : "";
  return /Chrom(e|ium)\//.test(ua) && !/Firefox|Electron\//.test(ua);
}

const SUPERS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const superscript = (n: number): string =>
  String(n).split("").map((d) => SUPERS[Number(d)] || d).join("");


const OVERSCAN = 15;       // rows rendered above and below the viewport
const SAMPLE = 40;         // non-empty cells a column's shape is read off
const SHAPED = 2;          // of them that have to carry the shape
const ROW_H = 30;          // row height until a rendered row can be measured
const CELL_PAD = 24;       // a cell's horizontal padding, both sides
// See ../../docs/web-renderer.org for badge padding.
const PILL_PAD = 17;       // a badge pill's ground, both sides, in px
const BOX_CH = 3;          // the gutter's glyph, `[X]', in characters
// See ../../docs/web-renderer.org for column and suggestion width limits.
const COL_MAX_CH = 40;     // ceiling on a sized column, in characters
const TITLE_MIN_CH = 40;       // the tag type's size, as a share of the table's
const DEBOUNCE = 120;      // ms of quiet before a filter keystroke re-renders
const SETTLE = 200;        // ms of quiet before the rows are taken to have settled
const LONG_PRESS = 500;    // ms of a still finger before it means the row action
const PRESS_SLOP = 10;     // px of drift that makes it a scroll instead
const EASE = 0.3;          // fraction of the remaining scroll covered per frame
const SNAP_PX = 0.5;       // closer than this and the ease is over
const CRUMB_MAX = 4;

const idle = (cb: () => void) =>
  typeof requestIdleCallback === "function" ? requestIdleCallback(cb) : setTimeout(cb, 0);

const frame = (cb: () => void) =>
  typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb)
                                              : setTimeout(cb, 16);

/** Mount a table-view into CONTAINER; return a live handle (the streaming API). */
function mount(container: Element, provided: View|TableViewDefinition, settings?: MountOptions|TableViewWidgetHost, restoreOptions?: TableViewRestoreOptions): TableViewHandle {
  injectStyle();
  let definition: TableViewDefinition|null = provided && "source" in provided ? provided : null;
  const host = definition ? (settings as TableViewWidgetHost | undefined) || {} : {};
  let api: TableViewHandle = null!;
  let controller: RendererController | null = null;
  let dead = false, suspended = false;
  let renderedCleanups: Array<() => void> = [];
  const o: MountOptions = definition
    ? Object.assign({filterDock: "strip" as const, actionHints: false}, definition.presentation || {}, restoreOptions || {},
        {marks: !!definition.marks, flags: !!definition.flaggedAction,
         wrapRows: !!definition.layout?.wrapRows,
         initialQuery: definition.filter?.initialQuery || definition.presentation?.initialQuery || ""})
    : (settings as MountOptions | undefined) || {};
  const view: View = definition ? definitionView(definition) : (provided as View);
  if (definition?.source.kind === "remote") o.onFilter = () => readSource();
  const activeWidget = () => !dead && !suspended && (!host.active || host.active());
  function definitionColumns(columns: Column[]) {
    return columns.map(column => Object.assign({}, column, {
      editable: !!column.editor, secret: column.editor?.kind === "secret" || column.secret,
      checkbox: column.checkbox || (column.editor?.kind === "checkbox" ? {checked: "true", unchecked: "false"} : undefined),
    }));
  }
  function definitionView(next: TableViewDefinition): View {
    const columns = definitionColumns(next.columns);
    const actions = (next.actions || []).map(action => ({command: action.id, label: action.label || action.id, key: action.keys?.[0]}));
    return {title: next.title, columns, rows: next.source.rows || [], actions, sort: next.sort, views: next.views};
  }
  function notify() { if (!dead && controller) controller.changed(); }
  const producerTerms = o.onFilter ? o.filterTerms || [] : [];
  const producerTerm = (tok: Token) => !tok.quoted && tok.key === null
    && producerTerms.some(term => term.toLowerCase() === tok.value.toLowerCase());
  const composer = o.composer === true;
  const palette = o.palette === true;
  // Palette mode takes precedence because palette and inline handle Escape and Backspace differently.
  const inline = o.inline === true && !palette;
  const dock: "overlay"|"strip"|"none" = o.filterDock === "overlay" || o.filterDock === "strip" ? o.filterDock
             : palette ? "overlay" : inline ? "strip" : "none";
  const summoned = dock !== "none" && !inline;
  const omnibox = o.omnibox === true || composer || inline;
  let marks = o.marks === true;
  const markGutter = marks && o.markGutter === true;
  // Flags inherit the marks option for compatibility when omitted.
  let flags = o.flags === undefined ? marks : o.flags === true;
  const actionHints = o.actionHints !== false;   // absent means the legend shows
  const showSortStatus = o.showSortStatus !== false;
  let footerStatus = typeof o.footerStatus === "string" ? o.footerStatus.trim() : "";
  const flagHelp = typeof o.flagHelp === "string" && o.flagHelp.trim()
    ? o.flagHelp.trim() : "";
  const flagHelpHTML = flagHelp.split("·").map((part) => {
    const t = part.trim();
    if (!t) return "";
    const at = t.indexOf(" ");
    return at === -1 ? `<b class="tv-key">${esc(t)}</b>`
      : `<b class="tv-key">${esc(t.slice(0, at))}</b> ${esc(t.slice(at + 1).trim())}`;
  }).filter(Boolean).join(" · ");
  const chipLabel: ((token: string) => string|null)|null = typeof o.chipLabel === "function" ? o.chipLabel : null;
  const onPin: (() => void)|null = typeof o.onPin === "function" ? o.onPin : null;
  const onRefused: ((token: string) => void)|null = typeof o.onRefused === "function" ? o.onRefused : null;
  let pinned = !!o.pinned;
  // Only the checkbox gutter affects column indices. Flags use an edge on the first cell.
  const chrome = markGutter ? 1 : 0;
  let wrapRows = o.wrapRows === true;
  function effectivePageSize(requested: number|undefined) {
    const size = Math.max(0, Math.trunc(Number(requested) || 0));
    return wrapRows ? Math.min(size || 64, 64) : size;
  }
  let pageSize = effectivePageSize(o.pageSize);
  let page = 0;
  let sourceTotal: number|null = null;
  const remotePaging = () => definition?.source.kind === "remote" && !!definition.source.paging;
  // Native scrolling enters continuous mode. An explicit page turn resumes page slicing.
  let continuous = false;

  let dark = darkNow();
  const state: { view: View, rows: Row[], filter: string, selected: string|null, selCol: number|null, sortKeys: SortKey[] } = {
    view: view || { columns: [] },
    rows: (view && view.rows) ? view.rows.slice() : [],
    filter: "",
    selected: null,
    selCol: null,
    sortKeys: normalizeSort(view && view.sort),
  };

  // Preserve producer rows when replacing source data.
  const ownRows = () => state.rows.filter((r) => !standing(r));

  // Changing filters invalidates the filtered list while keeping the sorted list.

  let sorted: Row[]|null = null;
  let order: Row[]|null = null;
  let orderTest: ((r: Row) => boolean)|null = null;
  let orderCmp: ((a: Row, b: Row) => number)|null = null;
  // Keep widths fitted to the view across row updates. A new view, explicit fit, or resize can refit.
  let widths: {ch: number, ground: number}[]|null = null;
  let fitWait = 0;
  let waitingForFonts = false;
  const texts: Map<string, RowText> = new Map();
  const domains: Map<string, {list: string[], counts: Map<string, number>}> = new Map();

  function rowText(r: Row): RowText {
    let t = texts.get(r.id);
    if (!t) {
      const cols = columns(), cs = r.cells || {};
      const parts = new Array(cols.length), len = new Array(cols.length);
      for (let i = 0; i < cols.length; i++) {
        const s = displayText(cs[cols[i].key]);
        len[i] = s.length;
        parts[i] = s.toLowerCase();
      }
      t = { search: parts.join("\x1f"), len, cells: parts };
      texts.set(r.id, t);
    }
    return t;
  }

  function clearTexts() { texts.clear(); dropDomains(); }

  // Title indexing is expensive and runs off the keystroke path.
  function dropDomains() {
    if (columns().some(column => column.fitContent)) widths = null;
    domains.clear();
    vocab = null;
    wordIndex = null;
    // Invalidate sampled column shapes with their rows so early empty views can acquire a type.
    multiAt = undefined;
    dateAt = undefined;
    queueIndex();
  }

  // A burst of updates requeues idle title indexing against the newest rows.
  let idleAt = 0, idleGen = 0;
  function queueIndex() {
    const mine = ++idleGen;          // anything already queued is now stale
    if (idleAt) clearTimeout(idleAt);
    idleAt = setTimeout(() => {
      idleAt = 0;
      idle(() => { if (!dead && mine === idleGen) titleIndex(); });
    }, SETTLE);
  }

  let vocab: {list: string[], ids: Map<string, Set<string>>}|null = null;

  // Sample only nonempty cells when detecting a column's shape.
  function sampledShape(i: number, shapedBy: (s: string) => boolean, contraryTo: (s: string) => boolean) {
    let shaped = 0, contrary = 0, seen = 0;
    for (const r of state.rows) {
      const cell = rowText(r).cells[i];
      if (!cell) continue;
      if (shapedBy(cell)) shaped++;
      else if (contraryTo(cell)) contrary++;
      if (++seen >= SAMPLE) break;
    }
    return shaped >= SHAPED && !contrary;
  }

  // Detect multi-valued columns by cell shape because column names vary by producer.
  function multiColumn() {
    if (multiAt !== undefined) return multiAt;
    const cols = columns();
    multiAt = -1;
    const declared = cols.findIndex((c) => c.multi === true);
    if (declared !== -1) return (multiAt = declared);
    return (multiAt = cols.findIndex((_, i) => sampledShape(
      i, (s) => ORG_TAGS.test(s), (s) => s.indexOf(":") !== -1)));
  }
  let multiAt: number|undefined;

  function titleColumn() { return columns().findIndex((c) => c.key === (definition ? definition.primaryColumn : "title")); }
  function fillColumn() { return columns().findIndex((c) => c.key === (definition ? definition.layout?.fillColumn : "title")); }

  function tagVocab() {
    if (vocab) return vocab;
    const at = multiColumn();
    const ids = new Map<string, Set<string>>();
    if (at !== -1)
      for (const r of state.rows) {
        if (!standing(r)) continue;   // a producer's own row is no data
        for (const tag of tagsIn(rowText(r).cells[at])) {
          const held = ids.get(tag);
          if (held) held.add(r.id); else ids.set(tag, new Set([r.id]));
        }
      }
    vocab = { list: Array.from(ids.keys()).sort(), ids };
    return vocab;
  }

  // Opt-in content fitting follows the visible result set.
  function dropOrder() {
    order = null;
    cancelEase();
    if (columns().some(column => column.fitContent)) widths = null;
  }
  function dropSorted() { dropOrder(); sorted = null; orderCmp = null; }

  // Build chrome once to preserve filter focus and caret across updates.

  const calm = typeof matchMedia === "function"
            && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const root = document.createElement("div");
  root.className = classAttr([["tv-root", true], ["tv-marking", marks],
                              ["tv-mark-gutter", markGutter],
                              ["tv-mark-edge", marks && !markGutter],
                              ["tv-calm", calm], ["tv-omni", omnibox && !palette],
                              ["tv-pal", palette], ["tv-inline", inline],
                              ["tv-dock", dock === "strip"],
                              ["tv-persistent-filter", !!o.persistentFilter],
                              ["tv-summon", summoned]]);
  container.innerHTML = "";
  container.appendChild(root);

  const bar = document.createElement("div");
  bar.className = "tv-bar";
  const titleEl = document.createElement("span");
  titleEl.className = "tv-title";
  const input = document.createElement("input");
  input.className = "tv-filter";
  input.type = "search";
  input.setAttribute("aria-label", "Filter");
  const WHOLE_HINT = `key:value · status:open|closed · -word · "some phrase"`;
  const NARROW_HINT = `filter rows · ${WHOLE_HINT}`;
  input.placeholder = WHOLE_HINT;
  const chipsEl = document.createElement("div");
  chipsEl.className = "tv-chips";
  const pinEl = document.createElement("span");
  const filterWrap = document.createElement("div");
  filterWrap.className = "tv-filter-wrap";
  const filterNeg = document.createElement("span");
  filterNeg.className = "tv-filter-neg";
  filterNeg.textContent = "NOT";
  filterNeg.setAttribute("aria-hidden", "true");
  const acEl = document.createElement("div");
  acEl.className = "tv-ac";
  acEl.style.display = "none";
  filterWrap.appendChild(filterNeg);
  filterWrap.appendChild(input);
  filterWrap.appendChild(acEl);
  // Summoned mounts reserve the filter's toolbar and place chips on a separate row.
  if (!omnibox && !summoned) { bar.appendChild(titleEl); bar.appendChild(chipsEl); }
  if (dock !== "overlay") bar.appendChild(filterWrap);

  const veil = document.createElement("div");
  veil.className = "tv-veil";
  veil.style.display = "none";
  const panel = document.createElement("div");
  panel.className = "tv-panel";
  if (dock === "overlay") {
    panel.appendChild(filterWrap);
    veil.appendChild(panel);
  }

  const scroll = document.createElement("div");
  scroll.className = "tv-scroll";
  const table = document.createElement("table");
  table.className = "tv-table";
  const colgroup = document.createElement("colgroup");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const tbody = document.createElement("tbody");
  thead.appendChild(headRow);
  table.appendChild(colgroup);
  table.appendChild(thead);
  table.appendChild(tbody);
  const empty = document.createElement("div");
  empty.className = "tv-empty";
  empty.textContent = "no rows";
  scroll.appendChild(table);
  scroll.appendChild(empty);
  const hint = document.createElement("div");
  hint.className = "tv-hint";

  const hasHint = !composer && !inline;
  if (omnibox || summoned) root.appendChild(chipsEl);
  if (dock !== "overlay") root.appendChild(bar);
  if (dock === "strip" && onPin) root.appendChild(pinEl);
  if (!composer) root.appendChild(scroll);
  if (hasHint) root.appendChild(hint);
  if (dock === "overlay") root.appendChild(veil);

  let colEls: HTMLElement[] = [];
  let arrowEls: HTMLElement[] = [];

  const geom = { row: ROW_H, head: ROW_H };
  // Only renderRows updates the window bounds and the order used to draw them.
  const win: { first: number, last: number, rows: Row[] } = { first: -1, last: -1, rows: [] };
  let remeasuring = false;
  let selAt = -1;

  // A sort direction string overrides ascending. Bare asc and desc keep empty cells last.
  function normalizeSort(sort?: Sort|Sort[]|null): SortKey[] {
    if (!sort) return [];
    const list = Array.isArray(sort) ? sort : [sort];
    return list
      .filter((s) => s && s.column)
      .map((s) => {
        const dir = String(s.direction || "").toLowerCase();
        const desc = dir ? dir.slice(0, 4) === "desc" : s.ascending === false;
        return {
          column: s.column,
          ascending: !desc,
          nullsFirst: dir ? dir.indexOf("nulls-first") !== -1 : !!s.nullsFirst,
        };
      });
  }

  function columns() { return state.view.columns || []; }
  function savedViews() { return state.view.views || []; }
  function stackedRows() { return !!o.icons || columns().some(column => column.detail); }
  function variableRows() { return wrapRows || stackedRows(); }
  function actions() { return state.view.actions || []; }
  function colByKey(k: string) { return columns().find((c) => c.key === k); }
  // The sortable flag governs reader gestures. Producer sort keys may name any live column.
  const namesColumn = (k: string) => !!colByKey(k);


  // Resolve comparators once per sort, outside the per-row comparison.
  function chainComparator(): ((a: Row, b: Row) => number)|null {
    const keys: {key: string, cmp: (a: Cell|undefined, b: Cell|undefined) => number, sign: number, nullsFirst: boolean}[] = [];
    for (const sk of state.sortKeys) {
      const col = colByKey(sk.column);
      if (col)
        keys.push({
          key: sk.column,
          cmp: comparator(col),
          sign: sk.ascending ? 1 : -1,
          nullsFirst: !!sk.nullsFirst,
        });
    }
    if (!keys.length) return null;
    // Resolve empty-cell placement before applying direction so reversing the sort preserves null placement.
    const rank = (k: typeof keys[number], a: Row, b: Row) => {
      const av = (a.cells || {})[k.key];
      const bv = (b.cells || {})[k.key];
      const ae = displayText(av) === "";
      const be = displayText(bv) === "";
      if (ae !== be) return (ae ? 1 : -1) * (k.nullsFirst ? -1 : 1);
      if (ae) return 0;
      return k.sign * k.cmp(av, bv);
    };
    if (keys.length === 1) return (a, b) => rank(keys[0], a, b);
    return (a, b) => {
      for (const k of keys) {
        const c = rank(k, a, b);
        if (c) return c;
      }
      return 0;
    };
  }

  // Describe only sort keys the comparator can resolve.
  function sortChain(): {key: SortKey, header: string}[] {
    const out: {key: SortKey, header: string}[] = [];
    for (const k of state.sortKeys) {
      const col = colByKey(k.column);
      if (col) out.push({ key: k, header: String(col.header || col.key) });
    }
    return out;
  }

  function sortText() {
    return sortChain()
      .map(({ key }) => `${key.column} ${key.ascending ? "asc" : "desc"}`
                      + (key.nullsFirst ? " nulls-first" : ""))
      .join(" → ");
  }

  const columnKeys = () => columns().map((c) => c.key);

  function queryKeys() {
    const keys = columnKeys();
    for (const k of [PLANNED_KEY, SUBSTRING_KEY])
      if (keys.indexOf(k) === -1) keys.push(k);
    for (const k of SHAPING_KEYS) if (keys.indexOf(k) === -1) keys.push(k);
    return keys;
  }

  // Narrowed sessions hide shaping keys from completion while the parser still sees them.
  function offeredKeys(): string[] {
    return narrowing ? queryKeys().filter((k) => !shapesView(k)) : queryKeys();
  }

  // An explicit empty query sort takes precedence over the seeded order.
  function chainFor(q: string): SortKey[] {
    const named = sortsIn(q, queryKeys(), namesColumn);
    return named === null ? stated : named;
  }

  let stated: SortKey[] = state.sortKeys;

  const DATEISH = /^\d{4}-\d{2}(-\d{2})?([ T]\d{2}:\d{2})?$/;
  const COULD_BE_DATE = /^[<[]?\d/;

  // Match ISO date cells while tolerating editable date-like forms in the sample.
  function dateColumn(i: number) {
    return sampledShape(i, (s) => DATEISH.test(s), (s) => !COULD_BE_DATE.test(s));
  }

  // Sample date columns for planned because producers choose their own keys.
  function dateColumns(): number[] {
    if (dateAt !== undefined) return dateAt;
    dateAt = [];
    for (let i = 0; i < columns().length; i++) if (dateColumn(i)) dateAt.push(i);
    return dateAt;
  }
  let dateAt: number[]|undefined;

  // Use one clock read for all day words in a compiled query.
  let compiledDay = localDay();

  // Comparison syntax applies only to date fields. Text fields match operator characters literally.
  function datedKey(key: string): boolean {
    const cells = fieldCells(key);
    const dc = dateColumns();
    return !!cells && cells.length > 0 && cells.every((i) => dc.indexOf(i) !== -1);
  }

  // An unfinished date comparison contributes no atom.
  function atomsIn(key: string, value: string): string[] {
    const alts = alternatives(value);
    if (!datedKey(key)) return alts;
    // Range syntax requires a literal on each end.
    return alts.map(compacted).filter((v) => {
      const d = dateValue(v);
      const owed = d.lo !== "" && (d.op !== RANGE || d.hi !== "");
      return owed && !halfShift(d.lo) && !halfShift(d.hi);
    });
  }

  function atomsOf(tok: Token): string[] {
    return tok.key === null ? (tok.value ? [tok.value] : [])
                            : atomsIn(tok.key, tok.value.toLowerCase());
  }

  // A token with no atom contributes no axis unless it is negated.
  function vacuousHere(tok: Token, atoms: string[]): boolean {
    return !tok.negated && atoms.length === 0;
  }

  function tokenTest(tok: Token, atoms: string[]): (r: Row) => boolean {
    // See ../../docs/web-renderer.org and ../../SCHEMA.md for field matching and metas.
    if (tok.key === null) return freeTest(tok.value.toLowerCase());
    const key = tok.key;
    if (!atoms.length) return () => true;        // half-typed: narrows nothing
    if (atoms.length === 1) return valueTest(key, atoms[0]);
    const tests = atoms.map((v) => valueTest(key, v));
    return (r) => {
      for (const t of tests) if (t(r)) return true;
      return false;
    };
  }

  function freeTest(v: string): (r: Row) => boolean {
    return v ? (r) => rowText(r).search.includes(v) : () => true;
  }

  function fieldCells(key: string): number[]|null {
    const col = colByKey(key);
    if (col) return [columns().indexOf(col)];
    return key === PLANNED_KEY ? dateColumns() : null;
  }

  // A virtual date key reads all its date cells, with one value test applied to each.
  function valueTest(key: string, v: string): (r: Row) => boolean {
    if (key === SUBSTRING_KEY && !colByKey(key)) return freeTest(v);
    const cells = fieldCells(key);
    if (!cells) return () => true;             // no such key: narrows nothing
    if (v === EMPTY_META) return (r) => cells.every((i) => rowText(r).cells[i] === "");
    const tests = cells.map((i) => cellTest(i, v));
    if (tests.length === 1) return tests[0];
    return (r) => {
      for (const t of tests) if (t(r)) return true;
      return false;
    };
  }

  function cellTest(i: number, v: string): (r: Row) => boolean {
    const col = columns()[i];
    if (i === multiColumn() && META.test(v)) {
      const want = starless(v);
      return (r) => tagsIn(rowText(r).cells[i]).indexOf(want) !== -1;
    }
    if (col && col.type === "badge") {
      if (v === ACTIVE_META) return (r) => rowText(r).cells[i] === "";
      const want = undecorated(v), worn = `[#${want}]`;
      return (r) => { const c = rowText(r).cells[i]; return c === want || c === worn; };
    }
    if (dateColumn(i)) return stampTest(i, v);
    return (r) => rowText(r).cells[i].includes(v);
  }

  function stampTest(i: number, v: string): (r: Row) => boolean {
    const d = dateValue(v);
    const lo = literalIn(d.lo, compiledDay), hi = literalIn(d.hi, compiledDay);
    if (lo === "") return () => false;
    // The bare prefix check already excludes empty cells.
    if (d.op === "") return (r) => rowText(r).cells[i].startsWith(lo);
    if (!DATE_LIT.test(lo)) return () => false;
    if (d.op === RANGE && !DATE_LIT.test(hi)) return () => false;
    // A range must hold within one cell, including when planned spans multiple date columns.
    const holds = d.op === RANGE
      ? dated((c) => cmpTest(CMP_GE, lo, c) && cmpTest(CMP_LE, hi, c))
      : dated((c) => cmpTest(d.op, lo, c));
    return (r) => holds(rowText(r).cells[i]);
  }

  // Conjoin plain and negated terms on an axis, then widen with added terms.
  function axisTest(ax: {base: ((r: Row) => boolean)[], wide: ((r: Row) => boolean)[]}): (r: Row) => boolean {
    const base = ax.base, wide = ax.wide;
    const every = (r: Row) => { for (const t of base) if (!t(r)) return false; return true; };
    if (!wide.length) return base.length === 1 ? base[0] : every;   // an unwidened axis: one AND
    const some = base.length > 0;
    return (r) => {
      if (some && every(r)) return true;
      for (const t of wide) if (t(r)) return true;
      return false;
    };
  }

  function queryMatcher(q: string): ((r: Row) => boolean)|null {
    const axes: Map<string, {base: ((r: Row) => boolean)[], wide: ((r: Row) => boolean)[]}> = new Map();
    compiledDay = localDay();   // one clock read, before any row
    for (const tok of parseQuery(q, queryKeys())) {
      if (tok.key && SHAPING_KEYS.indexOf(tok.key) !== -1) continue;
      // Use the same parsed atoms to decide both whether a token is vacuous and how it matches.
      const atoms = atomsOf(tok);
      if (vacuousHere(tok, atoms)) continue;
      const key = tok.key === null ? SUBSTRING_KEY : tok.key;
      let ax = axes.get(key);
      if (!ax) { ax = { base: [], wide: [] }; axes.set(key, ax); }
      const test = tokenTest(tok, atoms);
      if (tok.added) ax.wide.push(test);
      else ax.base.push(tok.negated ? (r) => !test(r) : test);
    }
    const musts: ((r: Row) => boolean)[] = [];
    for (const ax of axes.values()) musts.push(axisTest(ax));
    if (!musts.length) return null;
    if (musts.length === 1) return musts[0];
    return (r) => {
      for (const t of musts) if (!t(r)) return false;
      return true;
    };
  }

  // Re-anchor producer rows after sorting and while updating cached lists.
  function placeProducers(arr: Row[]) {
    for (const p of ownRows()) {
      const was = arr.indexOf(p);
      if (was !== -1) arr.splice(was, 1);
      const at = p.under === null || p.under === undefined
        ? -1 : arr.findIndex((r) => r.id === p.under);
      arr.splice(at + 1, 0, p);
    }
  }

  function ordered(): Row[] {
    if (order) return order;
    if (!sorted) {
      orderCmp = chainComparator();
      sorted = state.rows.slice();     // never sort the store itself
      if (orderCmp) sorted.sort(orderCmp);
      placeProducers(sorted);
    }
    orderTest = definition?.filter?.kind === "match" ? row => row.custom || rowText(row).search.includes(state.filter.toLowerCase()) : queryMatcher(state.filter);
    order = definition?.filter?.kind === "match" && controller ? controller.matchRows(sorted)
      : orderTest ? sorted.filter((r) => !standing(r) || orderTest!(r)) : sorted.slice();
    return order;
  }

  function pageCount() {
    return pageSize ? Math.max(1, Math.ceil((remotePaging() && sourceTotal !== null ? sourceTotal : ordered().length) / pageSize)) : 1;
  }

  // The virtualizer receives the page slice unless continuous mode supplies the full list.
  function paged() {
    const rows = ordered();
    if (remotePaging() || !pageSize || continuous) return rows;
    if (page >= pageCount()) page = pageCount() - 1;   // the set shrank under it
    const at = page * pageSize;
    return rows.slice(at, at + pageSize);
  }

  // In continuous mode the cursor page is derived from the viewport.
  function cursorPage() {
    if (!pageSize) return 0;
    if (!continuous) return Math.min(page, pageCount() - 1);
    const i = state.selected === null
      ? -1 : ordered().findIndex((r) => r.id === state.selected);
    return i === -1 ? Math.min(page, pageCount() - 1) : Math.floor(i / pageSize);
  }

  // Use the cursor page for API-visible rows even while continuous mode renders the full list.
  function shownRows(): Row[] {
    const rows = ordered();
    if (!pageSize || !continuous) return paged();
    const at = cursorPage() * pageSize;
    return rows.slice(at, at + pageSize);
  }

  // Translate to the corresponding absolute row when entering continuous mode.
  function goContinuous() {
    if (remotePaging() || !pageSize || continuous || variableRows()) return;
    const skipped = page * pageSize;
    continuous = true;
    scroll.scrollTop += skipped * geom.row;
    if (selAt >= 0) selAt += skipped;
  }

  function matches(r: Row) { return !orderTest || orderTest(r); }

  // Fit widths from cell contents and reserved badge choices. Headers have a separate allowance.
  function colWidths(): {ch: number, ground: number}[] {
    if (widths) return widths;
    const cols = columns(), chain = sortChain(), fill = fillColumn() !== -1;
    const multi = multiColumn(), rows = ordered();
    // Reserve space for every declared badge before a row changes to one.
    const cell = cols.map(c => c.type === "badge" && !c.fitContent
      ? (c.badges || []).reduce((width, badge) => Math.max(width, displayText(badge.value).length), 0)
      : 0);
    for (const r of rows) {
      const t = rowText(r);
      for (let i = 0; i < cell.length; i++) {
        const n = i === multi && !cols[i].sourceTags ? tagsCh(t.cells[i]) : t.len[i];
        if (n > cell[i]) cell[i] = n;
      }
    }
    const fitted = cols.map((c, i) => {
      const at = chain.findIndex(({ key }) => key.column === c.key);
      // See ../../docs/web-renderer.org for the separate allowance for header marks.
      const mark = at === -1 ? 0 : sortMark(chain, at).length + 1;
      const head = String(c.header ?? c.key).length;
      const doctor = !definition && c.key === "doctor";
      const toned = o.cellTone && rows.some(row => o.cellTone!(row, c));
      const pill = doctor ? 20 : ((c.type === "badge" && cell[i]) || toned) ? PILL_PAD : 0;
      if (doctor) cell[i] = head;
      return { ch: c.widthPx === undefined ? Math.max((c.minWidthCh || 0) + mark, fill ? (cell[i] || head) + mark
                        : Math.max(head + mark, cell[i])) : 0,
               ground: c.widthPx === undefined ? CELL_PAD + pill : c.widthPx };
    });
    if (rows.length) widths = fitted;
    return fitted;
  }

  function fitColumns() { widths = null; repaint(true); }

  function tagsRoom(): number {
    const at = multiColumn();
    if (at === -1 || fillColumn() === -1) return Infinity;
    const width = colWidths()[at].ch;
    return tagRoom(columns()[at].fitContent ? width : Math.min(width, COL_MAX_CH));
  }

  // The fill column absorbs remaining width. Other columns receive their measured pixel widths.
  function applyWidths() {
    if (stackedRows()) {
      table.classList.remove("tv-fill");
      table.style.minWidth = "";
      return;
    }
    const cols = columns(), w = colWidths(), at = fillColumn(), fill = at !== -1;
    if (table.classList.contains("tv-fill") !== fill)
      table.classList.toggle("tv-fill", fill);
    let ch = fill ? Math.min(w[at].ch, TITLE_MIN_CH) : 0;
    let pad = fill ? w[at].ground : 0;
    if (fill && chrome) { ch += BOX_CH; pad += CELL_PAD; }
    for (let i = 0; i < colEls.length; i++) {
      const n = fill && !cols[i].fitContent ? Math.min(w[i].ch, COL_MAX_CH) : w[i].ch;
      const px = fill && i === at ? "" : cols[i].widthPx !== undefined ? `${cols[i].widthPx}px` : `calc(${n}ch + ${w[i].ground}px)`;
      if (fill && i !== at) { ch += n; pad += w[i].ground; }
      if (colEls[i].style.width !== px) colEls[i].style.width = px;
    }
    const min = fill ? `calc(${ch}ch + ${pad}px)` : "";
    if (table.style.minWidth !== min) table.style.minWidth = min;
  }


  function renderHead() {
    if (dead) return;
    const stacked = stackedRows();
    table.classList.toggle("tv-details", stacked);
    table.classList.toggle("tv-icons", !!o.icons);
    if (stacked) {
      const detailCount = columns().filter(column => column.detail).length;
      const main = columns().length - detailCount;
      const tracks = [...Array(chrome).fill("auto"), ...(o.icons ? ["var(--tv-icon-size,36px)"] : []),
                      "minmax(0,1fr)", ...Array(Math.max(0, main - 1)).fill("auto")];
      table.style.setProperty("--tv-row-tracks", tracks.join(" "));
      table.style.setProperty("--tv-detail-start", String(o.icons ? chrome + 2 : 1));
      table.style.setProperty("--tv-icon-column", String(chrome + 1));
      table.style.setProperty("--tv-icon-rows", String(1 + detailCount));
    }
    const heldHeader = cellEdit?.kind === "header" ? cellEdit : null;
    const focusedHeader = !!heldHeader && heldHeader.input.contains(document.activeElement);
    if (heldHeader) heldHeader.input.remove();
    colgroup.innerHTML = "";
    headRow.innerHTML = "";
    colEls = [];
    arrowEls = [];
    // Omit the gutter from column and arrow arrays to preserve data-column indexing.
    if (chrome) {
      const gut = document.createElement("col");
      gut.className = "tv-gut";   // pinned to the glyph's measure by the sheet
      colgroup.appendChild(gut);
      const box = document.createElement("th");
      box.className = "tv-box";      // blank: the count is the hint line's
      headRow.appendChild(box);
    }
    for (const c of columns()) {
      const col = document.createElement("col");
      colgroup.appendChild(col);
      colEls.push(col);

      const th = document.createElement("th");
      th.className = (c.sortable === true ? "tv-sortable" : "")
        + (c.align === "right" ? " tv-right" : "")
        + (c.type === "badge" ? " tv-badge" : "");
      th.dataset.key = c.key;
      const hd = document.createElement("span");
      hd.className = "tv-hd";
      const label = document.createElement("span");
      label.className = "tv-hn";
      label.textContent = String(c.header ?? c.key);
      const arrow = document.createElement("span");
      arrow.className = "tv-arrow";
      hd.appendChild(label);
      hd.appendChild(arrow);
      if (!definition && c.valueType && c.valueType.name) {
        const vt = document.createElement("span");
        const source = c.valueType.source;
        const ref = source ? `${source.module}.${source.symbol}` : "proposed type";
        vt.className = "tv-vt";
        vt.textContent = `:: ${c.valueType.name}`;
        vt.title = `${c.valueType.name} — ${ref}`;
        hd.classList.add("tv-typed");
        hd.appendChild(vt);
      }
      th.appendChild(hd);
      headRow.appendChild(th);
      arrowEls.push(arrow);
    }
    renderArrows();
    if (heldHeader) {
      const cell = headRow.querySelectorAll<HTMLTableCellElement>("th[data-key]")[heldHeader.col];
      if (cell) { cell.replaceChildren(heldHeader.input); heldHeader.cell = cell; if (focusedHeader && (!definition || activeWidget())) heldHeader.input.focus(); }
    }
    applyWidths();          // the colgroup is new; the widths are not on it
  }

  const sortMark = (chain: {key: SortKey, header: string}[], at: number) =>
    (chain[at].key.ascending ? "▲" : "▼")
      + (chain.length > 1 ? superscript(at + 1) : "");

  function renderArrows() {
    const chain = sortChain(), cols = columns();
    for (let i = 0; i < arrowEls.length; i++) {
      const at = chain.findIndex(({ key }) => key.column === cols[i].key);
      const mark = at === -1 ? "" : sortMark(chain, at);
      arrowEls[i].innerHTML = mark.length < 2 ? mark
        : mark[0] + `<i class="tv-ord">${mark.slice(1)}</i>`;
      arrowEls[i].className = "tv-arrow" + (at === 0 ? " tv-lead" : "");
      arrowEls[i].style.display = at === -1 ? "none" : "";  // no empty arrow's margin
    }
  }


  // Share class derivation between HTML rendering and in-place updates.

  function linkedCell(r: Row) { return r.linked ? titleColumn() : -1; }

  const standing = (r: Pick<Row, "producer">) => !r.producer;

  // Skip producer rows inside the movement walk so they consume no cursor steps.
  function standingFrom(rows: Row[], at: number, dir: number) {
    for (let i = at; i >= 0 && i < rows.length; i += dir)
      if (standing(rows[i])) return i;
    return -1;
  }

  // Stripe by display index so partial windows retain the full list's parity.
  function rowClasses(r: Row, i: number): [string, boolean][] {
    return [["tv-alt", i % 2 === 1],
            ["tv-producer", !!r.producer],
            ["tv-refused", !!(r.producer && r.refused)],
            ["tv-marked", markSet.shows(r.id)],
            ["tv-flagged", flagSet.shows(r.id)],
            ["tv-sel", r.id === state.selected]];
  }

  // Pass row and column derivations through so per-cell rendering avoids recalculation.
  function cellClasses(r: Row, c: number, linkedAt: number, multi: number): [string, boolean][] {
    const col = columns()[c];
    return [["tv-detail", !!col && !!col.detail],
            ["tv-title-cell", col?.key === "title"],
            ["tv-fit-content", !!col?.fitContent],
            ["tv-right", !!col && col.align === "right"],
            ...cellSelectionClasses(r.id, c),
            // Expose the multi-valued cell by class for producer-owned overlays.
            ["tv-multi", c === multi],
            ["tv-linked", c === linkedAt]];
  }

  function cellSelectionClasses(id: string, c: number): [string, boolean][] {
    const inCol = c === state.selCol;
    return [["tv-colsel", inCol], ["tv-cell-sel", inCol && id === state.selected]];
  }

  function classAttr(pairs: [string, boolean][]) {
    let out = "";
    for (let k = 0; k < pairs.length; k++)
      if (pairs[k][1]) out += out ? " " + pairs[k][0] : pairs[k][0];
    return out;
  }

  // Write only changed classes to keep selection movement cheap.
  function stampClasses(el: Element, pairs: [string, boolean][]) {
    const cl = el.classList;
    for (let k = 0; k < pairs.length; k++)
      if (cl.contains(pairs[k][0]) !== pairs[k][1]) cl.toggle(pairs[k][0], pairs[k][1]);
  }

  const familyProblemDetails: Record<string, string> = {
    "no-current": "No current Snapshot remains; all leaves are rejected.",
    missing: "Snapshot bytes are missing.",
    mismatch: "Snapshot bytes differ from their recorded checksum.",
    unparseable: "Snapshot bytes cannot be parsed.",
  };
  const doctorColors = {
    damage: [["#a33539", "#fcebed"], ["#ffabb0", "#38252e"]],
    warning: [["#885000", "#fff3d9"], ["#f1c275", "#352b1e"]],
    choice: [["#236681", "#e9f4f8"], ["#99d2ec", "#20313f"]],
  };
  function doctorHTML(row: Row, summary: Cell): string {
    if (!summary) return "";
    const problems = row.familyProblems || [], count = Number(row.conflictCount);
    const tone = problems.some(p => p !== "no-current") ? "damage"
      : problems.includes("no-current") ? "warning" : "choice";
    const details = (count > 1 ? [`${count} current Snapshot candidates remain.`] : [])
      .concat(problems.map(p => familyProblemDetails[p] || p), ["Open History to inspect and recover (H)."])
      .join(" ");
    const [ink, background] = doctorColors[tone][dark ? 1 : 0];
    return `<button type="button" class="tv-doctor" tabindex="-1" data-tone="${tone}"`
      + ` style="--tv-doctor-ink:${ink};--tv-doctor-bg:${background}" title="${esc(details)}"`
      + ` aria-label="${esc(`Health: ${displayText(summary)}. ${details}`)}"></button>`;
  }

  function rowHTML(r: Row, i: number, multi: number, room: number): string {
    const cols = columns(), cs = r.cells || {};
    const linkedAt = linkedCell(r);
    let tds = chrome ? `<td class="tv-box"></td>` : "";
    for (let c = 0; c < cols.length; c++) {
      const box = cols[c].checkbox;
      const value = cols[c].render ? '<span class="tv-custom-cell"></span>' : !definition && cols[c].key === "doctor" ? doctorHTML(r, cs[cols[c].key]) : box
        ? `<input type="checkbox" class="tv-cell-checkbox${box.appearance === "switch" ? " tv-cell-switch" : ""}"${box.appearance === "switch" ? ' role="switch"' : ""} tabindex="-1" aria-label="${esc(cols[c].header || cols[c].key)}"`
          + (displayText(cs[cols[c].key]) === box.checked ? " checked" : "")
          + (r.producer || cols[c].editable ? "" : " disabled") + ">"
        : cellHTML(cols[c], cs[cols[c].key], dark, c === multi ? room : null, wrapRows);
      const tone = o.cellTone && o.cellTone(r, cols[c]);
      const content = tone ? `<span class="tv-pill tv-tone" data-tone="${esc(tone)}">${value}</span>` : value;
      tds += `<td class="${classAttr(cellClasses(r, c, linkedAt, multi))}">${content}</td>`;
    }
    const icon = o.icons && typeof r.icon === "string" && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(r.icon)
      ? ` style="--tv-row-icon:url('${r.icon}')"` : "";
    return `<tr class="${classAttr(rowClasses(r, i))}" data-id="${esc(r.id)}"${icon}>${tds}</tr>`;
  }

  function padHTML(h: number) {
    return `<tr class="tv-pad" style="height:${h}px">`
         + `<td colspan="${columns().length + chrome}"></td></tr>`;
  }

  function renderRows(force?: boolean) {
    if (dead) return;
    if (composer) return;   // no table behind the bar: nothing to paint
    keepSelection();
    const rows = paged();
    const total = rows.length;
    const rowH = geom.row;
    const port = scroll.clientHeight || rowH * 20;   // before layout: a screenful
    // Overscan covers rounding and rows hidden by the sticky header.
    const top = Math.max(0, (scroll.scrollTop || 0) - geom.head);
    const variable = variableRows();
    const first = variable ? 0 : Math.max(0, Math.floor(top / rowH) - OVERSCAN);
    const last = variable ? total : Math.min(total, first + Math.ceil(port / rowH) + OVERSCAN * 2);
    if (!force && first === win.first && last === win.last) return;
    win.first = first;
    win.last = last;
    win.rows = rows;
    // Read the fitted width once per window so every cell cuts against the same measure.
    const multi = multiColumn(), room = tagsRoom();
    let html = first > 0 ? padHTML(first * rowH) : "";
    for (let i = first; i < last; i++) html += rowHTML(rows[i], i, multi, room);
    if (last < total) html += padHTML((total - last) * rowH);
    const heldEditor = cellEdit && cellEdit.kind === "cell" ? cellEdit : null;
    const editorFocused = !!heldEditor && heldEditor.input.contains(document.activeElement);
    for (const clean of renderedCleanups) clean();
    renderedCleanups = [];
    if (heldEditor) heldEditor.input.remove();
    tbody.innerHTML = html;
    const renderers = columns().map((column, index) => ({column, index})).filter(entry => entry.column.render);
    if (renderers.length) {
      const rowNodes = tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]");
      for (let at = 0; at < rowNodes.length; at++) {
        const row = rows[first + at];
        const cells = rowNodes[at].querySelectorAll<HTMLTableCellElement>("td:not(.tv-box)");
        for (const entry of renderers) {
          const cleanup = entry.column.render!(cells[entry.index], cellContext(row, entry.column));
          if (typeof cleanup === "function") renderedCleanups.push(cleanup);
        }
      }
    }
    if (heldEditor) {
      const rowNode = [...tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]")].find(node => node.getAttribute("data-id") === heldEditor.id);
      const cell = rowNode?.querySelectorAll<HTMLTableCellElement>("td:not(.tv-box)")[heldEditor.col];
      if (cell) {
        cell.replaceChildren(heldEditor.input); heldEditor.cell = cell;
        if (editorFocused && (!definition || activeWidget())) heldEditor.input.focus();
      }
    }

    applyWidths();
    markClipped();
    table.style.display = total ? "" : "none";
    empty.style.display = total ? "none" : "";
    renderHint();
    measure();
  }

  // Measure overflowing cells before writing titles or shortening rendered text.
  function markClipped() {
    const tds = tbody.querySelectorAll<HTMLTableCellElement>("td:not(.tv-box)");
    const cols = columns();
    const over: boolean[] = [];
    for (let i = 0; i < tds.length; i++)
      over.push(tds[i].scrollWidth > tds[i].clientWidth + 1);

    const cuts: {cell: HTMLTableCellElement, keep: number}[] = [];
    let canvas: CanvasRenderingContext2D | null | undefined;
    const canShorten = !variableRows() && cols.some(column => column.wordBoundary);
    // A font swap can change word breaks without resizing the table root.
    if (canShorten && !waitingForFonts && document.fonts?.status === "loading") {
      waitingForFonts = true;
      document.fonts.ready.then(() => {
        waitingForFonts = false;
        renderRows(true);
      });
    }
    for (let i = 0; i < tds.length; i++) {
      if (!over[i]) continue;
      const cell = tds[i];
      const text = cell.textContent || "";
      cell.title = text;
      if (!canShorten || !cols[cell.cellIndex - chrome]?.wordBoundary ||
          cell === cellEdit?.cell || cell.querySelector("input,textarea")) continue;
      if (canvas === undefined) canvas = document.createElement("canvas").getContext("2d");
      if (!canvas) continue;
      const style = getComputedStyle(cell);
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const ends = [...text.matchAll(/\S+(?=\s|$)/g)].map(match => match.index + match[0].length);
      let lo = 0, hi = ends.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (canvas.measureText(text.slice(0, ends[mid]) + " …").width <= room) lo = mid + 1;
        else hi = mid;
      }
      cuts.push({cell, keep: lo ? ends[lo - 1] : 0});
    }

    for (const {cell, keep} of cuts) {
      // Keep inline links and formatting in the surviving text.
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let node: Node | null, offset = keep;
      while ((node = walker.nextNode())) {
        const length = node.textContent!.length;
        if (offset > length) { offset -= length; continue; }
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(cell, cell.childNodes.length);
        range.deleteContents();
        break;
      }
      cell.appendChild(document.createTextNode(keep ? " …" : "…"));
    }
  }

  function renderHint() {
    wantHint = false;
    if (!hasHint) return;             // the node was never appended
    hint.innerHTML = hintHTML(ordered().length);
  }

  function measure() {
    if (variableRows()) return;
    const tr = (tbody.querySelector("tr[data-id]") as HTMLElement|null);
    if (!tr || typeof tr.getBoundingClientRect !== "function") return;
    const head = thead.getBoundingClientRect().height;
    if (head > 0) geom.head = head;
    const h = tr.getBoundingClientRect().height;
    if (h > 0 && Math.abs(h - geom.row) > 0.5 && !remeasuring) {
      geom.row = h;                      // the spacers are wrong; redraw once
      remeasuring = true;
      renderRows(true);
      remeasuring = false;
    }
  }

  // Use modeled geometry while the DOM window still represents the previous row count.
  function maxScroll(port: number) {
    const rows = paged();
    const content = win.rows.length === rows.length
      ? scroll.scrollHeight : geom.head + rows.length * geom.row;
    return Math.max(0, content - port);
  }

  function pageInfo(): {page: number, pages: number, from: number, to: number, total: number} {
    const total = remotePaging() && sourceTotal !== null ? sourceTotal : ordered().length;
    const pages = pageCount();
    const at = cursorPage();
    return pageSize
      ? { page: at + 1, pages, from: total ? at * pageSize + 1 : 0,
          to: Math.min(total, at * pageSize + (remotePaging() ? ordered().length : pageSize)), total }
      : { page: 1, pages: 1, from: total ? 1 : 0, to: total, total };
  }

  function grouped(n: number) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function pagerHTML() {
    const p = pageInfo();
    const span = p.from === p.to
      ? grouped(p.from) : `${grouped(p.from)}–${grouped(p.to)}`;
    const step = (dir: number, label: string, can: boolean) =>
      `<b class="tv-pg${can ? "" : " tv-pg-off"}" data-pg="${dir}">${label}</b>`;
    return `${esc(span)} of ${esc(grouped(p.total))}`
         + ` · ${step(-1, "‹ prev", p.page > 1)}`
         + ` · ${step(1, "next ›", p.page < p.pages)}`;
  }

  function hintHTML(shown: number) {
    const total = state.rows.length;
    const count = shown === total ? `${total} rows` : `${shown}/${total} rows`;
    let out = pageCount() > 1 ? pagerHTML() : `${esc(count)}`;
    if (footerStatus) out += ` · ${esc(footerStatus)}`;
    if (showSortStatus) {
      const chain = sortText();
      out += ` · ${esc(chain ? `sort ${chain}` : "unsorted")}`;
    }
    if (actionHints)
      for (const a of actions()) {
        if (!a.key) continue;
        out += ` · <b class="tv-key">${esc(a.key)}</b> ${esc(a.label || a.command)}`;
      }
    // Count marks hidden by filtering or paging because bulk actions still include them.
    if (marks && markSet.ids.size)
      out = `${esc(grouped(markSet.ids.size))} marked · ${out}`;
    if (flags && flagSet.ids.size) {
      // The consumer owns the key hints for flagged rows.
      const help = flagHelp && state.selected !== null && flagSet.ids.has(state.selected)
        ? ` · ${flagHelpHTML}` : "";
      out = `${esc(grouped(flagSet.ids.size))} flagged${help} · ${out}`;
    }
    return out;
  }

  function cellCol(col: number|null|undefined): number|null {
    if (col === null || col === undefined) return null;
    const at = Math.trunc(col);
    return at >= 0 && at < columns().length ? at : null;
  }

  function setSelected(id: string|null, col?: number|null) {
    // Pointer and keyboard selection observe the same restriction on producer rows.
    const on = state.rows.find((r) => r.id === id);
    if (on && !standing(on)) return;
    state.selected = id ?? null;
    state.selCol = id === null || id === undefined ? null : cellCol(col);
    selAt = indexOfSelected();
    stampSelection();
    if (api) notify();
  }

  // Keep the cursor near the previous screen position when its row disappears.
  function keepSelection() {
    if (state.selected === null) return;
    const rows = paged();
    if (!rows.length) { state.selected = null; state.selCol = null; selAt = -1; return; }
    if (selAt >= 0 && rows[selAt] && rows[selAt].id === state.selected) return;
    if (rows.some((r) => r.id === state.selected)) return;
    const want = Math.max(0, Math.min(rows.length - 1, selAt));
    // The old slot may now hold a producer row. Choose the closest selectable row.
    const at = standingFrom(rows, want, 1);
    selAt = at === -1 ? standingFrom(rows, want, -1) : at;
    if (selAt === -1) { state.selected = null; state.selCol = null; return; }
    state.selected = rows[selAt].id;
  }

  function indexOfSelected() {
    if (state.selected === null) return -1;
    const rows = paged();
    // Reuse the cached selection index only while it still names the selected row.
    if (selAt >= 0 && rows[selAt] && rows[selAt].id === state.selected) return selAt;
    return rows.findIndex((r) => r.id === state.selected);
  }

  // Update selection classes in place to keep the current window and editor nodes.
  function stampSelection() {
    const trs = tbody.children;
    let k = 0;
    for (let i = 0; i < trs.length; i++) {
      const tr = (trs[i] as HTMLElement);
      if (tr.dataset.id === undefined) continue;      // a spacer, not a row
      const at = win.first + k++, r = win.rows[at];
      stampClasses(tr, rowClasses(r, at));
      const tds = tr.children;
      for (let c = chrome; c < tds.length; c++)
        stampClasses(tds[c], cellSelectionClasses(r.id, c - chrome));
    }
    const ths = headRow.children;
    for (let c = chrome; c < ths.length; c++)
      ths[c].classList.toggle("tv-colsel", c - chrome === state.selCol);
  }


  // Key marks and flags by row ID so both survive updates, sorting, filtering, and paging.

  // Drawing the state is optional. Its stored IDs are independent of presentation.
  function rowState(drawn: () => boolean): RowState {
    const ids: Set<string> = new Set();
    return {
      ids,
      shows(id: string) { return drawn() && ids.has(id); },
      toggle(id: string): boolean {
        const on = !ids.has(id);
        if (on) ids.add(id); else ids.delete(id);
        paintMarks();
        return on;
      },
      drop(id: string) { if (ids.delete(id)) paintMarks(); },
      addAll(rows: Row[]): number {
        const before = ids.size;
        for (const r of rows) ids.add(r.id);
        if (ids.size !== before) paintMarks();
        return ids.size;
      },
      clear() {
        if (!ids.size) return;
        ids.clear();
        paintMarks();
      },
      // Return visible IDs in display order followed by hidden IDs.
      list(): string[] {
        const out = shownRows().filter((r) => ids.has(r.id)).map((r) => r.id);
        const shown = new Set(out);
        for (const id of ids) if (!shown.has(id)) out.push(id);
        return out;
      },
    };
  }

  const markSet = rowState(() => marks);
  const flagSet = rowState(() => flags);

  // Mark the entire current filtered set across pages.
  function markAll(): number {
    return marks ? markSet.addAll(ordered().filter(standing)) : 0;
  }

  function paintMarks() {
    wantSelection = true;
    wantHint = true;
    schedule();
  }

  function selectRow(id: string, col?: number): boolean {
    let rows = paged();
    let i = rows.findIndex((r) => r.id === id);
    if (i === -1 && pageSize && !continuous) {
      const index = ordered().findIndex((row) => row.id === id);
      if (index < 0) return false;
      const target = Math.floor(index / pageSize);
      if (target !== page) { page = target; renderRows(true); }
      rows = paged();
      i = rows.findIndex((r) => r.id === id);
    }
    if (i === -1 || !standing(rows[i])) return false;
    const was = selAt;
    state.selected = id;
    state.selCol = cellCol(col);
    selAt = i;
    paintSelection(was);
    if (api) notify();
    return true;
  }

  function paintSelection(was?: number) {
    wantSelection = true;
    if (flagHelp) wantHint = true;
    if (selAt >= 0) easeToRow(selAt, was === undefined ? selAt : was);
    // Stamp selection immediately so movement does not flicker while the window update waits.
    stampSelection();
    schedule();
  }

  // One frame loop owns scrolling, selection paint, and virtual window updates.

  let frameId = 0;
  let wantWindow = false;      // the scroll moved; re-window if it has to
  let wantSelection = false;   // the selection moved; re-stamp the marks
  let wantHint = false;        // the count moved; rewrite the status line
  let easeAt = 0;              // where the viewport is heading
  let easing = false;
  let aim = { row: -1, down: true, from: 0 };

  function schedule() { if (!frameId) frameId = frame(tick); }

  function tick() {
    frameId = 0;
    if (easing) {
      // Measure in the frame that owns the scroll step so stale geometry cannot stop it early.
      measure();
      const port = scroll.clientHeight || 0;
      if (port) easeAt = aimed(port);
      const step = easeAt - scroll.scrollTop;
      if (Math.abs(step) < SNAP_PX) { scroll.scrollTop = easeAt; easing = false; }
      else {
        const was = scroll.scrollTop;
        scroll.scrollTop = was + step * EASE;
        // Treat a rejected scroll step as arrival because the browser clamps fractional ends.
        if (scroll.scrollTop === was) {
          if (stackedRows()) scroll.scrollTop = easeAt;
          easing = false;
        }
      }
      wantWindow = true;
    }
    // Use repaint for window updates so an open editor survives rebuilt rows.
    if (wantWindow || wantSelection) repaint();
    if (wantSelection) stampSelection();
    if (wantHint) renderHint();
    wantWindow = wantSelection = false;
    if (easing) schedule();
  }

  function aimed(port: number) {
    const element = variableRows() ? tbody.children[aim.row] : null;
    const bounds = element?.getBoundingClientRect();
    const top = bounds ? bounds.top - scroll.getBoundingClientRect().top + scroll.scrollTop - (scroll.clientTop || 0)
                       : geom.head + aim.row * geom.row;
    const foot = top + (bounds ? bounds.height : geom.row);
    let to = aim.from;
    if (aim.down) { if (foot - aim.from > port * 2 / 3) to = foot - port * 2 / 3; }
    else if (top - aim.from < port / 3) to = top - port / 3;
    return Math.max(0, Math.min(maxScroll(port), to));
  }

  // Retarget from the pending destination so repeated keys cannot move the scroll origin.
  function easeToRow(i: number, was: number) {
    const port = scroll.clientHeight || 0;
    if (!port) return;
    const from = easing ? easeAt : scroll.scrollTop;
    aim = { row: i, down: was < 0 || i >= was, from };  // downward, or the first pick
    const to = aimed(port);
    if (to === from && !easing) return;              // the band already holds it
    if (calm) { scroll.scrollTop = to; easing = false; return; }
    easeAt = to;
    easing = true;
  }

  // A narrowed session offers and commits only filtering tokens.
  let narrowing = false;

  // Report each rejected spelling once per session.
  let spoken: Set<string> = new Set();

  function openFilter(how?: {narrow?: boolean}) {
    narrowing = !!(how && how.narrow === true);
    spoken = new Set();
    input.placeholder = narrowing ? NARROW_HINT : WHOLE_HINT;
    if (dock === "overlay") veil.style.display = "";
    // Reveal the docked box before focusing it.
    if (dock === "strip") root.classList.add("tv-typing");
    input.focus();
    if (input.select) input.select();
  }

  function closeFilter() {
    closeAc();
    if (dock === "overlay") veil.style.display = "none";
    input.blur();          // the blur listener un-summons; one owner for the class
  }

  // Discard session refusals when closing the narrowed box.
  function endNarrow() {
    if (definition?.filter?.kind === "match") { narrowing = false; return; }
    if (!narrowing) return;
    const kept = typedQuery();          // the box, less what it refused
    narrowing = false;
    spoken = new Set();
    input.placeholder = WHOLE_HINT;
    if (kept !== input.value.trim()) { input.value = kept; renderNegation(); }
  }

  function clearTyped(): boolean {
    if (!input.value) return false;
    input.value = "";
    renderNegation();
    closeAc();
    deliver();
    return true;
  }

  // Clearing a negated operand keeps the operator so the reader can reuse it.
  function clearNegatedPart() {
    if (!summoned || !input.value.startsWith("-") || input.value === "-")
      return false;
    input.value = "-";
    if (input.setSelectionRange) input.setSelectionRange(1, 1);
    renderNegation();
    return true;
  }

  const filtering = (): boolean => document.activeElement === input;

  // A picker dismisses its editor after clearing the typed text.
  function abandonFilter() {
    clearTyped();
    handOver();
  }

  function handOver() {
    selectFirstVisible();
    closeFilter();
  }

  function cancelEase() { easing = false; }

  function turnTo(to: number, land: "first"|"last"): boolean {
    const pages = pageCount();
    const at = Math.max(0, Math.min(pages - 1, to));
    if (at === page && !continuous) return false;
    const col = state.selCol;
    if (remotePaging()) {
      readSource({
        page: at,
        commit: () => { continuous = false; page = at; },
        land: () => landPage(land, col, false),
      });
      return true;
    }
    continuous = false;
    page = at;
    landPage(land, col);
    return true;
  }

  function landPage(land: "first"|"last", col: number|null, forceRender = true) {
    // A producer can empty the list while continuous scrolling is in flight.
    const rows = paged();
    if (!rows.length) { renderRows(forceRender); return; }
    const first = land === "first";
    scroll.scrollTop = first ? 0 : maxScroll(scroll.clientHeight || 0);
    easing = false;
    selAt = first ? -1 : rows.length;
    renderRows(forceRender);
    selectRow(rows[first ? 0 : rows.length - 1].id, col ?? undefined);
  }

  function selectStep(step: number): boolean {
    let rows = paged();
    if (!rows.length) return false;
    const dir = step < 0 ? -1 : 1;
    const col = state.selCol;
    const at = state.selected === null
      ? -1 : rows.findIndex((r) => r.id === state.selected);
    const from = at === -1 ? (dir > 0 ? 0 : rows.length - 1) : at + dir;
    const next = standingFrom(rows, from, dir);
    if (next !== -1) return selectRow(rows[next].id, col ?? undefined);
    if (remotePaging()) {
      return turnTo(page + dir, dir > 0 ? "first" : "last");
    }
    if (!pageSize || continuous) return false;         // the true end of the set
    if (variableRows()) return turnTo(page + dir, dir > 0 ? "first" : "last");
    goContinuous();
    rows = paged();
    const here = rows.findIndex((r) => r.id === state.selected);
    const across = standingFrom(rows, here + dir, dir);
    if (across === -1) return false;
    return selectRow(rows[across].id, col ?? undefined);
  }

  function selectFirstVisible() {
    const rows = paged();
    if (!rows.length) return;
    if (state.selected !== null && rows.some((r) => r.id === state.selected)) return;
    selectRow(rows[0].id, state.selCol ?? undefined);
  }

  // All sort gestures install their chain through the same redraw path.
  function applyChain(chain: SortKey[]) {
    state.sortKeys = chain;
    page = 0;                          // a different order, read from the top
    continuous = false;
    dropSorted();
    scroll.scrollTop = 0;
    renderArrows();
    renderChips();
    renderRows(true);
  }

  const sameChain = (a: SortKey[], b: SortKey[]) => a.length === b.length
    && a.every((k, i) => k.column === b[i].column && k.ascending === b[i].ascending
                      && !!k.nullsFirst === !!b[i].nullsFirst);

  function sortTo(key: string, ascending: boolean): boolean {
    if (!colByKey(key)) return false;
    stated = [{ column: key, ascending, nullsFirst: false }];
    applyChain(stated);            // a stated order is in force as it is stated
    return true;
  }

  function sortPromote(key: string): boolean {
    const col = colByKey(key);
    if (!col || col.sortable !== true) return false;
    const chain = state.sortKeys, lead = chain[0];
    writeSort(
      lead && lead.column === key
        ? [{ column: key, ascending: !lead.ascending, nullsFirst: lead.nullsFirst }]
            .concat(chain.slice(1))
        : [{ column: key, ascending: true, nullsFirst: false }]
            .concat(chain.filter((k) => k.column !== key)));
    return true;
  }

  // Rewrite the applied sort chips before delivering the query.
  function writeSort(chain: SortKey[]) {
    const keys = queryKeys();
    chips = chips.filter((c) => !parseQuery(c, keys).some((t) => t.key === SORT_KEY));
    if (chain.length) pushChip(sortToken(chain));
    renderChips();
    deliver();
  }

  function dispatch(command: string, row?: Row) {
    if (!row) return;
    if (definition) { setSelected(row.id); widgetDispatch(command); return; }
    if (o.onAction) o.onAction(command, row.id, row);
    root.dispatchEvent(new CustomEvent("tableview-action",
      { detail: { command, id: row.id, row } }));
  }

  function followLink(target: string, row: Row | null) {
    if (o.onLink) { o.onLink(target, row); }
    else if (/^https?:\/\//i.test(target)) window.open(target, "_blank", "noopener");
    root.dispatchEvent(new CustomEvent("tableview-link", { detail: { target, row } }));
  }

  function defaultCommand() {
    const a = actions().find((x) => x.key === "RET") || actions()[0];
    return a && a.command;
  }

  const hit = (e: Event): Element|null => (e.target as Element|null);
  const rowOf = (rows: Row[], tr: HTMLElement) => rows.find((r) => r.id === tr.dataset.id);

  // Convert gutter-adjusted DOM positions to data-column indices in one place.
  function colOf(tr: HTMLElement, td: HTMLElement|null): number|null {
    if (!td) return null;
    const at = Array.prototype.indexOf.call(tr.children, td) - chrome;
    return at < 0 ? null : at;
  }

  const onBox = (target: Element) => markGutter && !!target.closest("td.tv-box");
  const onMarkEdge = (event: MouseEvent, tr: HTMLElement) => {
    const x = event.clientX - tr.getBoundingClientRect().left;
    return marks && !markGutter && x >= 0 && x <= 6;
  };


  scroll.addEventListener("click", (e) => {
    const t = hit(e);
    if (!t) return;
    const a = (t.closest("a.tv-link") as HTMLElement|null);
    if (a) {
      e.preventDefault();
      const tr = (a.closest("tr[data-id]") as HTMLElement|null);
      followLink(a.dataset.target!, (tr && rowOf(state.rows, tr)) || null);
      return;
    }
    const th = (t.closest("th[data-key]") as HTMLElement|null);
    if (th) { sortPromote(String(th.dataset.key)); return; }
    const tr = (t.closest("tr[data-id]") as HTMLElement|null);
    if (!tr) return;
    if (onBox(t) || onMarkEdge(e, tr)) {
      if (tr.dataset.id !== undefined) markSet.toggle(tr.dataset.id);
      notify();
      return;
    }
    setSelected(tr.dataset.id ?? null,
                colOf(tr, (t.closest("td") as HTMLElement|null)));
    if (definition) {
      // Pointer activation requires a target drawn inside the cell. The bare cell only selects.
      const column = state.selCol === null ? null : columns()[state.selCol], td = t.closest("td");
      if (column?.activate && "action" in column.activate && td && t !== td) { e.preventDefault(); widgetDispatch("activate"); }
    } else if (t.closest(".tv-doctor")) {
      e.preventDefault(); dispatch("headline-history", rowOf(state.rows, tr));
    }
  });

  // The renderer hosts the editor and emits the proposed value. The producer owns the data write.
  type EditorField = HTMLElement & Partial<Pick<HTMLInputElement,
    "value" | "type" | "checked" | "readOnly" | "selectionStart" | "selectionEnd" | "setSelectionRange" | "select">>;
  type CellEdit = {
    cell: HTMLTableCellElement;
    id: string | null;
    col: number;
    kind: CellEditKind;
    input: EditorField;
    raw: string;
    token: number;
    contract?: TableViewColumnEditor;
    basis?: unknown;
    row?: Row;
    custom?: TableViewCustomEditor;
    cleanup?: void | (() => void);
  };
  let cellEdit: CellEdit | null = null;
  // Keep the same edit token on repaint and advance it on a fresh open.
  let cellToken = 0;
  const columnEditable = (col: number, id: string | null = null) => {
    const c = columns()[col];
    if (!definition) return !!(c && c.editable);
    if (controller) return controller.canEdit(id, c?.key || "");
    if (!c?.editor) return false;
    const row = state.rows.find(candidate => candidate.id === id);
    return !!row && (!c.editor.when || c.editor.when(cellContext(row, c)));
  };
  const cellRaw = (id: string | null, col: number) => {
    const r = state.rows.find((x) => x.id === id), c = columns()[col];
    return r && c ? String((r.cells || {})[c.key] ?? "") : "";
  };
  function closeCellEditor() {
    if (!cellEdit) return;
    const closing = cellEdit;
    const restoreFocus = closing.input.contains(document.activeElement);
    cellEdit = null;
    controller?.editorClosed();
    if (closing.cleanup) closing.cleanup();
    if (closing.custom?.destroy) closing.custom.destroy();
    renderRows(true);
    renderHead();
    if (restoreFocus && definition && activeWidget()) root.focus();
  }
  function commitCellEditor() {
    if (!cellEdit) return;
    if (definition) { commitWidgetEdit(); return; }
    const { id, col, kind, input } = cellEdit;
    const value = input.value!;
    closeCellEditor();
    if (o.onEdit) o.onEdit(id, col, value, kind);
    root.dispatchEvent(new CustomEvent("tableview-edit",
      { detail: { id, col, value, kind } }));
  }
  // Close any existing editor before looking up the new cell because closing redraws the table.
  function openCellEditor(cell: HTMLTableCellElement | undefined, id: string | null, col: number, kind: CellEdit["kind"], raw: string, sel?: [number, number]|null, keep?: {raw: string, token: number}|null) {
    if (!cell) return false;
    const input = document.createElement("input");
    input.className = "tv-cell-edit";
    const column = columns()[col];
    const checkbox = kind === "cell" && column && column.checkbox;
    const declaredEditor = kind === "header" ? column?.headerEditor : column?.editor;
    input.type = checkbox ? "checkbox" : declaredEditor?.kind === "secret" || column && column.secret ? "password" : "text";
    if (checkbox) {
      if (checkbox.appearance === "switch") {
        input.classList.add("tv-cell-switch");
        input.setAttribute("role", "switch");
      }
      input.checked = raw === checkbox.checked;
      input.setAttribute("aria-label", column.header || column.key);
      input.addEventListener("change", () => {
        input.value = input.checked ? checkbox.checked : checkbox.unchecked;
      });
    }
    if (column && column.secret) input.autocomplete = "off";
    input.value = raw;
    cell.innerHTML = "";
    cell.appendChild(input);
    const open = keep || { raw, token: ++cellToken };
    cellEdit = { cell, id, col, kind, input, raw: open.raw, token: open.token };
    if (definition) {
      const context = cellContext(state.rows.find(row => row.id === id) || {id: "", cells: {}}, column);
      const editor = kind === "header" ? column.headerEditor : column.editor;
      const edit = cellEdit;
      edit.contract = editor;
      edit.basis = undefined;
      edit.row = context.row;
      if (editor?.kind === "custom" && editor.mount) {
        const custom = editor.mount(cell, context);
        cell.replaceChildren(custom.element);
        edit.custom = custom; edit.input = custom.element;
      } else if (editor?.bind) edit.cleanup = editor.bind(input, context);
    }
    if (definition) controller?.editorOpened();
    if (!cellEdit) return false;
    const opened = cellEdit;
    const field = opened.input;
    if (!definition || activeWidget()) {
      if (opened.custom?.focus) opened.custom.focus(); else field.focus();
    }
    if (!checkbox) {
      if (sel && field.setSelectionRange) field.setSelectionRange(sel[0], sel[1]);
      else if (field.select) field.select();
    }
    field.addEventListener("beforeinput", e => { if (field.dataset.tvPending === "true") e.preventDefault(); });
    // A new keystroke clears the previous refusal in both the row and its model.
    field.addEventListener("input", () => {
      const tr = field.closest("tr.tv-producer.tv-refused");
      const row = tr && state.rows.find(candidate => candidate.producer && candidate.id === tr.getAttribute("data-id"));
      if (row) { row.refused = ""; tr.classList.remove("tv-refused"); }
    });
    field.addEventListener("click", e => { if (field.dataset.tvPending === "true" && field.type === "checkbox") e.preventDefault(); });
    field.addEventListener("keydown", (e) => {
      // Stop propagation so a host keymap cannot act on keys typed in the editor.
      e.stopPropagation();
      if (e.defaultPrevented) return;
      if (field.dataset.tvPending === "true" && (e.key === " " || e.key === "Tab")) { e.preventDefault(); return; }
      // Offer editor keys to the producer before reading widget commands.
      if (o.onCellKey && cellEdit && o.onCellKey(e, openCell())) return;
      if (definition && editorKey(e)) return;
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); commitCellEditor(); }
      else if (e.key === "Escape") { e.preventDefault(); closeCellEditor(); }
    });
    return true;
  }
  const openCell = (): OpenCell => ({
    id: cellEdit!.id, col: cellEdit!.col, key: keyOf(cellEdit!.col),
    value: readEditorValue(), raw: cellEdit!.raw, token: cellEdit!.token });
  function readEditorValue() {
    const editing = cellEdit;
    return editing?.custom ? editing.custom.value() : editing?.input.value || "";
  }
  const keyOf = (col: number) => { const c = columns()[col]; return c ? c.key : ""; };
  // Producer drafts opt in to editing independently of their column.
  const producerRow = (id: string | null) =>
    !standing(state.rows.find((r) => r.id === id) || {});
  function editCell(id: string | null, col: number, sel?: [number, number]|null, raw?: string|null, keep?: {raw: string, token: number}|null) {
    if (definition ? !columnEditable(col, id) : !producerRow(id) && !columnEditable(col)) return false;
    closeCellEditor();
    const tr =
      ([...tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]")]
        .find((x) => (x as HTMLElement).dataset.id === id) || null as HTMLElement|null);
    if (!tr) return false;
    const td = [...tr.querySelectorAll<HTMLTableCellElement>("td:not(.tv-box)")][col];
    return openCellEditor(td, id, col, "cell",
                          raw == null ? cellRaw(id, col) : raw, sel, keep);
  }
  const getEditing = () =>
    (cellEdit && cellEdit.kind === "cell"
      ? { id: cellEdit.id, col: cellEdit.col, key: keyOf(cellEdit.col), value: readEditorValue() } : null);

  function cellRect(id: string, col: number) {
    const tr =
      ([...tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]")]
        .find((x) => (x as HTMLElement).dataset.id === id) || null);
    const td = tr && [...tr.querySelectorAll<HTMLTableCellElement>("td:not(.tv-box)")][col];
    return td ? td.getBoundingClientRect() : null;
  }

  // Keep typed content, caret, and the original editor token when a repaint replaces its cell.
  function holdEditor(): {id: string, col: number, value: string, raw: string, token: number, sel: [number, number]}|null {
    const at = getEditing();
    if (!at || at.id === null) return null;
    const { input, raw, token } = cellEdit!;
    return { id: at.id, col: at.col, value: readEditorValue(), raw, token,
             sel: [input.selectionStart ?? readEditorValue().length,
                   input.selectionEnd ?? readEditorValue().length] };
  }
  // Restore the caret on repaint. Selecting all would swallow the next keystroke.
  function resumeEditor(held: {id: string, col: number, value: string, raw: string, token: number, sel: [number, number]}|null) {
    if (held && !cellEdit) editCell(held.id, held.col, held.sel, held.value, held);
  }
  function repaint(force?: boolean) {
    const held = holdEditor();
    renderRows(force);
    resumeEditor(held);
  }
  function editHeader(col: number) {
    if (definition ? !columns()[col]?.headerEditor : !columnEditable(col)) return false;
    closeCellEditor();
    const th = [...headRow.querySelectorAll<HTMLTableCellElement>("th[data-key]")][col];
    const c = columns()[col];
    // Trim a blank header's placeholder space before opening the editor.
    return openCellEditor(th, null, col, "header", c ? String(c.header || "").trim() : "");
  }
  scroll.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains("tv-cell-checkbox")) return;
    const tr = input.closest<HTMLTableRowElement>("tr[data-id]"), td = input.closest("td");
    if (!tr || !td) return;
    const id = tr.getAttribute("data-id"), col = colOf(tr, td), box = columns()[col!]?.checkbox;
    if (!box) return;
    const value = input.checked ? box.checked : box.unchecked;
    if (definition) {
      const producer = !!state.rows.find(row => row.id === id)?.producer;
      if (cellEdit && !(producer && cellEdit.id === id && controller?.moveDraft(columns()[col!].key))) {
        input.checked = cellRaw(id, col!) === box.checked;
        api.setFooterStatus("finish or cancel the current edit first");
        return;
      }
      if (!cellEdit) editCell(id, col!);
      if (!cellEdit) return;
      cellEdit.input.value = value; cellEdit.input.checked = value === box.checked;
      // A draft switch remains open for editing. A data-row switch commits immediately.
      if (producer) cellEdit.input.focus(); else commitWidgetEdit();
      return;
    }
    commitCellEditor();
    if (o.onEdit) o.onEdit(id, col!, value, "cell");
    root.dispatchEvent(new CustomEvent("tableview-edit", {detail: {id, col, value, kind: "cell"}}));
    editCell(id, col!, null, value);
  });
  // Header edits are explicit so a double-click cannot interfere with sort or column selection.
  scroll.addEventListener("dblclick", (e) => {
    const t = hit(e);
    if (!t) return;
    const tr = (t.closest("tr[data-id]") as HTMLElement|null);
    const td = (t.closest("td") as HTMLElement|null);
    if (tr && td && tr.dataset.id !== undefined
        && editCell(tr.dataset.id, colOf(tr, td)!)) e.stopImmediatePropagation();
  });

  let pressAt = 0, pressX = 0, pressY = 0, pressRan = false;
  let pressOn: string|null = null;

  function cancelPress() {
    if (pressAt) { clearTimeout(pressAt); pressAt = 0; }
    pressOn = null;
  }

  scroll.addEventListener("touchstart", (e) => {
    const t = hit(e);
    const tr = t && (t.closest("tr[data-id]") as HTMLElement|null);
    const touch = e.touches && e.touches[0];
    if (!tr || !touch) return;
    // Let gutter taps complete normally so long-press suppression cannot swallow the checkbox click.
    if (onBox(t) || (t && t.closest(".tv-doctor"))) return;
    // Long-press activation follows the same producer-row restriction as cursor navigation.
    if (!standing(rowOf(state.rows, tr) || {})) return;
    cancelPress();
    pressRan = false;
    pressOn = tr.dataset.id ?? null;
    pressX = touch.clientX;
    pressY = touch.clientY;
    const at = colOf(tr, (t.closest("td") as HTMLElement|null));
    pressAt = setTimeout(() => {
      pressAt = 0;
      if (pressOn === null) return;
      pressRan = true;
      setSelected(pressOn, at);
      if (definition) widgetDispatch("activate");
      else { const cmd = defaultCommand(); if (cmd) dispatch(cmd, state.rows.find((r) => r.id === pressOn)); }
    }, LONG_PRESS);
  });

  scroll.addEventListener("touchmove", (e) => {
    const touch = e.touches && e.touches[0];
    if (!touch || pressOn === null) return;
    if (Math.abs(touch.clientX - pressX) > PRESS_SLOP
     || Math.abs(touch.clientY - pressY) > PRESS_SLOP) cancelPress();
  });

  scroll.addEventListener("touchend", (e) => {
    if (pressRan) { e.preventDefault(); pressRan = false; }
    cancelPress();
  });
  scroll.addEventListener("touchcancel", cancelPress);

  scroll.addEventListener("dblclick", (e) => {
    const t = hit(e);
    if (!definition && t && t.closest(".tv-doctor")) { e.preventDefault(); return; }
    const tr = t && (t.closest("tr[data-id]") as HTMLElement|null);
    if (!tr) return;
    const r = rowOf(state.rows, tr);
    if (!r || !standing(r)) return;
    if (definition) {
      const col = colOf(tr, t.closest("td"));
      if (columns()[col!]?.activate && "action" in columns()[col!].activate!) { e.preventDefault(); return; }
      setSelected(r.id, col); widgetDispatch("activate");
    } else { const cmd = defaultCommand(); if (cmd) dispatch(cmd, r); }
  });

  scroll.addEventListener("scroll", () => { wantWindow = true; cancelPress(); schedule(); });
  for (const how of ["wheel", "touchmove", "pointerdown", "keydown"])
    scroll.addEventListener(how, cancelEase);


  let chips: string[] = [];

  // The narrowed box keeps multiword input as one substring phrase.
  function phraseQuery(value: string): string|null {
    const text = value.trim();
    if (!narrowing || !/[ \t\n]/.test(value) || text.indexOf('"') !== -1)
      return null;
    const toks = parseQuery(text, queryKeys());
    if (!toks.length || toks.some((t) => t.key !== null || t.negated
                                         || t.added || t.quoted
                                         || producerTerm(t)))
      return null;
    return `${SUBSTRING_KEY}:"${text}"`;
  }

  let crumbs: Crumb[] = [];

  // Exclude refused shaping tokens before delivering a narrowed query, even while the text remains in the box.
  function typedQuery(): string {
    const v = input.value;
    if (!narrowing || !v.trim()) return v.trim();
    const phrase = phraseQuery(v);
    if (phrase !== null) return phrase;
    const kept: string[] = [];
    for (const t of parseQuery(v, queryKeys()))
      if (!shapesView(t.key)) kept.push(v.slice(t.start, t.end));
    return kept.join(" ");
  }

  function effectiveQuery() {
    const typed = typedQuery();
    if (!chips.length) return typed;
    const front = chips.join(" ");
    return typed ? front + " " + typed : front;
  }

  function crumbOf(c: unknown) {
    return c && typeof c === "object"
      ? { label: String((c as {label?: unknown}).label ?? ""), query: String((c as {query?: unknown}).query ?? "") } : null;
  }

  // Chip aliases affect presentation only. Delivery uses the unmodified query.
  function chipText(tok: string) {
    if (chipLabel) {
      const alias = chipLabel(tok);
      if (typeof alias === "string" && alias) return alias;
    }
    return spelled(tok);
  }

  // Render a negation label without changing its source token.
  function chipFace(tok: string) {
    const text = chipText(tok), t = asToken(tok);
    if (!t || !t.negated)
      return `<span class="tv-chip-body">${esc(text)}</span>`;
    const body = text.startsWith("-") ? text.slice(1) : text;
    return `<span class="tv-chip-neg">NOT</span>`
         + `<span class="tv-chip-body">${esc(body)}</span>`;
  }

  function spelled(tok: string): string {
    const t = asToken(tok);
    if (!t || t.key !== null || !t.value || producerTerm(t)) return tok;
    const value = /[\s&"]/.test(t.value) ? `"${t.value}"` : t.value;
    return `${signMark(t)}${SUBSTRING_KEY}:${value}`;
  }

  function crumbStrip(): string[] {
    if (crumbs.length <= CRUMB_MAX) return crumbs.map((c) => c.label);
    const kept = crumbs.slice(crumbs.length - (CRUMB_MAX - 1));
    return ["… +" + (crumbs.length - kept.length)].concat(kept.map((c) => c.label));
  }

  function renderChips() {
    let html = "";
    for (const text of crumbStrip())
      html += `<span class="tv-chip tv-chip-muted">${esc(text)}</span>`;
    for (let i = 0; i < chips.length; i++)
      html += `<span class="tv-chip${chipClassOf(chips[i])}"`
            + ` data-i="${i}" data-token="${esc(chips[i])}" title="remove">`
            + chipFace(chips[i])
            + `<i class="tv-chip-x">×</i></span>`;
    if (onPin && dock !== "strip")
      html += `<span class="tv-pin${pinned ? " tv-pinned" : ""}" title="${
          pinned ? "this view is the default" : "pin this view as the default"}">📌</span>`;
    chipsEl.innerHTML = html;
    chipsEl.style.display = (crumbs.length || chips.length
                             || (onPin && dock !== "strip")) ? "" : "none";
    if (dock === "strip" && onPin) {
      pinEl.className = `tv-pin${pinned ? " tv-pinned" : ""}`;
      pinEl.title = pinned ? "this view is the default" : "pin this view as the default";
      pinEl.textContent = "📌";
    }
  }

  const asToken = (tok: string): Token|undefined => parseQuery(tok, queryKeys())[0];

  function ordersRows(tok: string): boolean {
    const t = asToken(tok);
    if (!t || t.key !== SORT_KEY) return false;
    return sortSegments(t).some((s) => s.toLowerCase() === NONE_META
                                    || !!sortKeyOf(s, namesColumn));
  }

  // Unknown producer column names still count as column selections.
  function showsColumns(tok: string): boolean {
    const t = asToken(tok);
    if (!t || t.key !== COLUMNS_KEY || t.negated || t.added) return false;
    return t.value.split(",").some((n) => n !== "");
  }

  function namesView(tok: string): boolean {
    const t = asToken(tok);
    return !!t && t.key === VIEW_KEY && !t.negated && !t.added
      && savedViews().some(view => view.name.toLowerCase() === t.value.toLowerCase());
  }

  const chipClassOf = (tok: string): string =>
    (asToken(tok)?.negated ? " tv-chip-negated" : "")
    + (ordersRows(tok) ? " tv-chip-sort"
      : showsColumns(tok) ? " tv-chip-cols" : namesView(tok) ? " tv-chip-view" : "");

  function sortChip(q: string): string {
    const chain = sortsIn(q, queryKeys(), namesColumn);
    return chain && chain.length ? sortToken(chain) : `${SORT_KEY}:${NONE_META}`;
  }

  function pushChip(tok: string) {
    if (ordersRows(tok)) {
      const at = chips.findIndex(ordersRows);
      const folded = sortChip(at === -1 ? tok : chips[at] + " " + tok);
      if (at === -1) chips.push(folded); else chips[at] = folded;
      return;
    }
    if (!chips.some((c) => c === tok)) chips.push(tok);
  }

  // Match sign twins by meaning so different spellings can cancel.
  function twinAt(tok: Token): number {
    if (tok.negated === tok.added) return -1;      // unsigned: no twin to find
    return chips.findIndex((c) => {
      const ts = parseQuery(c, queryKeys());
      if (ts.length !== 1) return false;
      const t = ts[0];
      return t.negated === tok.added && t.added === tok.negated
          && t.key === tok.key && t.value === tok.value;
    });
  }

  function commitChip(text: string, tok: Token) {
    const at = twinAt(tok);
    if (at === -1) pushChip(text); else chips.splice(at, 1);
  }

  // The caller keeps rejected text in the box. Report each spelling once.
  function refuse(text: string) {
    if (spoken.has(text)) return;
    spoken.add(text);
    if (onRefused) onRefused(text);
  }

  // A trailing unfinished token stays in the input unless the reader explicitly commits it.
  function chipUp(all?: boolean): boolean {
    const v = input.value;
    const phrase = all ? phraseQuery(v) : null;
    if (phrase !== null) {
      commitChip(phrase, parseQuery(phrase, queryKeys())[0]);
      input.value = "";
      renderNegation();
      renderChips();
      return true;
    }
    const toks = parseQuery(v, queryKeys());
    if (!toks.length) return false;
    const last = toks[toks.length - 1];
    const keep = !all && last.end === v.length ? last : null;
    const left: string[] = [];
    let moved = false;
    // Commit in source order so successive opposing tokens can cancel within one input.
    for (const t of toks) {
      if (t === keep) continue;
      const text = v.slice(t.start, t.end);
      if (narrowing && shapesView(t.key)) { left.push(text); refuse(text); continue; }
      commitChip(text, t);
      moved = true;
    }
    if (!moved) return false;         // nothing finished: the box stands as typed
    if (keep) left.push(v.slice(keep.start));
    input.value = left.join(" ");
    renderNegation();
    if (input.setSelectionRange) input.setSelectionRange(input.value.length, input.value.length);
    renderChips();
    return true;
  }

  // A new query refits widths against its result set.
  function applyFilter() {
    const v = effectiveQuery();
    if (v === state.filter) return;
    state.filter = v;
    dropOrder();                       // `sorted' stands: only the filter moved
    widths = null;
    scroll.scrollTop = 0;
    renderRows(true);
  }

  let lastQuery = "";

  function deliver(onFrame?: boolean) {
    const q = effectiveQuery();
    // Suppress repeat deliveries because input and debounce paths can settle on the same query.
    if (q === lastQuery) return;
    lastQuery = q;
    page = 0;                          // a different question, read from the top
    continuous = false;
    // Install query sorting before notifying the producer.
    const chain = chainFor(q);
    if (!sameChain(chain, state.sortKeys)) applyChain(chain);
    if (o.onFilter) o.onFilter(q);
    else if (onFrame) frame(applyFilter);
    else applyFilter();
    notify();
  }

  function stripLastToken(): boolean {
    if (input.value.trim()) {
      input.value = "";
      renderNegation();
      if (debounce) { clearTimeout(debounce); debounce = 0; }
      closeAc();
      deliver();
      return true;
    }
    if (!chips.length) return false;
    dropChip(chips.length - 1);
    return true;
  }

  function clearQuery(): boolean {
    const hadQuery = !!input.value || !!chips.length || !!lastQuery;
    if (debounce) { clearTimeout(debounce); debounce = 0; }
    input.value = "";
    chips.length = 0;
    closeAc();
    renderNegation();
    renderChips();
    if (definition?.filter?.kind === "match" && hadQuery) controller?.filterInput("");
    else deliver();
    return hadQuery;
  }

  let debounce = 0;
  // Style the leading negation without changing the editable text.
  function renderNegation() {
    const on = input.value.startsWith("-");
    filterWrap.classList.toggle("tv-negating", on);
    input.setAttribute("aria-label", on ? "Negated filter" : "Filter");
  }
  // Respect token boundaries and quoted text when rewriting a typed negation word.
  function normalizeWordNegation() {
    const start = input.selectionStart, end = input.selectionEnd;
    if (start === null || end === null || start !== end) return false;
    const before = input.value.slice(0, start);
    if (!/(^|\s)not$/i.test(before)) return false;
    input.value = before.slice(0, -3) + "-" + input.value.slice(end);
    const caret = start - 2;
    if (input.setSelectionRange) input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  // A summoned box delivers on commit only.
  function armFilter() {
    if (summoned) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = 0;
      deliver(true);
    }, DEBOUNCE);
  }
  input.addEventListener("input", () => {
    renderNegation();
    if (o.onFilterInput) o.onFilterInput(input.value);
    armFilter();
    openAc();
  });

  // See ../../docs/web-renderer.org for renderer-local suggestion order.

  const AC_MAX = 12;          // suggestions offered at once
  const TITLE_MAX = 5;        // whole titles offered
  const TITLE_MIN = 2;        // ... and only past this much typing
  const DOMAIN_MAX = 200;     // distinct values kept before the prefix narrows them

  type Suggestion = {text: string, count: number, full: boolean, dim: boolean, show?: string, aside?: string, viewToken?: string};
  let ac: {stage: string, tok: Token, items: Suggestion[]}|null = null;
  let acAt = 0;

  function domainOf(col: Column): {list: string[], counts: Map<string, number>} {
    let d = domains.get(col.key);
    if (!d) {
      const i = columns().indexOf(col);
      if (i === multiColumn()) {
        const v = tagVocab();
        const counts = new Map<string, number>();
        for (const tag of v.list) counts.set(tag, (v.ids.get(tag) || new Set<string>()).size);
        d = { list: declaredMetas(col).concat(v.list), counts };
        domains.set(col.key, d);
        return d;
      }
      const fixed = domainValues(col);
      const counts = new Map<string, number>();
      const found: string[] = [];
      for (const r of state.rows) {
        if (!standing(r)) continue;   // a producer's own row lends no value
        const lower = rowText(r).cells[i];
        if (!lower) continue;
        const n = counts.get(lower);
        if (n !== undefined) { counts.set(lower, n + 1); continue; }
        counts.set(lower, 1);
        if (!fixed && found.length < DOMAIN_MAX) found.push(displayText((r.cells || {})[col.key]));
      }
      d = { list: fixed || found.sort(), counts };
      domains.set(col.key, d);
    }
    return d;
  }

  function tokenAtCaret(): Token|null {
    const v = input.value;
    const caret = typeof input.selectionStart === "number" ? input.selectionStart : v.length;
    for (const t of parseQuery(v, queryKeys()))
      if (caret >= t.start && caret <= t.end) return t;
    return null;
  }

  function stageAt(): {stage: string, tok: Token, col: Column|null, prefix: string}|null {
    const phrase = phraseQuery(input.value);
    if (phrase !== null) {
      const value = input.value.trim(), start = input.value.indexOf(value);
      const tok = { negated: false, added: false, key: null, value,
                    quoted: false, start, end: start + value.length, sep: -1 };
      return { stage: "key", tok, col: null, prefix: value };
    }
    const t = tokenAtCaret();
    if (!t || t.quoted) return null;
    if (t.key !== null) {
      // Suppress completion for shaping keys that a narrowed box would refuse at commit.
      if (narrowing && shapesView(t.key)) return null;
      if (t.key === SORT_KEY) {
        const v = t.value.toLowerCase(), arrow = v.lastIndexOf(SORT_ARROW);
        return { stage: "sort", tok: t, col: null,
                 prefix: arrow === -1 ? v : v.slice(arrow + SORT_ARROW.length) };
      }
      if (t.key === COLUMNS_KEY) {
        const v = t.value.toLowerCase(), comma = v.lastIndexOf(",");
        return { stage: "columns", tok: t, col: null,
                 prefix: comma === -1 ? v : v.slice(comma + 1) };
      }
      if (t.key === VIEW_KEY)
        return { stage: "view", tok: t, col: null, prefix: t.value.toLowerCase() };
      const col = colByKey(t.key);
      if (!col) return null;
      // Date operator heads open a value stage instead of completing the token.
      const onDate = dateColumn(columns().indexOf(col));
      return { stage: onDate ? "date" : "value", tok: t, col,
               prefix: t.value.slice(t.value.lastIndexOf(ALT) + 1) };
    }
    if ((!t.value && !t.negated && !t.added) || splitAt(t.value) !== -1) return null;
    return { stage: "key", tok: t, col: null, prefix: t.value };
  }

  // Exclude the token under the caret when hiding alternatives already carried on the axis.
  function axisCarries(key: string, tok: Token): Set<string> {
    const keys = queryKeys();
    const out = new Set<string>();
    const take = (q: string, skip: number) => {
      for (const t of parseQuery(q, keys)) {
        if (t.key !== key || t.start === skip) continue;
        for (const alt of alternatives(t.value)) out.add(meant(alt.toLowerCase()));
      }
    };
    take(chips.join(" "), -1);
    take(input.value, tok.start);
    return out;
  }

  function suggestFor(st: NonNullable<ReturnType<typeof stageAt>>): Suggestion[] {
    const p = st.prefix.toLowerCase();
    const viewStage = st.stage === "view";
    const out: Suggestion[] = [];
    if ((viewStage || st.stage === "key") && !narrowing && !st.tok.negated && !st.tok.added) {
      for (const {name, query} of savedViews()) {
        if (!name || !name.toLowerCase().startsWith(p)) continue;
        const viewToken = VIEW_KEY + ":" + fieldValue(name);
        out.push({ text: viewStage ? name : viewToken, viewToken,
                   count: -1, full: true, dim: false, aside: query });
        if (out.length === AC_MAX) return out;
      }
    }
    if (viewStage) return out;
    if (st.stage === "sort") {
      const at = p.indexOf(":");
      const wantCol = at === -1 ? p : p.slice(0, at);
      const wantDir = at === -1 ? null : p.slice(at + 1);
      const chained = sortSegments(st.tok).slice(0, -1)
        .map((s) => s.split(":")[0].toLowerCase());
      const offer = (text: string, dim?: boolean) =>
        out.push({ text, count: -1, full: true, dim: !!dim });
      if (!p && !chained.length && state.sortKeys.length)
        out.push({ text: sortToken(state.sortKeys).slice(SORT_KEY.length + 1),
                   count: -1, full: false, dim: false });
      for (const c of columns()) {
        if (out.length >= AC_MAX) break;
        if (c.sortable !== true) continue;
        const key = String(c.key), lower = key.toLowerCase();
        if (chained.indexOf(lower) !== -1) continue;
        if (wantDir === null) {
          if (!lower.startsWith(wantCol)) continue;
          offer(key);
          if (lower === wantCol) offer(key + ":desc");
        } else if (lower === wantCol) {
          for (const d of ["asc", "desc"]) if (d.startsWith(wantDir)) offer(key + ":" + d);
        }
      }
      if (wantDir === null && !chained.length && opensWith(NONE_META, wantCol))
        offer(NONE_META, true);
      return out.slice(0, AC_MAX);
    }
    if (st.stage === "columns") {
      const taken = st.tok.value.toLowerCase().split(",").slice(0, -1)
        .filter((n) => n !== "");
      for (const c of columns()) {
        if (out.length >= AC_MAX) break;
        const key = String(c.key), lower = key.toLowerCase();
        if (taken.indexOf(lower) !== -1) continue;
        if (!lower.startsWith(p)) continue;
        out.push({ text: key, count: -1, full: true, dim: false });
      }
      return out.slice(0, AC_MAX);
    }
    if (!st.col) {
      const viewsOffered = out.length > 0;
      const terms = producerTerms.filter(term => term.toLowerCase().startsWith(p)).slice(0, AC_MAX - out.length);
      for (const term of terms)
        out.push({text: term, count: -1, full: true, dim: false, aside: "filter"});
      const hits: {text: string; count: number; whole: boolean; dim: boolean}[] = [];
      for (const c of columns()) {
        if (!domainValues(c) && columns().indexOf(c) !== multiColumn()) continue;
        const dom = domainOf(c);
        for (const v of dom.list) {
          const lower = String(v).toLowerCase();
          if (!opensWith(lower, p)) continue;
          const meta = META.test(String(v));
          hits.push({ text: c.key + ":" + fieldValue(String(v)),
                      count: meta ? -1 : dom.counts.get(lower) || 0,
                      whole: spells(lower, p), dim: meta });
        }
      }
      hits.sort((a, b) => (b.whole ? 1 : 0) - (a.whole ? 1 : 0)
                       || b.count - a.count
                       || (a.text < b.text ? -1 : 1));
      const exact = hits.length > 0 && hits[0].whole;
      if (exact) {
        const top = hits.shift()!;
        out.push({ text: top.text, count: top.count, full: true, dim: top.dim });
      }
      const keys = offeredKeys();
      const opens = keys.filter((k) => k.toLowerCase().startsWith(p));
      for (const k of opens.filter((k) => k.toLowerCase() === p)
                           .concat(opens.filter((k) => k.toLowerCase() !== p))) {
        out.push({ text: k + ":", count: -1, full: false, dim: false });
        if (out.length === AC_MAX) break;
      }
      for (const hit of hits) {
        if (out.length === AC_MAX) break;
        out.push({ text: hit.text, count: hit.count, full: true, dim: hit.dim });
      }
      if (p.length >= TITLE_MIN) {
        const opensT: {lower: string; cell: Cell | undefined}[] = [], holds: typeof opensT = [];
        for (const t of titleIndex().titles) {
          if (t.lower.indexOf(p) === -1) continue;
          if (t.lower === p) continue;          // spelled already; the literal has it
          if (t.lower.indexOf('"') !== -1) continue;
          (t.lower.startsWith(p) ? opensT : holds).push(t);
        }
        for (const t of opensT.concat(holds).slice(0, TITLE_MAX)) {
          if (out.length === AC_MAX) break;
          const show = displayText(t.cell);
          out.push({ text: `"${show}"`, show, aside: "title",
                     count: -1, full: true, dim: false });
        }
      }
      const spelled = viewsOffered || terms.length > 0 || exact || keys.some((k) => k.toLowerCase() === p);
      out.splice(spelled ? 1 : 0, 0, literalOffer(st.prefix));
      if (out.length > AC_MAX) out.pop();
      return out;
    }
    const dom = domainOf(st.col);
    const onDate = dateColumn(columns().indexOf(st.col));
    // Normalize the quoted date spelling before measuring its operator head.
    const pd = onDate ? compacted(p) : p;
    const dv = onDate ? dateValue(pd) : null;
    const head = dv === null ? "" : dv.op === RANGE ? dv.lo + RANGE : dv.op;
    const p2 = pd.slice(head.length);
    const listed = onDate ? dom.list.concat(DAY_WORD_LIST) : dom.list;
    const domain = head || listed.indexOf(EMPTY_META) !== -1
      ? listed : listed.concat([EMPTY_META]);
    // An added alternative already present on its axis cannot widen the result.
    const carried = st.tok.added ? axisCarries(st.tok.key!, st.tok) : null;
    let whole: {text: string, count: number, full: boolean, dim: boolean}|null = null;
    for (const v of domain) {
      if (whole && out.length >= AC_MAX) break;
      const lower = String(v).toLowerCase(), raw = head + String(v), text = fieldValue(raw);
      if (carried && carried.has(meant(raw.toLowerCase()))) continue;
      if (!opensWith(lower, p2)) continue;
      // Counts belong to literal domain values. A comparison can match a different set of rows.
      const meta = reserved(String(v), onDate);
      const item = { text, count: meta || head ? -1 : dom.counts.get(lower) || 0,
                     full: true, dim: meta };
      if (spells(lower, p2)) { whole = item; continue; }
      if (out.length < AC_MAX) out.push(item);
    }
    // Comparison heads stay below completed values and keep the token open.
    if (onDate)
      for (const op of CMPS.filter((c) => c !== pd && c.startsWith(pd))) {
        if (out.length >= AC_MAX) break;
        out.push({ text: op, count: -1, full: false, dim: true });
      }
    // Offer shift signs for complete bases and units only after a typed count.
    if (onDate) {
      const stem = shiftBase(p2);
      if (stem)
        for (const sign of SHIFT_SIGNS) {
          if (out.length >= AC_MAX) break;
          out.push({ text: head + stem + sign, count: -1, full: false, dim: true });
        }
      const hs = AC_SHIFT.exec(p2);
      const typed = hs ? shiftBase(p2.slice(0, hs.index)) : null;
      if (hs && typed !== null)
        for (const u of UNITS) {
          if (out.length >= AC_MAX) break;
          out.push({ text: head + typed + hs[1] + hs[2] + u,
                     count: -1, full: true, dim: true });
        }
    }
    if (whole) {
      out.unshift(whole);
      if (out.length > AC_MAX) out.pop();
    }
    return out;
  }

  const fieldValue = (text: string): string => /[\s&]/.test(text) ? `"${text}"` : text;

  function literalOffer(text: string) {
    const value = /[\s:&"]/.test(text) ? `"${text}"` : text;
    const tok = `${SUBSTRING_KEY}:${value}`;
    return { text: tok, show: tok, aside: "text search",
             count: -1, full: true, dim: false };
  }

  // Cache distinct raw title cells and expand links only for the few suggestions rendered.
  let wordIndex: {titles: {lower: string, cell: Cell|undefined}[]}|null = null;

  function titleIndex() {
    if (wordIndex) return wordIndex;
    const at = titleColumn();
    const titles: {lower: string, cell: Cell|undefined}[] = [];
    const seen = new Set<string>();
    const titleKey = at === -1 ? "" : columns()[at].key;
    if (at !== -1)
      for (const r of state.rows) {
        const lower = rowText(r).cells[at];
        if (!lower || seen.has(lower)) continue;
        seen.add(lower);
        titles.push({ lower, cell: (r.cells || {})[titleKey] });
      }
    wordIndex = { titles };
    return wordIndex;
  }

  function closeAc() {
    if (!ac) return;
    ac = null;
    acEl.innerHTML = "";
    acEl.style.display = "none";
  }

  function renderAc() {
    if (!ac) return;
    let html = "";
    for (let i = 0; i < ac.items.length; i++) {
      const it = ac.items[i];
      const label = esc(it.show === undefined ? it.text : it.show);
      html += `<div class="tv-ac-item${it.dim ? " tv-ac-dim" : ""}`
            + `${i === acAt ? " tv-ac-on" : ""}" data-i="${i}">`
            + `<span class="tv-ac-label">${label}</span>`
            + (it.aside ? `<span class="tv-ac-aside">${esc(it.aside)}</span>`
                        : it.count < 0 ? "" : `<span class="tv-ac-n">${it.count}</span>`)
            + `</div>`;
    }
    if (swallowsCtrlN())
      html += `<div class="tv-ac-note">C-n/C-p need Firefox/webview`
            + ` — arrows/Tab work everywhere</div>`;
    acEl.innerHTML = html;
    acEl.style.display = "";
  }

  function openAc() {
    const st = stageAt();
    if (!st) { closeAc(); return; }
    const items = suggestFor(st);
    if (!items.length) { closeAc(); return; }
    ac = { stage: st.stage, tok: st.tok, items };
    acAt = 0;
    renderAc();
  }

  function moveAc(step: number) {
    if (!ac) return;
    const n = ac.items.length;
    acAt = (acAt + step + n) % n;
    renderAc();
  }

  function acceptAc(item: Suggestion) {
    if (!ac) return;
    if (item.viewToken) {
      if (debounce) { clearTimeout(debounce); debounce = 0; }
      chips = [item.viewToken];
      input.value = "";
      renderNegation();
      renderChips();
      handOver();
      deliver();
      return;
    }
    const v = input.value, t = ac.tok;
    const bar = v.lastIndexOf(ALT, t.end - 1);
    const arrow = ac.stage === "sort" ? v.lastIndexOf(SORT_ARROW, t.end - 1) : -1;
    const comma = ac.stage === "columns" ? v.lastIndexOf(",", t.end - 1) : -1;
    const head = ac.stage === "key" ? signMark(t)
      : v.slice(t.start, Math.max(t.sep + 1, bar + 1, comma + 1,
                                  arrow === -1 ? 0 : arrow + SORT_ARROW.length));
    const ins = head + item.text + (item.full ? " " : "");
    input.value = v.slice(0, t.start) + ins + v.slice(t.end);
    renderNegation();
    const caret = t.start + ins.length;
    if (input.setSelectionRange) input.setSelectionRange(caret, caret);
    armFilter();
    openAc();          // a key opens its values; a finished value closes the list
  }

  acEl.addEventListener("mousedown", (e) => e.preventDefault());   // the box keeps focus
  acEl.addEventListener("click", (e) => {
    const t = hit(e);
    const item = t && (t.closest(".tv-ac-item") as HTMLElement|null);
    if (item && ac) acceptAc(ac.items[Number(item.dataset.i)]);
  });
  // Hide the summoned box on blur, including native Tab and row clicks.
  input.addEventListener("blur", () => {
    closeAc();
    endNarrow();           // the session is the box's; one owner for the flag
    if (dock === "strip") root.classList.remove("tv-typing");
  });

  // Cancel the pending debounce before delivering an explicit commit.
  function flushFilter(all: boolean) {
    if (debounce) { clearTimeout(debounce); debounce = 0; }
    chipUp(all);
    deliver();                         // synchronous: Enter waits for no frame
  }

  input.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) clearQuery();
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (definition?.filter?.kind === "match" && matchKey(e)) return;
    // Give the consumer first claim on filter navigation before moving the completion cursor.
    if (o.onFilterKey && o.onFilterKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === " " && !e.ctrlKey && !e.altKey && !e.metaKey
        && normalizeWordNegation()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (ac) {
      // Arrows remain available because the Chrome family intercepts C-n.
      const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
      const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
      const accepts = e.key === "Tab" || e.key === "Enter";
      if (down || up || accepts || e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (down) { moveAc(1); return; }
        if (up) { moveAc(-1); return; }
        // Inline Escape dismisses the picker even while suggestions stand open.
        if (e.key === "Escape") { closeAc(); if (inline) abandonFilter(); return; }
        const taken = ac.items[acAt];
        const finished = taken.full;
        acceptAc(taken);
        if (taken.viewToken || e.key === "Tab" || !finished) return;
        closeAc();
      }
    }
    if (e.key === "Backspace" && !input.value) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      // An empty summoned box exits filtering before Backspace can remove an applied chip.
      if (summoned) { closeFilter(); return; }
      if (inline) { abandonFilter(); return; }
      if (chips.length) dropChip(chips.length - 1);
      else handOver();
      return;
    }
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();               // and, for Escape, the native search-box clear
    e.stopPropagation();
    if (e.key === "Escape") {
      if (inline) { abandonFilter(); return; }
      if (!(clearNegatedPart() || clearTyped())) closeFilter();
      return;
    }
    if (input.value.trim()) {
      flushFilter(true);              // `chipUp' reads the box, then empties it
      // Keep focus while a refused token remains to be edited.
      if (input.value.trim()) return;
    } else {
      input.value = "";               // stray whitespace is nothing to commit
      renderNegation();
      if (debounce) { clearTimeout(debounce); debounce = 0; deliver(); }
    }
    handOver();
  });

  veil.addEventListener("mousedown", (e) => {
    if (hit(e) === veil) { e.preventDefault(); closeFilter(); }
  });

  hint.addEventListener("click", (e) => {
    const t = hit(e);
    const step = t && (t.closest(".tv-pg") as HTMLElement|null);
    if (!step || step.classList.contains("tv-pg-off")) return;
    turnTo(cursorPage() + Number(step.dataset.pg),
           Number(step.dataset.pg) > 0 ? "first" : "last");
  });

  function dropChip(at: number) {
    chips.splice(at, 1);
    renderChips();
    deliver();
  }

  chipsEl.addEventListener("mousedown", (e) => e.preventDefault());   // box keeps focus
  chipsEl.addEventListener("click", (e) => {
    const t = hit(e);
    if (t && t.closest(".tv-pin")) { if (onPin) onPin(); return; }
    const chip = t && (t.closest(".tv-chip") as HTMLElement|null);
    // A crumb has no data-i. Parsing it as an index would remove the first query chip.
    if (!chip || chip.dataset.i === undefined) return;
    dropChip(Number(chip.dataset.i));
  });
  pinEl.addEventListener("click", () => { if (onPin) onPin(); });


  function place(arr: Row[], row: Row, filtered: boolean) {
    const at = arr.findIndex((r) => r.id === row.id);
    if (at !== -1) arr.splice(at, 1);
    if (filtered && !matches(row)) return;
    if (!orderCmp) {                     // unsorted: mirror the store's order
      if (at === -1) arr.push(row); else arr.splice(at, 0, row);
      return;
    }
    let lo = 0, hi = arr.length;         // after its equals, like a stable sort
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (orderCmp(row, arr[mid]) < 0) hi = mid; else lo = mid + 1;
    }
    arr.splice(lo, 0, row);
  }

  function unplace(arr: Row[], id: string) {
    const at = arr.findIndex((r) => r.id === id);
    if (at !== -1) arr.splice(at, 1);
  }

  // See ../../docs/web-renderer.org for silent query seeding.
  function seedQuery(q: string) {
    if (definition?.filter?.kind === "match") {
      chips.length = 0; input.value = q; lastQuery = q; state.filter = q;
      dropOrder(); renderChips(); return;
    }
    chips.length = 0;
    if (typeof q === "string" && q.trim())
      for (const t of parseQuery(q, queryKeys())) pushChip(q.slice(t.start, t.end));
    renderChips();     // `pushChip' fills the array and draws nothing
    lastQuery = effectiveQuery();
    if (!o.onFilter) state.filter = lastQuery;
    state.sortKeys = chainFor(lastQuery);
  }
  if (typeof o.initialQuery === "string" && o.initialQuery.trim())
    seedQuery(o.initialQuery);
  else renderChips();

  titleEl.textContent = state.view.title || "Table";
  renderHead();
  renderRows(true);
  queueIndex();

  function onTheme() {
    const now = darkNow();
    if (now === dark) return;
    dark = now;
    renderRows(true);
  }
  // Theme watchers outlive the DOM, so destroy removes them explicitly.
  const themeQuery = typeof matchMedia === "function"
                   ? matchMedia("(prefers-color-scheme: dark)") : null;
  if (themeQuery && themeQuery.addEventListener)
    themeQuery.addEventListener("change", onTheme);
  const themeWatch = typeof MutationObserver === "function" && document.documentElement
                   ? new MutationObserver(onTheme) : null;
  if (themeWatch)
    themeWatch.observe(document.documentElement,
                       { attributes: true, attributeFilter: ["data-theme"] });
  // Coalesce resize measurements and refit the fixed-width columns on the next frame.
  let observedWidth = root.clientWidth || null;
  let observedHeight = root.clientHeight || null;
  const onResize = () => {
    if (fitWait) return;
    fitWait = frame(() => {
      fitWait = 0;
      if (resizeObserver) {
        const width = root.clientWidth, height = root.clientHeight;
        // A parked mount retains its rows and measures again when visible.
        if (!root.isConnected || !width || !height) return;
        const known = observedWidth !== null;
        const widthChanged = width !== observedWidth, heightChanged = height !== observedHeight;
        observedWidth = width;
        observedHeight = height;
        if (!known || (!widthChanged && !heightChanged)) return;
        if (!widthChanged) { repaint(); return; }
      }
      fitColumns();
    });
  };
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
  if (resizeObserver) resizeObserver.observe(root);
  else if (typeof addEventListener === "function") addEventListener("resize", onResize);

  const widgetDispatch = (command: RendererCommand) => controller ? controller.dispatch(command) : {handled: false, ok: false};
  const updateWidget = (frame: TableViewDataFrame): TableViewUpdateResult => controller ? controller.update(frame) : {ok: false, reason: "definition"};
  const resetWidget = (next: TableViewDefinition): TableViewUpdateResult => controller ? controller.reset(next) : {ok: false, reason: "definition"};
  const widgetState = () => controller?.state()!;
  const snapshotWidget = () => controller ? controller.snapshot() : renderSnapshot();
  const restoreWidget = (kept: TableViewSnapshot): TableViewUpdateResult => controller ? controller.restore(kept) : {ok: false, reason: "definition"};
  const leaveState = () => controller ? controller.leaveState() : cellEdit ? "dirty" : "clean";
  const readSource = (turn?: PageTurn) => controller?.read(turn);
  const editorKey = (event: KeyboardEvent) => controller?.editorKey(event) || false;
  const commitWidgetEdit = () => controller?.commit();
  function cellContext(row: Row, column: Column): TableViewCellContext {
    return {row, column, value: row?.cells?.[column?.key], producer: !!row?.producer, dark};
  }
  function widgetKey(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    const key = host.key ? host.key(event) : defaultKey(event);
    const result = widgetDispatch({type: "key", key, event});
    if (result.handled) event.preventDefault();
  }
  function defaultKey(event: KeyboardEvent) {
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.key === "Backspace") return "C-DEL";
      if (event.key.toLowerCase() === "s") return "C-s";
    }
    if (event.key === "Enter") return "RET";
    if (event.key === "Escape") return "ESC";
    if (event.key === "Backspace") return "DEL";
    if (event.ctrlKey) return `C-${event.key}`;
    return event.key;
  }
  function matchInput(event: Event) {
    if (controller?.filterInput(input.value)) event.stopImmediatePropagation();
  }
  function matchKey(event: KeyboardEvent) { return controller?.filterKey(event) || false; }
  function renderSnapshot() {
    const editing = cellEdit;
    return {id: definition?.id || null, schema: columns().map(column => column.key),
      point: {id: state.selected, column: state.selCol === null ? null : columns()[state.selCol]?.key || null},
      query: lastQuery, filter: {open: filtering(), value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection},
      sort: api.getSort(), marks: [...markSet.ids], flags: [...flagSet.ids], page, continuous,
      scroll: {top: scroll.scrollTop, left: scroll.scrollLeft},
      editor: editing ? {id: editing.id, kind: editing.kind, column: keyOf(editing.col), value: readEditorValue(), raw: editing.raw, basis: editing.basis,
        start: editing.input.selectionStart ?? null, end: editing.input.selectionEnd ?? null} : undefined};
  }
  function restoreRender(kept: TableViewSnapshot) {
    seedQuery(kept.query);
    stated = normalizeSort(kept.sort); state.sortKeys = stated;
    markSet.ids.clear(); for (const id of kept.marks) markSet.ids.add(id);
    flagSet.ids.clear(); for (const id of kept.flags) flagSet.ids.add(id);
    page = kept.page; continuous = kept.continuous;
    state.selected = kept.point.id;
    state.selCol = kept.point.column === null ? null : columns().findIndex(column => column.key === kept.point.column);
    clearTexts(); dropSorted(); renderRows(true);
    scroll.scrollTop = kept.scroll.top; scroll.scrollLeft = kept.scroll.left;
    input.value = kept.filter.value;
    renderNegation();
    if (kept.filter.open && activeWidget()) openFilter({narrow: true});
    if (input.setSelectionRange) input.setSelectionRange(kept.filter.start, kept.filter.end, kept.filter.direction || undefined);
    if (kept.editor && (kept.editor.kind === "header" || kept.editor.id && state.rows.some(row => row.id === kept.editor!.id))) {
      const at = columns().findIndex(column => column.key === kept.editor!.column);
      if (kept.editor.kind === "header") editHeader(at); else editCell(kept.editor.id, at);
      if (cellEdit) {
        const editing = cellEdit;
        if (editing.custom?.setValue) editing.custom.setValue(kept.editor.value); else editing.input.value = kept.editor.value;
        editing.raw = kept.editor.raw; editing.basis = kept.editor.basis;
        editing.input.setSelectionRange?.(kept.editor.start, kept.editor.end);
      }
    }
  }
  function configureRender(next: TableViewDefinition) {
    if (debounce) { clearTimeout(debounce); debounce = 0; }
    closeAc();
    definition = next;
    page = 0;
    continuous = false;
    sourceTotal = null;
    marks = !!next.marks; flags = !!next.flaggedAction;
    wrapRows = !!next.layout?.wrapRows;
    pageSize = effectivePageSize(restoreOptions?.pageSize ?? next.presentation?.pageSize);
    o.icons = restoreOptions?.icons ?? next.presentation?.icons;
    root.classList.toggle("tv-persistent-filter", !!(restoreOptions?.persistentFilter ?? next.presentation?.persistentFilter));
    if (next.source.kind === "remote") o.onFilter = () => readSource();
    else delete o.onFilter;
    api.setView(definitionView(next));
    seedQuery(next.filter?.initialQuery || next.presentation?.initialQuery || "");
    clearTexts(); dropSorted(); renderRows(true);
    const first = api.getVisible().find(standing); if (first) api.select(first.id);
  }
  function applyRender(frame: Exclude<TableViewDataFrame, {kind: "producer"}>) {
    if (frame.total !== undefined) sourceTotal = frame.total;
    if (frame.kind === "patch") { api.applyDelta(frame.ops); return; }
    if (frame.columns) {
      const editor = cellEdit;
      const key = editor ? keyOf(editor.col) : null;
      const pointKey = state.selCol === null ? null : keyOf(state.selCol);
      const old = columns();
      const geometryChanged = old.length !== frame.columns.length || frame.columns.some((column, index) => {
        const was = old[index];
        return !was || (["key", "header", "type", "align", "sortable", "multi", "detail", "minWidthCh", "widthPx",
          "fitContent", "wordBoundary", "sourceTags"] as const).some(field => was[field] !== column[field]);
      });
      state.view.columns = definitionColumns(frame.columns);
      if (editor) editor.col = columns().findIndex(column => column.key === key);
      state.selCol = pointKey === null ? null : columns().findIndex(column => column.key === pointKey);
      if (geometryChanged) { widths = null; clearTexts(); renderHead(); }
    }
    if (frame.actions) state.view.actions = frame.actions.map(action => ({command: action.id, key: action.keys?.[0], label: action.label || action.id}));
    if (frame.title !== undefined) { state.view.title = frame.title; titleEl.textContent = frame.title; }
    // Refit only when a source frame declares a new result set.
    if (frame.refit) widths = null;
    api.setRows(frame.rows);
  }
  function createWidgetController() {
    const legacy = !definition;
    const configured: TableViewDefinition = definition || {id: "legacy", columns: state.view.columns, source: {kind: "local", rows: state.rows},
      actions: actions().map(action => ({id: action.command, keys: action.key ? [action.key] : [], targets: "point", run: request => {
        const row = state.rows.find(candidate => candidate.id === request.ids[0]);
        if (row && o.onAction) o.onAction(action.command, row.id, row);
      }})), marks, presentation: o};
    const nativeHost = Object.assign({}, host, {
      active: () => !dead && !suspended && (!host.active || host.active()),
      changed: (observed: Readonly<TableViewWidgetState>) => {
        if (host.changed) host.changed(observed);
        root.dispatchEvent(new CustomEvent("tableview-state", {detail: observed}));
      },
    });
    const adapter: TableViewControllerAdapter = {
      rows: () => state.rows,
      visible: () => shownRows(),
      filtered: () => ordered(),
      dark: () => dark,
      columns,
      point: () => ({id: state.selected, col: state.selCol}),
      query: () => lastQuery,
      filter: () => ({open: filtering(), value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection}),
      editor: () => cellEdit ? Object.assign({}, openCell(), {kind: cellEdit.kind,
        row: cellEdit.row || state.rows.find(row => row.id === cellEdit!.id) || null,
        basis: cellEdit.basis, contract: cellEdit.contract}) : null,
      marked: () => [...markSet.ids], flagged: () => [...flagSet.ids],
      select: selectRow, move: selectStep,
      setQuery: value => { seedQuery(value); if (!o.onFilter) { state.filter = lastQuery; dropOrder(); renderRows(true); } },
      openFilter: narrow => openFilter({narrow}), closeFilter,
      edit: (id, key, kind = "cell") => kind === "header" ? editHeader(columns().findIndex(column => column.key === key)) : editCell(id, columns().findIndex(column => column.key === key)),
      matchValue: (value, literal) => {
        if (input.value !== value) input.value = value;
        lastQuery = value; state.filter = value;
        state.rows = state.rows.filter(row => !row.custom);
        if (literal) state.rows.unshift(literal);
        clearTexts(); dropSorted(); renderRows(true); renderNegation();
      },
      writeEditor: value => {
        const editing = cellEdit;
        if (editing?.custom?.setValue) editing.custom.setValue(value);
        else if (editing) editing.input.value = value;
      },
      closeEditor: closeCellEditor,
      editStatus: pending => {
        if (cellEdit) {
          cellEdit.input.readOnly = pending;
          cellEdit.input.setAttribute("aria-busy", String(pending));
          cellEdit.input.dataset.tvPending = String(pending);
        }
      },
      editBasis: basis => { if (cellEdit) cellEdit.basis = basis; },
      editIdentity: id => { if (cellEdit) { cellEdit.id = id; const editing = cellEdit; if (editing.row) editing.row = Object.assign({}, editing.row, {id}); } },
      setMarks: ids => { markSet.ids.clear(); for (const id of ids) markSet.ids.add(id); stampSelection(); renderHint(); },
      setFlags: ids => { flagSet.ids.clear(); for (const id of ids) flagSet.ids.add(id); stampSelection(); renderHint(); },
      apply: applyRender as TableViewControllerAdapter["apply"], configure: configureRender,
      putProducer: row => {
        const existing = state.rows.find(candidate => candidate.producer && candidate.id.startsWith("@table-producer:"));
        if (row) api.upsertRow(row); else if (existing) api.deleteRow(existing.id);
      },
      sort: sortPromote,
      page: step => turnTo(cursorPage() + step, step > 0 ? "first" : "last"),
      pageSize: () => pageSize,
      total: () => sourceTotal === null ? state.rows.length - (controller?.producer() ? 1 : 0) : sourceTotal,
      // At the selected page edge, a second press advances to the adjacent page.
      edge: last => {
        const rows = shownRows().filter(standing), row = last ? rows[rows.length - 1] : rows[0];
        if (!row) return false;
        if (state.selected === row.id && pageSize && !continuous && turnTo(cursorPage() + (last ? 1 : -1), last ? "last" : "first")) {
          if (remotePaging()) return true;
          const turned = shownRows().filter(standing), end = last ? turned[turned.length - 1] : turned[0];
          return !!end && selectRow(end.id, state.selCol ?? undefined);
        }
        return selectRow(row.id, state.selCol ?? undefined);
      },
      dropQuery: stripLastToken, clearQuery, snapshot: renderSnapshot, restore: restoreRender,
      focus: target => { if (target === "filter") openFilter({narrow: true}); else if (target === "editor" && cellEdit) cellEdit.input.focus(); else { input.blur(); root.focus(); } },
      suspend: on => { suspended = on; if (!legacy) root.inert = on; }, status: message => api.setFooterStatus(message),
    };
    controller = createController(adapter, configured, nativeHost, true);
  }

  api = {
    el: root,
    getColumns: columns,
    setView(v: View) {
      if (dead) return;
      closeCellEditor();
      state.view = v || { columns: [] };
      state.rows = (v && v.rows) ? v.rows.slice() : [];
      stated = normalizeSort(v && v.sort);
      state.sortKeys = stated;
      state.selected = null;
      state.selCol = null;
      state.filter = "";
      markSet.ids.clear();     // a different view; these were about the last one
      flagSet.ids.clear();
      crumbs = [];             // and the trail was a path through it
      chips = [];
      input.value = "";
      renderNegation();
      renderChips();
      clearTexts();
      dropSorted();
      widths = null;           // A NEW COLUMN SET: the head fits it (`renderHead')
      titleEl.textContent = state.view.title || "Table";
      renderHead();
      scroll.scrollTop = 0;
      renderRows(true);
    },
    /**
     * Replace every row.  Marks are deliberately NOT pruned against the new
     * set: a producer filtering server-side answers a narrowed query through
     * here, so an id that did not come back is HIDDEN rather than deleted and
     * must still be marked when the filter comes off.  A delta's `reset' is
     * the same op; `deleteRow' and a delta's `delete' do drop it.
     *
     * THE PRODUCER'S OWN ROWS STAND THROUGH IT: they are no part of the set
     * being replaced, so each goes back under the row its `under' names and
     * an open editor comes back with its caret.
     */
    setRows(rows: Row[]) {
      if (dead) return;
      const held = holdEditor();
      state.rows = (rows || []).slice().concat(ownRows());
      placeProducers(state.rows);
      clearTexts();
      dropSorted();
      continuous = false;
      renderRows(true);
      resumeEditor(held);
    },
    upsertRow(row: Row) {
      if (dead) return;
      const i = state.rows.findIndex((r) => r.id === row.id);
      if (i === -1) state.rows.push(row); else state.rows[i] = row;
      texts.delete(row.id);
      dropDomains();
      // Re-anchor producer rows after insertion in both cached lists.
      placeProducers(state.rows);
      if (sorted) { place(sorted, row, false); placeProducers(sorted); }
      if (order && orderCmp) { place(order, row, true); placeProducers(order); }
      else if (order) dropOrder();
      repaint(true);
    },
    deleteRow(id: string) {
      if (dead) return;
      // Capture the editor before deleting its row so the repaint can discard the detached editor.
      const held = holdEditor();
      state.rows = state.rows.filter((r) => r.id !== id);
      markSet.ids.delete(id);  // the row is gone; a mark on it would outlive it
      flagSet.ids.delete(id);
      texts.delete(id);
      dropDomains();
      if (sorted) { unplace(sorted, id); placeProducers(sorted); }
      if (order) { unplace(order, id); placeProducers(order); }
      renderRows(true);                               // which keeps the place
      resumeEditor(held && held.id !== id ? held : null);
    },
    applyDelta(ops: Op[]) {
      if (dead) return;
      const held = holdEditor();
      for (const op of ops || []) {
        if (op.op === "reset") {
          // A reset replaces source rows while preserving producer rows.
          state.rows = (op.rows || []).slice().concat(ownRows());
          clearTexts();
          dropSorted();
          continue;
        }
        // Delta indices address displayed order. Without local shaping, they address store order directly.
        const win = paged().filter(standing);
        const store = (row: Row) => state.rows.findIndex((r) => r.id === row.id);
        if (op.op === "upsert") {
          const at = store(op.row);
          if (at === -1) state.rows.push(op.row); else state.rows[at] = op.row;
          texts.delete(op.row.id);
        } else if (op.op === "insert") {
          const at = op.index < win.length ? store(win[op.index]) : -1;
          state.rows.splice(at === -1 ? state.rows.length : at, 0, op.row);
          texts.delete(op.row.id);
        } else if (op.op === "delete") {
          const gone = win[op.index];
          const at = gone ? store(gone) : -1;
          if (at !== -1) {
            texts.delete(gone.id);
            markSet.ids.delete(gone.id);  // as `deleteRow': the row is gone
            flagSet.ids.delete(gone.id);
            state.rows.splice(at, 1);
          }
        }
        dropSorted();
      }
      placeProducers(state.rows);
      dropDomains();
      renderRows(true);
      resumeEditor(held);
    },
    getRows() { return state.rows.slice(); },
    /**
     * The rows on show: one page of the filtered, sorted set, or all of it
     * with no page size.  In CONTINUOUS the window is over the whole set,
     * but this still answers the CURSOR's page, so a consumer's buffer-end
     * keys and the pager agree whichever way the rows were drawn.
     */
    getVisible() { return shownRows().slice(); },
    select: selectRow,
    /**
     * Where the selection is: the row's id and the column index within it,
     * `col' being null for a whole-row selection. A consumer moving the
     * selection reads this, adds a step, and hands it back to `select'.
     */
    getSelection(): {id: string|null, col: number|null} { return { id: state.selected, col: state.selCol }; },
    /**
     * Open the in-cell editor on ID's COL cell. The row must be the
     * producer's own or the column `editable'; returns whether it opened.
     * Commit reports through `onEdit' / `tableview-edit' and the producer
     * owns the write.
     */
    editCell,
    /** Take the open in-cell editor down, writing nothing — what `ESC' does,
     * for a producer that has moved the reader somewhere else. */
    closeEditor: closeCellEditor,
    /**
     * WHERE ID's COL CELL IS DRAWN, or null: what a producer lays its own
     * overlay over.
     */
    cellRect,
    /**
     * Which cell the editor stands in, by index and by column key, or null.
     * The widget owns that state, so a producer asks rather than reading the
     * DOM back.
     */
    getEditing,
    /** Open the editor on COL's header. */
    editHeader,
    /**
     * The query as last delivered: the chips and whatever had been committed
     * with them. What a consumer echoes, or writes into a URL.
     */
    getQuery(): string { return lastQuery; },
    /**
     * Replace the crumb trail, oldest first. Anything that is not an object
     * is dropped; a missing `label' or `query' reads as "".
     */
    setCrumbs(list: Crumb[]) {
      crumbs = [];
      for (const c of list || []) {
        const one = crumbOf(c);
        if (one) crumbs.push(one);
      }
      renderChips();
    },
    /**
     * The trail as it stands, oldest first — copies, so a consumer reading
     * it cannot move the strip by editing what it was handed.
     */
    getCrumbs(): Crumb[] { return crumbs.map((c) => ({ label: c.label, query: c.query })); },
    setPinned(on) { pinned = !!on; renderChips(); },
    setQuery(q) { seedQuery(String(q == null ? "" : q)); },
    /**
     * Push one crumb on the end. What a consumer does as it drills IN.
     * how deep the trail is now
     */
    pushCrumb(c: Crumb): number {
      const one = crumbOf(c);
      if (one) { crumbs.push(one); renderChips(); }
      return crumbs.length;
    },
    /**
     * Take the last crumb off and hand it back, or null on an empty trail.
     * It is popped and NOT applied: whoever owns the fetching owns what a
     * query means, so a consumer walking out re-applies the `query' itself.
     */
    popCrumb(): Crumb|null {
      if (!crumbs.length) return null;
      const gone = crumbs[crumbs.length - 1];
      crumbs.pop();
      renderChips();
      return gone;
    },
    stripLastToken,
    filtering,
    /**
     * Let the mount go.  Emptying the container drops the DOM; these two
     * theme watchers are registered OUTSIDE it and would hold this whole
     * scope — rows, caches, the detached tree — alive without this.  A
     * consumer that mounts once a session may skip it; one that mounts per
     * gesture may not.
     */
    destroy() {
      if (dead) return;
      dead = true;
      controller?.destroy();
      closeCellEditor();
      for (const clean of renderedCleanups) clean();
      renderedCleanups = [];
      root.removeEventListener("keydown", widgetKey);
      if (frameId) { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frameId); else clearTimeout(frameId); }
      if (fitWait) { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(fitWait); else clearTimeout(fitWait); }
      if (debounce) clearTimeout(debounce);
      cancelPress();
      if (themeQuery && themeQuery.removeEventListener)
        themeQuery.removeEventListener("change", onTheme);
      if (themeWatch) themeWatch.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      else if (typeof removeEventListener === "function")
        removeEventListener("resize", onResize);
    },
    /**
     * FIT THE COLUMNS TO THE ROWS THE TABLE NOW HOLDS.  The widths are the
     * VIEW's and stand through every tick, delta, draft and keystroke; a
     * producer that has just asked a NEW QUESTION says so here, every answer
     * arriving through `setRows' whichever it was.
     */
    fitColumns,
    /**
     * Sort on COLUMN, ascending unless ASCENDING is false, replacing whatever
     * sort is in force.  A header click TOGGLES; this STATES an order.  It
     * ignores `sortable', which gates what a READER may reach.
     * false when no column carries that key
     */
    sortBy(column: string, ascending?: boolean): boolean { return sortTo(column, ascending !== false); },
    /**
     * `^': promote COLUMN to the head of the chain ascending, flipping it
     * where it already leads.  The new chain is written into the query and
     * delivered, so a consumer narrowing server-side is asked for the order
     * it has just been told about.  Gated by `sortable' — a reader's gesture,
     * where `sortBy' is a producer's.
     * whether the chain moved
     */
    sortPromote,
    /**
     * The chain in force, highest priority first, as copies. What a consumer
     * persists (a URL, a saved layout); `setSort' takes it back.
     */
    getSort(): SortKey[] { return state.sortKeys.map((k) => Object.assign({}, k)); },
    /**
     * Replace the whole chain — SCHEMA's `sort' shape or `getSort''s.  An
     * empty one leaves the rows in the order they arrived, which is the CLEAR
     * a consumer binds.  A producer's call, like `sortBy': it writes no
     * query, so a query naming sort keys still outranks it.
     */
    setSort(sort?: Sort|Sort[]|SortKey[]|null) { stated = normalizeSort(sort); applyChain(stated); },
    setFooterStatus(status) {
      const next = String(status == null ? "" : status).trim();
      if (footerStatus === next) return;
      footerStatus = next;
      renderHint();
    },
    openFilter,
    closeFilter,
    selectStep,
    /** Turn forward a page, landing on its first row. */
    nextPage(): boolean { return turnTo(cursorPage() + 1, "first"); },
    /** Turn back a page, landing on its last. */
    previousPage(): boolean { return turnTo(cursorPage() - 1, "last"); },
    /**
     * Where the reading is: the page and how many there are, and the span of
     * the filtered set on show. Counted from one, the way it reads.
     */
    pageInfo,
    /**
     * Mark ID, or unmark it.
     * its new state
     */
    toggleMark(id: string): boolean { return markSet.toggle(id); },
    markAll,
    /** Take every mark off. Flags are a different question and stay. */
    clearMarks() { markSet.clear(); },
    /** The marked ids: those on show first, then the rest. */
    getMarked(): string[] { return markSet.list(); },
    /** How many rows are marked, the hidden ones counted. */
    markedCount(): number { return markSet.ids.size; },
    /**
     * Flag ID, or unflag it.
     * its new state
     */
    flagRow(id: string): boolean { return flagSet.toggle(id); },
    /** Take the flag off ID, whether or not it had one. */
    unflagRow(id: string) { flagSet.drop(id); },
    /** Take every flag off. Marks are a different question and stay. */
    clearFlags() { flagSet.clear(); },
    /** The flagged ids, ordered like `getMarked'. */
    getFlagged(): string[] { return flagSet.list(); },
    /** How many rows are flagged, the hidden ones counted. */
    flaggedCount(): number { return flagSet.ids.size; },
    dispatch: widgetDispatch,
    update: updateWidget,
    reset: resetWidget,
    state: widgetState,
    snapshot: snapshotWidget,
    restore: restoreWidget,
    suspend() { controller?.suspend(); },
    resume() { controller?.resume(); },
    leaveState,
    focus(target = "rows") {
      if (!activeWidget()) return;
      if (target === "filter") openFilter({narrow: true});
      else if (target === "editor" && cellEdit) cellEdit.input.focus();
      else { input.blur(); root.focus(); }
    },
  };
  createWidgetController();
  if (definition) {
    if (definition.filter?.kind === "match" && !restoreOptions?.restore) controller!.filterInput(lastQuery, false);
    root.classList.add("tv-widget");
    root.style.fontSize = "13px";
    root.style.fontFamily = 'var(--glance-mono, "JetBrains Mono", "Fira Code", "SF Mono", Menlo, Consolas, monospace)';
    root.tabIndex = 0;
    if (host.bindKeys) root.addEventListener("keydown", widgetKey);
    input.addEventListener("input", matchInput, true);
    if (restoreOptions?.restore) restoreWidget(restoreOptions.restore);
    else if (definition.initialFocus === "filter") openFilter({narrow: true});
    else if (!state.selected) { const first = api.getVisible().find(standing); if (first) api.select(first.id); }
    if (definition.initialFocus !== "filter" && definition.initialFocus !== "none" && !restoreOptions?.restore && activeWidget()) root.focus();
    controller!.startSource();
  }
  return api;
}

const TableView: TableViewApi = { cellHTML, mount, createController, displayText, comparator, parseQuery };
const hostModule = typeof module === "undefined" ? undefined : module;
const classicRoot = typeof window !== "undefined" ? window : !hostModule?.exports ? globalThis : undefined;
if (classicRoot) (classicRoot as { TableView?: TableViewApi }).TableView = TableView;
if (hostModule?.exports) hostModule.exports = TableView;

export {};
