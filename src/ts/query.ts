// Token offsets include the leading sign.
type Token = TableViewToken;

// See ../../docs/web-renderer.org and ../../SCHEMA.md for the filter grammar.

const isSep = (c: string) => c === "&" || c === " " || c === "\t" || c === "\n";

function splitAt(s: string) {
  const a = s.indexOf(":"), b = s.indexOf("=");
  return a === -1 ? b : (b === -1 ? a : Math.min(a, b));
}

const ALT = "|";

// A value made entirely of bars contributes zero alternatives.
const alternatives = (value: string): string[] => value.split(ALT).filter((v) => v !== "");

function scanQuery(q: string) {
  const out: (Omit<Token, "key" | "value"> & {body: string})[] = [];
  let start = 0, body = "", neg = false, add = false, quoted = false;
  let seen = false, hasBody = false, inQ = false, sep = -1;
  const flush = (end: number) => {
    if (seen) out.push({ start, end, body, negated: neg, added: add, quoted, sep });
    body = ""; neg = false; add = false; quoted = false; seen = false; hasBody = false; sep = -1;
  };
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (c === '"') {
      if (!seen) start = i;
      if (!hasBody) quoted = true;      // a token that opens with a quote is free text
      seen = hasBody = true;
      inQ = !inQ;
    } else if (!inQ && c !== "&" && isSep(c)
               && (body.startsWith(COLUMNS_KEY + ":")
                   || body.startsWith(COLUMNS_KEY + "="))
               && body.endsWith(",")) {
      continue;
    } else if (!inQ && isSep(c)) {
      flush(i);
    } else if (!seen && (c === "-" || c === "+")) {
      // Only the first sign is syntactic. A second sign belongs to the token body.
      start = i; seen = true;
      if (c === "-") neg = true; else add = true;
    } else {
      if (!seen) start = i;
      if (!inQ && !quoted && sep === -1 && (c === ":" || c === "=")) sep = i;
      body += c;
      seen = hasBody = true;
    }
  }
  flush(q.length);
  return out;
}

/**
 * Q as tokens, against the column KEYS of the view it filters.  `key:value'
 * is a field predicate only when KEY names a column, so org cell text like
 * `:work:' stays free text; a quoted token is always free text; a leading `-'
 * negates either form and a leading `+' widens its key's axis
 * (`queryMatcher').
 */
function parseQuery(q: string, keys?: string[]): Token[] {
  const known = new Set(keys || []);
  return scanQuery(q).map((t) => {
    const at = t.quoted ? -1 : splitAt(t.body);
    const key = at > 0 ? t.body.slice(0, at) : null;
    const pred = key !== null && known.has(key);
    return {
      negated: t.negated,
      added: t.added,
      key: pred ? key : null,
      value: pred ? t.body.slice(at + 1) : t.body,
      quoted: t.quoted,
      start: t.start,
      end: t.end,
      sep: pred ? t.sep : -1,
    };
  });
}

// Token rendering and completion share the sign spelling.
const signMark = (tok: Token): string => (tok.added ? "+" : tok.negated ? "-" : "");

const META = /^\*.+\*$/;

const starless = (v: string) => (META.test(v) ? v.slice(1, -1) : v);

const DECORATED = /^\[#(.*)\]$/;

// Show priority decoration and match the undecorated value.
const undecorated = (v: string) => {
  const m = DECORATED.exec(v);
  return m ? m[1] : v;
};

const meant = (v: string) => undecorated(starless(v));
const opensWith = (lower: string, p: string) => lower.startsWith(p) || meant(lower).startsWith(p);
const spells = (lower: string, p: string) => lower === p || meant(lower) === p;

// The schema counts empty cells as active. Named active statuses require producer data.
const ACTIVE_META = "*active*";

const EMPTY_META = "*empty*";

// See ../../docs/web-renderer.org for date comparisons and day words.

const TODAY = "today";

const DAY_WORDS: [string, number][] = [[TODAY, 0], ["tomorrow", 1]];

const DAY_WORD_LIST = DAY_WORDS.map((p) => p[0]);

// Day words are reserved only for date columns.
const reserved = (v: string, onDate: boolean): boolean =>
  META.test(v) || (onDate && DAY_WORD_LIST.indexOf(v) !== -1);

// Accept the legacy *today* spelling in stored queries and omit it from suggestions.
const TODAY_META = "*today*";

const CMP_GE = ">=", CMP_LE = "<=", CMP_GT = ">", CMP_LT = "<";

// Match comparison operators longest first.
const CMPS = [CMP_GE, CMP_LE, CMP_GT, CMP_LT];

const RANGE = "..";

const DATE_LIT = /^\d/;

// See ../../docs/web-renderer.org for the compact and quoted date-shift grammar.

const UNITS = ["d", "w", "m", "y"];

const SHIFT_SIGNS = ["+", "-"];

// Match long unit names before their shorter prefixes.
const UNIT_WORDS = [["days", "d"], ["day", "d"], ["weeks", "w"], ["week", "w"],
                    ["months", "m"], ["month", "m"], ["years", "y"], ["year", "y"]];

const SHIFT = /([+-])(\d+)([dwmy])$/;

const HALF_SHIFT = /\+\d*$/;

const AC_SHIFT = /([+-])(\d+)$/;

const DAY_LIT = /^(\d{4})-(\d{2})-(\d{2})$/;

const DIGIT = /\d/;

function shiftOf(l: string): {base: string, n: number, unit: string}|null {
  const m = SHIFT.exec(l);
  if (!m) return null;
  return { base: l.slice(0, m.index),
           n: Number(m[2]) * (m[1] === "-" ? -1 : 1), unit: m[3] };
}

// A half-typed plus shift stays live. A trailing minus can belong to a date literal.
const halfShift = (l: string): boolean => HALF_SHIFT.test(l);

// An empty base represents the bare shift relative to today.
function shiftBase(p: string): string|null {
  if (p === "") return "";
  if (DAY_WORD_LIST.indexOf(p) !== -1) return p;
  if (p === TODAY_META) return TODAY;
  return validDay(p) ? p : null;
}

// Keep the single space that separates a date from its time.
function unspaced(v: string): string {
  let out = "", last = "";
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === " " && !(DIGIT.test(last) && DIGIT.test(v[i + 1] || ""))) continue;
    out += c;
    last = c;
  }
  return out;
}

// Fold a long unit only when the result parses as a shift, since today ends in a unit name.
function unitFolded(l: string): string {
  for (const [word, letter] of UNIT_WORDS) {
    if (!l.endsWith(word)) continue;
    const short = l.slice(0, l.length - word.length) + letter;
    if (shiftOf(short)) return short;
  }
  return l;
}

function dateValue(v: string): {op: string, lo: string, hi: string} {
  const s = unspaced(v);
  // Comparison syntax takes precedence over range syntax.
  for (const op of CMPS)
    if (s.startsWith(op)) return { op, lo: unitFolded(s.slice(op.length)), hi: "" };
  const at = s.indexOf(RANGE);
  if (at !== -1)
    return { op: RANGE, lo: unitFolded(s.slice(0, at)),
             hi: unitFolded(s.slice(at + RANGE.length)) };
  return { op: "", lo: unitFolded(s), hi: "" };
}

function compacted(v: string): string {
  const d = dateValue(v);
  return d.op === RANGE ? d.lo + RANGE + d.hi : d.op + d.lo;
}

// Empty cells sit outside all date comparisons and ranges.
const dated = (p: (c: string) => boolean): (c: string) => boolean => (c) => c !== "" && p(c);

// Less-than and greater-or-equal cut at the first instant. Less-or-equal and greater-than cut at the last.
function cmpTest(op: string, d: string, c: string): boolean {
  if (op === CMP_LT) return c < d;
  if (op === CMP_GE) return c >= d;
  if (op === CMP_LE) return c < d || c.startsWith(d);
  if (op === CMP_GT) return c > d && !c.startsWith(d);
  return false;
}

// Resolve day words in the reader's time zone against one captured date per query.
function localDay(now?: Date): string {
  const t = now || new Date();
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

const isoDay = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;

const leapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const lastDay = (y: number, m: number) => (m === 2 && leapYear(y) ? 29 : MONTH_DAYS[m - 1]);

// Validate the calendar date separately from its lexical shape.
function validDay(l: string): boolean {
  const m = DAY_LIT.exec(l);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= lastDay(y, mo);
}

// Month and year shifts clip to the target month's last day.
function shiftDay(base: string, n: number, unit: string): string {
  const y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7));
  const d = Number(base.slice(8, 10));
  if (unit === "d" || unit === "w") {
    // Use UTC for day and week arithmetic across daylight-saving changes.
    const t = new Date(0);
    t.setUTCFullYear(y, m - 1, d);      // set whole: a two-digit year stays itself
    t.setUTCDate(t.getUTCDate() + n * (unit === "w" ? 7 : 1));
    return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const gm = y * 12 + (m - 1) + n * (unit === "y" ? 12 : 1);
  const ty = Math.floor(gm / 12), tm = gm - ty * 12 + 1;
  return isoDay(ty, tm, Math.min(d, lastDay(ty, tm)));
}

// Resolve day words through the same function in prefixes, ranges, and comparisons.
function dayWord(w: string, today: string): string {
  for (const [word, off] of DAY_WORDS)
    if (w === word) return shiftDay(today, off, "d");
  return w === TODAY_META ? today : "";
}

const dayIn = (base: string, today: string): string =>
  base === "" ? today : dayWord(base, today) || (validDay(base) ? base : "");

function literalIn(l: string, today: string): string {
  const s = shiftOf(l);
  if (!s) return dayWord(l, today) || l;
  const base = dayIn(s.base, today);
  return base ? shiftDay(base, s.n, s.unit) : "";
}

// The planned predicate spans date columns discovered from row values.
const PLANNED_KEY = "planned";

const SUBSTRING_KEY = "substring";

// Sort syntax controls ordering and leaves filtering untouched.
const SORT_KEY = "sort";

// Column selection names remain producer-owned.
const COLUMNS_KEY = "columns";

const VIEW_KEY = "view";
const SHAPING_KEYS = [SORT_KEY, COLUMNS_KEY, VIEW_KEY];

const shapesView = (key: string|null): boolean => key !== null && SHAPING_KEYS.indexOf(key) !== -1;

export {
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
};
