import { displayText } from "./cells";

import { ALT, META, SORT_KEY, parseQuery } from "./query";

type Cell = TableViewCell;

// Producer rows opt all cells into editing regardless of the column's editable flag.
type Column = TableViewColumn;

type SortKey = TableViewSortKey;

// Token offsets include the leading sign.
type Token = TableViewToken;

const asNumber = (v: Cell|undefined): number|null => {
  const n = typeof v === "number" ? v : parseFloat(displayText(v));
  return Number.isNaN(n) ? null : n;
};

// See ../../docs/web-renderer.org for the exclusion of meta values from sort positions.
function valueOrder(col: Column): string[]|null {
  const declared = col.values ? col.values.map(String).filter((v) => !META.test(v)) : null;
  if (declared && declared.length) return declared;
  if (col.type === "badge") return (col.badges || []).map((b) => String(b.value));
  return null;
}

const SORT_DIRS = { "": true, asc: true, desc: false };

// Chaining in one token has the same precedence as writing successive sort tokens.
const SORT_ARROW = "->";

// Sort *none* deliberately overrides the view's seeded sort with an empty chain.
const NONE_META = "*none*";

function sortKeyOf(seg: string, known: (k: string) => boolean): SortKey|null {
  if (seg.indexOf(ALT) !== -1) return null;
  const at = seg.indexOf(":");
  const column = at === -1 ? seg : seg.slice(0, at);
  const dir = at === -1 ? "" : seg.slice(at + 1).toLowerCase();
  if (!column || !known(column) || !(dir in SORT_DIRS)) return null;
  return { column, ascending: SORT_DIRS[dir as keyof typeof SORT_DIRS], nullsFirst: false };
}

// Signed sort tokens contribute no sort keys.
function sortSegments(tok: Token): string[] {
  return tok.negated || tok.added ? [] : tok.value.split(SORT_ARROW);
}

// The empty array means explicit unsorted. Null means no query-supplied order.
function sortsIn(q: string, keys: string[], known: (k: string) => boolean): SortKey[]|null {
  const chain: SortKey[] = [];
  let none = false;
  for (const tok of parseQuery(q, keys)) {
    if (tok.key !== SORT_KEY) continue;
    for (const seg of sortSegments(tok)) {
      if (seg.toLowerCase() === NONE_META) { none = true; continue; }
      const k = sortKeyOf(seg, known);
      if (k && !chain.some((c) => c.column === k.column)) chain.push(k);
    }
  }
  if (chain.length) return chain;   // a key that resolves outranks `*none*'
  return none ? chain : null;       // the empty chain, or nothing said at all
}

function sortSegment(key: SortKey): string {
  return `${key.column}${key.ascending ? "" : ":desc"}`;
}

// Use the canonical single-token spelling when writing an order back to the query.
function sortToken(chain: SortKey[]): string {
  return SORT_KEY + ":" + chain.map(sortSegment).join(SORT_ARROW);
}

// Preserve declared value order and append missing badge values.
function domainValues(col: Column): string[]|null {
  const declared = col.values ? col.values.map(String) : null;
  const badges = col.type === "badge"
    ? (col.badges || []).map((b) => String(b.value)) : null;
  if (!declared) return badges;
  if (!badges) return declared;
  const named = new Set(declared.map((v) => v.toLowerCase()));
  return declared.concat(badges.filter((v) => !named.has(v.toLowerCase())));
}

// Derived columns still offer the schema's empty-cell meta.
function declaredMetas(col: Column): string[] {
  return (col.values || []).map(String).filter((v) => META.test(v));
}

// Less-than over raw cell values for a column (mirrors table-view.el).
function comparator(col: Column): (a: Cell|undefined, b: Cell|undefined) => number {
  const compare = col.compare;
  if (compare === "number" || compare === "numeric")
    return (a, b) => (asNumber(a) ?? Infinity) - (asNumber(b) ?? Infinity);
  if (compare === "natural" || compare === "version")
    return (a, b) =>
      displayText(a).localeCompare(displayText(b), undefined, { numeric: true });
  if (compare === "string" || compare === "text")
    return (a, b) => displayText(a).localeCompare(displayText(b));
  const order = valueOrder(col);
  if (order) {
    const pos = (v: Cell | undefined) => {
      const i = order.indexOf(displayText(v));
      return i === -1 ? order.length : i;
    };
    return (a, b) => pos(a) - pos(b);
  }
  if (col.type === "number")
    return (a, b) => (asNumber(a) ?? Infinity) - (asNumber(b) ?? Infinity);
  return (a, b) => displayText(a).localeCompare(displayText(b));
}

export {
  NONE_META,
  SORT_ARROW,
  comparator,
  declaredMetas,
  domainValues,
  sortKeyOf,
  sortSegments,
  sortToken,
  sortsIn,
};
