/*! Generated script. Edit src/ts/table-view.ts and run make web-build. */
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
(function (root) {
    "use strict";
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const ORG_LINK = /\[\[([^\]]+?)\](?:\[([^\]]*?)\])?\]/g;
    function displayText(val) {
        if (val === null || val === undefined)
            return "";
        let s = typeof val === "string" ? val : String(val);
        // Skip link rewriting on the display-text hot path when no link can occur.
        if (s.indexOf("[[") !== -1)
            s = s.replace(ORG_LINK, (_, target, desc) => desc || target);
        return s.replace(/[\u0000-\u001f\u007f]+/g, " ");
    }
    // See ../../docs/web-renderer.org for badge ink and contrast.
    // Chrome intercepts C-n and C-p. Other browsers can use these keys for navigation.
    function swallowsCtrlN() {
        const ua = typeof navigator === "object" && navigator ? navigator.userAgent || "" : "";
        return /Chrom(e|ium)\//.test(ua) && !/Firefox|Electron\//.test(ua);
    }
    // Vocabulary and cell rendering share this splitter.
    function tagsIn(cell) { return cell.split(":").filter(Boolean); }
    const TAG_SEP = " · ";
    const TAG_MORE = "…";
    function tagsWide(tags) {
        let n = 0;
        for (let i = 0; i < tags.length; i++)
            n += tags[i].length + (i ? TAG_SEP.length : 0);
        return n;
    }
    // Reserve room for the omission mark whenever a value gets cut.
    function tagsFit(tags, room) {
        if (tagsWide(tags) <= room)
            return tags.length;
        let used = 0, kept = 0;
        for (const t of tags) {
            const w = used + (kept ? TAG_SEP.length : 0) + t.length;
            if (w + 1 + TAG_MORE.length > room)
                break; // the mark rides a space behind
            used = w;
            kept++;
        }
        return kept;
    }
    const ORG_TAGS = /^:[^:]+(:[^:]+)*:$/;
    const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
    function rgbOf(hex) {
        const m = HEX.exec(String(hex).trim());
        if (!m)
            return null;
        const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
        return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    }
    const channel = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92
        : Math.pow((c / 255 + 0.055) / 1.055, 2.4));
    const luma = (c) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
    function contrast(a, b) {
        const x = luma(a) + 0.05, y = luma(b) + 0.05;
        return x > y ? x / y : y / x;
    }
    const blend = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const hexOf = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    const inkCache = new Map();
    // Adjust lightness in the existing hue to meet AA against the tinted pill.
    function inkFor(color, dark) {
        const key = color + (dark ? "|d" : "|l");
        const had = inkCache.get(key);
        if (had !== undefined)
            return had;
        const hue = rgbOf(color), ground = rgbOf(dark ? "#000000" : "#FFFFFF");
        let ink = color;
        if (hue && ground) {
            const pill = blend(ground, hue, 0.15); // what the wash comes out as
            const toward = dark ? [255, 255, 255] : [0, 0, 0];
            let out = hue;
            for (let t = 0; t < 0.95 && contrast(out, pill) < 4.5;) {
                t += 0.05;
                out = blend(hue, toward, t);
            }
            ink = hexOf(out);
        }
        inkCache.set(key, ink);
        return ink;
    }
    // The page's explicit theme outranks the system preference.
    function darkNow() {
        const root = typeof document === "undefined" ? null : document.documentElement;
        const asked = root?.getAttribute("data-theme");
        if (asked === "dark")
            return true;
        if (asked === "light")
            return false;
        return typeof matchMedia === "function"
            && matchMedia("(prefers-color-scheme: dark)").matches;
    }
    // A finite room caps whole tag values. The lines option preserves breaks for wrapped rows.
    function cellHTML(col, val, dark = darkNow(), room, lines) {
        if (col.sourceTags)
            return `<span class="tv-source-tags">${esc(displayText(val))}</span>`;
        if (room !== null && room !== undefined) {
            const raw = displayText(val);
            const tags = tagsIn(raw);
            if (!tags.length)
                return esc(raw);
            const kept = tagsFit(tags, room);
            return `<span class="tv-tags">`
                + tags.slice(0, kept).map((t) => `<span class="tv-tag">${esc(t)}</span>`).join(TAG_SEP)
                + (kept === tags.length ? "" : (kept ? " " : "") + TAG_MORE)
                + `</span>`;
        }
        if (col.type === "badge") {
            const raw = displayText(val);
            const badge = (col.badges || []).find((b) => b.value === raw);
            const color = badge && badge.color;
            if (color)
                return `<span class="tv-pill" style="--tv-badge:${esc(color)};`
                    + `--tv-ink:${esc(inkFor(color, !!dark))}">${esc(raw)}</span>`;
            return esc(raw);
        }
        const s = typeof val === "string" ? val : displayText(val);
        const controls = lines ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g : /[\u0000-\u001f\u007f]+/g;
        let out = "", last = 0, m;
        ORG_LINK.lastIndex = 0;
        while ((m = ORG_LINK.exec(s))) {
            out += esc(s.slice(last, m.index).replace(controls, " "));
            const target = m[1], desc = m[2] || m[1];
            out += `<a class="tv-link" href="#" data-target="${esc(target)}">${esc(desc)}</a>`;
            last = m.index + m[0].length;
        }
        out += esc(s.slice(last).replace(controls, " "));
        return out;
    }
    // See ../../docs/web-renderer.org and ../../SCHEMA.md for the filter grammar.
    const isSep = (c) => c === "&" || c === " " || c === "\t" || c === "\n";
    function splitAt(s) {
        const a = s.indexOf(":"), b = s.indexOf("=");
        return a === -1 ? b : (b === -1 ? a : Math.min(a, b));
    }
    const ALT = "|";
    // A value made entirely of bars contributes zero alternatives.
    const alternatives = (value) => value.split(ALT).filter((v) => v !== "");
    function scanQuery(q) {
        const out = [];
        let start = 0, body = "", neg = false, add = false, quoted = false;
        let seen = false, hasBody = false, inQ = false, sep = -1;
        const flush = (end) => {
            if (seen)
                out.push({ start, end, body, negated: neg, added: add, quoted, sep });
            body = "";
            neg = false;
            add = false;
            quoted = false;
            seen = false;
            hasBody = false;
            sep = -1;
        };
        for (let i = 0; i < q.length; i++) {
            const c = q[i];
            if (c === '"') {
                if (!seen)
                    start = i;
                if (!hasBody)
                    quoted = true; // a token that opens with a quote is free text
                seen = hasBody = true;
                inQ = !inQ;
            }
            else if (!inQ && c !== "&" && isSep(c)
                && (body.startsWith(COLUMNS_KEY + ":")
                    || body.startsWith(COLUMNS_KEY + "="))
                && body.endsWith(",")) {
                continue;
            }
            else if (!inQ && isSep(c)) {
                flush(i);
            }
            else if (!seen && (c === "-" || c === "+")) {
                // Only the first sign is syntactic. A second sign belongs to the token body.
                start = i;
                seen = true;
                if (c === "-")
                    neg = true;
                else
                    add = true;
            }
            else {
                if (!seen)
                    start = i;
                if (!inQ && !quoted && sep === -1 && (c === ":" || c === "="))
                    sep = i;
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
    function parseQuery(q, keys) {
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
    const signMark = (tok) => (tok.added ? "+" : tok.negated ? "-" : "");
    const asNumber = (v) => {
        const n = typeof v === "number" ? v : parseFloat(displayText(v));
        return Number.isNaN(n) ? null : n;
    };
    // See ../../docs/web-renderer.org for the exclusion of meta values from sort positions.
    function valueOrder(col) {
        const declared = col.values ? col.values.map(String).filter((v) => !META.test(v)) : null;
        if (declared && declared.length)
            return declared;
        if (col.type === "badge")
            return (col.badges || []).map((b) => String(b.value));
        return null;
    }
    const META = /^\*.+\*$/;
    const starless = (v) => (META.test(v) ? v.slice(1, -1) : v);
    const DECORATED = /^\[#(.*)\]$/;
    // Show priority decoration and match the undecorated value.
    const undecorated = (v) => {
        const m = DECORATED.exec(v);
        return m ? m[1] : v;
    };
    const meant = (v) => undecorated(starless(v));
    const opensWith = (lower, p) => lower.startsWith(p) || meant(lower).startsWith(p);
    const spells = (lower, p) => lower === p || meant(lower) === p;
    // The schema counts empty cells as active. Named active statuses require producer data.
    const ACTIVE_META = "*active*";
    const EMPTY_META = "*empty*";
    // See ../../docs/web-renderer.org for date comparisons and day words.
    const TODAY = "today";
    const DAY_WORDS = [[TODAY, 0], ["tomorrow", 1]];
    const DAY_WORD_LIST = DAY_WORDS.map((p) => p[0]);
    // Day words are reserved only for date columns.
    const reserved = (v, onDate) => META.test(v) || (onDate && DAY_WORD_LIST.indexOf(v) !== -1);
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
    function shiftOf(l) {
        const m = SHIFT.exec(l);
        if (!m)
            return null;
        return { base: l.slice(0, m.index),
            n: Number(m[2]) * (m[1] === "-" ? -1 : 1), unit: m[3] };
    }
    // A half-typed plus shift stays live. A trailing minus can belong to a date literal.
    const halfShift = (l) => HALF_SHIFT.test(l);
    // An empty base represents the bare shift relative to today.
    function shiftBase(p) {
        if (p === "")
            return "";
        if (DAY_WORD_LIST.indexOf(p) !== -1)
            return p;
        if (p === TODAY_META)
            return TODAY;
        return validDay(p) ? p : null;
    }
    // Keep the single space that separates a date from its time.
    function unspaced(v) {
        let out = "", last = "";
        for (let i = 0; i < v.length; i++) {
            const c = v[i];
            if (c === " " && !(DIGIT.test(last) && DIGIT.test(v[i + 1] || "")))
                continue;
            out += c;
            last = c;
        }
        return out;
    }
    // Fold a long unit only when the result parses as a shift, since today ends in a unit name.
    function unitFolded(l) {
        for (const [word, letter] of UNIT_WORDS) {
            if (!l.endsWith(word))
                continue;
            const short = l.slice(0, l.length - word.length) + letter;
            if (shiftOf(short))
                return short;
        }
        return l;
    }
    function dateValue(v) {
        const s = unspaced(v);
        // Comparison syntax takes precedence over range syntax.
        for (const op of CMPS)
            if (s.startsWith(op))
                return { op, lo: unitFolded(s.slice(op.length)), hi: "" };
        const at = s.indexOf(RANGE);
        if (at !== -1)
            return { op: RANGE, lo: unitFolded(s.slice(0, at)),
                hi: unitFolded(s.slice(at + RANGE.length)) };
        return { op: "", lo: unitFolded(s), hi: "" };
    }
    function compacted(v) {
        const d = dateValue(v);
        return d.op === RANGE ? d.lo + RANGE + d.hi : d.op + d.lo;
    }
    // Empty cells sit outside all date comparisons and ranges.
    const dated = (p) => (c) => c !== "" && p(c);
    // Less-than and greater-or-equal cut at the first instant. Less-or-equal and greater-than cut at the last.
    function cmpTest(op, d, c) {
        if (op === CMP_LT)
            return c < d;
        if (op === CMP_GE)
            return c >= d;
        if (op === CMP_LE)
            return c < d || c.startsWith(d);
        if (op === CMP_GT)
            return c > d && !c.startsWith(d);
        return false;
    }
    // Resolve day words in the reader's time zone against one captured date per query.
    function localDay(now) {
        const t = now || new Date();
        return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
    }
    const pad2 = (n) => String(n).padStart(2, "0");
    const isoDay = (y, m, d) => `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
    const leapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const lastDay = (y, m) => (m === 2 && leapYear(y) ? 29 : MONTH_DAYS[m - 1]);
    // Validate the calendar date separately from its lexical shape.
    function validDay(l) {
        const m = DAY_LIT.exec(l);
        if (!m)
            return false;
        const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        return mo >= 1 && mo <= 12 && d >= 1 && d <= lastDay(y, mo);
    }
    // Month and year shifts clip to the target month's last day.
    function shiftDay(base, n, unit) {
        const y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7));
        const d = Number(base.slice(8, 10));
        if (unit === "d" || unit === "w") {
            // Use UTC for day and week arithmetic across daylight-saving changes.
            const t = new Date(0);
            t.setUTCFullYear(y, m - 1, d); // set whole: a two-digit year stays itself
            t.setUTCDate(t.getUTCDate() + n * (unit === "w" ? 7 : 1));
            return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
        }
        const gm = y * 12 + (m - 1) + n * (unit === "y" ? 12 : 1);
        const ty = Math.floor(gm / 12), tm = gm - ty * 12 + 1;
        return isoDay(ty, tm, Math.min(d, lastDay(ty, tm)));
    }
    // Resolve day words through the same function in prefixes, ranges, and comparisons.
    function dayWord(w, today) {
        for (const [word, off] of DAY_WORDS)
            if (w === word)
                return shiftDay(today, off, "d");
        return w === TODAY_META ? today : "";
    }
    const dayIn = (base, today) => base === "" ? today : dayWord(base, today) || (validDay(base) ? base : "");
    function literalIn(l, today) {
        const s = shiftOf(l);
        if (!s)
            return dayWord(l, today) || l;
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
    const shapesView = (key) => key !== null && SHAPING_KEYS.indexOf(key) !== -1;
    const SORT_DIRS = { "": true, asc: true, desc: false };
    // Chaining in one token has the same precedence as writing successive sort tokens.
    const SORT_ARROW = "->";
    // Sort *none* deliberately overrides the view's seeded sort with an empty chain.
    const NONE_META = "*none*";
    function sortKeyOf(seg, known) {
        if (seg.indexOf(ALT) !== -1)
            return null;
        const at = seg.indexOf(":");
        const column = at === -1 ? seg : seg.slice(0, at);
        const dir = at === -1 ? "" : seg.slice(at + 1).toLowerCase();
        if (!column || !known(column) || !(dir in SORT_DIRS))
            return null;
        return { column, ascending: SORT_DIRS[dir], nullsFirst: false };
    }
    // Signed sort tokens contribute no sort keys.
    function sortSegments(tok) {
        return tok.negated || tok.added ? [] : tok.value.split(SORT_ARROW);
    }
    // The empty array means explicit unsorted. Null means no query-supplied order.
    function sortsIn(q, keys, known) {
        const chain = [];
        let none = false;
        for (const tok of parseQuery(q, keys)) {
            if (tok.key !== SORT_KEY)
                continue;
            for (const seg of sortSegments(tok)) {
                if (seg.toLowerCase() === NONE_META) {
                    none = true;
                    continue;
                }
                const k = sortKeyOf(seg, known);
                if (k && !chain.some((c) => c.column === k.column))
                    chain.push(k);
            }
        }
        if (chain.length)
            return chain; // a key that resolves outranks `*none*'
        return none ? chain : null; // the empty chain, or nothing said at all
    }
    function sortSegment(key) {
        return `${key.column}${key.ascending ? "" : ":desc"}`;
    }
    // Use the canonical single-token spelling when writing an order back to the query.
    function sortToken(chain) {
        return SORT_KEY + ":" + chain.map(sortSegment).join(SORT_ARROW);
    }
    const SUPERS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
    const superscript = (n) => String(n).split("").map((d) => SUPERS[Number(d)] || d).join("");
    // Preserve declared value order and append missing badge values.
    function domainValues(col) {
        const declared = col.values ? col.values.map(String) : null;
        const badges = col.type === "badge"
            ? (col.badges || []).map((b) => String(b.value)) : null;
        if (!declared)
            return badges;
        if (!badges)
            return declared;
        const named = new Set(declared.map((v) => v.toLowerCase()));
        return declared.concat(badges.filter((v) => !named.has(v.toLowerCase())));
    }
    // Derived columns still offer the schema's empty-cell meta.
    function declaredMetas(col) {
        return (col.values || []).map(String).filter((v) => META.test(v));
    }
    // Less-than over raw cell values for a column (mirrors table-view.el).
    function comparator(col) {
        const compare = col.compare;
        if (compare === "number" || compare === "numeric")
            return (a, b) => (asNumber(a) ?? Infinity) - (asNumber(b) ?? Infinity);
        if (compare === "natural" || compare === "version")
            return (a, b) => displayText(a).localeCompare(displayText(b), undefined, { numeric: true });
        if (compare === "string" || compare === "text")
            return (a, b) => displayText(a).localeCompare(displayText(b));
        const order = valueOrder(col);
        if (order) {
            const pos = (v) => {
                const i = order.indexOf(displayText(v));
                return i === -1 ? order.length : i;
            };
            return (a, b) => pos(a) - pos(b);
        }
        if (col.type === "number")
            return (a, b) => (asNumber(a) ?? Infinity) - (asNumber(b) ?? Infinity);
        return (a, b) => displayText(a).localeCompare(displayText(b));
    }
    const OVERSCAN = 15; // rows rendered above and below the viewport
    const SAMPLE = 40; // non-empty cells a column's shape is read off
    const SHAPED = 2; // of them that have to carry the shape
    const ROW_H = 30; // row height until a rendered row can be measured
    const CELL_PAD = 24; // a cell's horizontal padding, both sides
    // See ../../docs/web-renderer.org for badge padding.
    const PILL_PAD = 17; // a badge pill's ground, both sides, in px
    const BOX_CH = 3; // the gutter's glyph, `[X]', in characters
    // See ../../docs/web-renderer.org for column and suggestion width limits.
    const COL_MAX_CH = 40; // ceiling on a sized column, in characters
    const TITLE_MIN_CH = 40; // the fill column's floor, in characters
    // See ../../docs/web-renderer.org for the unit used to measure and cut whole values.
    const TAG_EM = 0.92; // the tag type's size, as a share of the table's
    const DEBOUNCE = 120; // ms of quiet before a filter keystroke re-renders
    const SETTLE = 200; // ms of quiet before the rows are taken to have settled
    const LONG_PRESS = 500; // ms of a still finger before it means the row action
    const PRESS_SLOP = 10; // px of drift that makes it a scroll instead
    const EASE = 0.3; // fraction of the remaining scroll covered per frame
    const SNAP_PX = 0.5; // closer than this and the ease is over
    const CRUMB_MAX = 4; // crumb chips drawn before the oldest collapse
    function tagsCh(cell) {
        const tags = tagsIn(cell);
        return tags.length ? Math.ceil(tagsWide(tags) * TAG_EM) : cell.length;
    }
    const tagRoom = (ch) => Math.floor(ch / TAG_EM);
    const idle = (cb) => typeof requestIdleCallback === "function" ? requestIdleCallback(cb) : setTimeout(cb, 0);
    const frame = (cb) => typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb)
        : setTimeout(cb, 16);
    let styleInjected = false;
    function injectStyle() {
        if (styleInjected)
            return;
        styleInjected = true;
        // See ../../docs/web-renderer.org for palette and contrast invariants.
        const FROST = "#D0E1F9";
        const FLAG = "#E74C3C";
        const WARN = "#FFA500";
        const COL = "#DDFFDD";
        const LINK_LIGHT = "#286388";
        const LINK_DARK = "#7CC9F8";
        const POINT_LIGHT = "#005A8D";
        const POINT_DARK = "#FFC777";
        const lightPalette = `
  --tv-fg:#000000;
  --tv-muted:#565F60;
  --tv-bg:#FFFFFF;
  --tv-alt:#F8F8FF;
  --tv-border:#E3E6EA;
  --tv-accent:#31769F;
  --tv-sel:#FFD600;
  --tv-point:${POINT_LIGHT};
  --tv-hover:#FAFAFA;
  --tv-link:${LINK_LIGHT};
  --tv-veil:#00000066;
  --tv-shadow:#00000033;
  --tv-chip-wash:45%;
  --tv-chip-edge:95%;
  --tv-mark-wash:8%;
  --tv-flag-wash:8%;
  --tv-col-wash:35%;
  --tv-sort-wash:52%;
  --tv-cols-wash:52%;`;
        const darkPalette = `
  --tv-fg:#FFFFFF;
  --tv-muted:#A4C2EB;
  --tv-bg:#000000;
  --tv-alt:#21252B;
  --tv-border:#2a2d3d;
  --tv-accent:#4CB5F5;
  --tv-sel:#373D4F;
  --tv-point:${POINT_DARK};
  --tv-link:${LINK_DARK};
  --tv-hover:#1F1F1F;
  --tv-veil:#00000099;
  --tv-shadow:#00000077;
  --tv-chip-wash:18%;
  --tv-chip-edge:34%;
  --tv-mark-wash:30%;
  --tv-flag-wash:30%;
  --tv-col-wash:8%;
  --tv-sort-wash:18%;
  --tv-cols-wash:18%;`;
        const css = `
/* Both palettes are the author's Emacs theme, mapped role for role from its
   default faces for dark, its light-* block for light. The light muted ink
   and link keep their hues at a strength that clears 4.5:1 on the gold
   cursor. The light accent keeps its hue and clears 4.5:1 on white.
   The selected row takes the theme's own highlight (light-golden #FFD600),
   which a host may override like any other token -- the cursor row is one
   role and a consumer draws it in one hue wherever it appears.

   Borders are the exception and stay hairlines: they carry no information, so
   contrast is not a goal for them and a visible rule only adds noise. Light
   keeps the quiet #E3E6EA (1.25:1 on white) rather than the theme's #BDC3C7,
   and dark takes #2a2d3d over the theme's #223959 (1.54:1 against true black
   against 1.80:1) — the quieter of the two. Every rule is 1px. */
/* THE PALETTE IS A DEFAULT, at zero specificity (:where), so a host that
   themes this widget wins with an ordinary rule whatever order the two
   stylesheets land in -- this one is injected into <head> at mount time, which
   is after a served page's own. The custom properties ARE the theming API;
   these are the values a consumer who declares none gets. Everything below
   this block is layout and keeps its specificity. */
:where(.tv-root){${lightPalette}
  --tv-frost:${FROST};
  --tv-flag:${FLAG};
  --tv-warn:${WARN};
  --tv-col:${COL};
}
.tv-root{
  color:var(--tv-fg);
  background:var(--tv-bg);
  font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  border:1px solid var(--tv-border);
  border-radius:8px;
  overflow:hidden;
  display:flex;
  flex-direction:column;
  max-height:100%;
}
@media (prefers-color-scheme:dark){
  :where(.tv-root){${darkPalette}
  }
}
:where(:root[data-theme="dark"] .tv-root){${darkPalette}
}
:where(:root[data-theme="light"] .tv-root){${lightPalette}
}
.tv-bar{
  display:flex;
  align-items:center;
  gap:10px;
  padding:8px 12px;
  border-bottom:1px solid var(--tv-border);
  flex-wrap:wrap;
}
.tv-title{
  font-weight:600;
  font-size:14px;
  margin-right:auto;
}
.tv-filter{
  font:inherit;
  padding:4px 8px;
  border:1px solid var(--tv-border);
  border-radius:6px;
  background:var(--tv-bg);
  color:var(--tv-fg);
  min-width:140px;
}
/* THE IN-CELL EDITOR fills the cell it stands in, its accent edge the one sign
   it is an input and not the drawn value. */
.tv-cell-edit[type="checkbox"],.tv-cell-checkbox{
  width:1em; height:1em; margin:0; accent-color:var(--tv-accent);
}
.tv-cell-edit{
  font:inherit;
  box-sizing:border-box;
  width:100%;
  padding:0;
  margin:0;
  border:none;
  outline:2px solid var(--tv-accent);
  outline-offset:-2px;
  background:var(--tv-bg);
  color:var(--tv-fg);
}
.tv-root input.tv-cell-switch{
  appearance:none; -webkit-appearance:none; position:relative; display:inline-block;
  width:36px; height:22px; padding:0; margin:0; vertical-align:middle;
  border:0; border-radius:20px; background:var(--tv-border); outline:none;
  box-shadow:inset 0 0 0 1px #00000005; cursor:pointer;
  transition:background .16s;
}
.tv-root input.tv-cell-switch::before{
  content:""; position:absolute; left:2px; top:2px; width:18px; height:18px;
  border-radius:50%; background:#fff; box-shadow:0 1px 3px #0003;
  transition:transform .16s;
}
.tv-root input.tv-cell-switch:checked{background:#34c759}
.tv-root input.tv-cell-switch:checked::before{transform:translateX(14px)}
.tv-root input.tv-cell-switch:focus-visible{outline:2px solid var(--tv-accent);outline-offset:3px}
.tv-root input.tv-cell-switch:disabled{cursor:default;opacity:.65}
@media(prefers-reduced-motion:reduce){.tv-root input.tv-cell-switch,.tv-root input.tv-cell-switch::before{transition:none}}
/* Quiet enough to be read past, not so quiet it cannot be read. Firefox dims
   placeholders on top of the colour, which is what the opacity is undoing. */
.tv-filter::placeholder{
  color:var(--tv-muted);
  opacity:1;
}
.tv-filter-wrap{
  position:relative;
  display:flex;
}
/* A LEADING NEGATION IS AN OPERATOR, not punctuation the reader has to decode.
   The input keeps the literal minus -- parsing, selection, completion and query
   delivery all continue to read the same bytes -- while this badge covers its
   glyph and leaves the caret at the operand.  Text and shape carry the meaning;
   the bad hue is confirmation rather than the only cue. */
.tv-filter-neg{
  display:none;
  position:absolute;
  z-index:2;
  inset:1px auto 1px 1px;
  width:43px;
  align-items:center;
  justify-content:center;
  border-right:1px solid var(--tv-flag);
  border-radius:5px 0 0 5px;
  background:color-mix(in srgb,var(--tv-flag) var(--tv-flag-wash),var(--tv-bg));
  color:var(--tv-fg);
  font-size:10px;
  font-weight:700;
  letter-spacing:.06em;
  pointer-events:none;
}
.tv-filter-wrap.tv-negating .tv-filter-neg{
  display:flex;
}
.tv-filter-wrap.tv-negating .tv-filter{
  padding-left:50px;
  text-indent:-1ch;
  border-color:var(--tv-flag);
}
/* Omnibox: the filter is the bar's one control, and it takes the width the
   title was holding. The dropdown hangs under the whole of it. */
.tv-omni .tv-bar{
  gap:8px;
  padding:10px 12px;
}
.tv-omni .tv-filter-wrap{
  flex:1 1 auto;
}
.tv-omni .tv-filter{
  flex:1 1 auto;
  font-size:15px;
  padding:7px 11px;
}
/* Its own row under the box, and no gap at all when nothing is applied. The
   suggestion list is positioned and z-indexed, so it lays over this rather
   than being pushed down by it. A SUMMONED mount's strip is the same strip
   however the box is docked — the row is there whether or not the box is. */
.tv-omni > .tv-chips,.tv-pal > .tv-chips,.tv-summon > .tv-chips{
  padding:8px 12px;
  border-bottom:1px solid var(--tv-border);
}
/* Palette: the control is summoned, not resident. The veil dims the page and
   the panel sits in the upper third, where a minibuffer or a Telescope prompt
   sits — near the eye rather than centred in it. 90/91 leaves 100/101 free for
   a consumer's own modal, so a materialize sheet still wins over this. */
.tv-veil{
  position:fixed;
  inset:0;
  z-index:90;
  background:var(--tv-veil);
  display:flex;
  justify-content:center;
  align-items:flex-start;
  padding-top:18vh;
}
.tv-panel{
  z-index:91;
  width:min(560px,80vw);
  padding:10px;
  border-radius:8px;
  background:var(--tv-alt);
  border:1px solid var(--tv-border);
  box-shadow:0 10px 30px var(--tv-shadow);
}
.tv-panel .tv-filter{
  font-size:15px;
  padding:7px 11px;
  width:100%;
}
/* The applied filter's identity: the theme's frost, washed over whatever the
   page's ground is, with ordinary foreground for ink. Why frost and why a wash
   rather than the solid it was: CHANGELOG, "chips are a frost wash".

   IT IS THE SUMMONED MOUNT'S, whichever dock the box landed in: where the box
   is away until it is called for, the strip is the only standing evidence of
   the query, and it is coloured to carry that. The picker declines all four
   voices — it sits in someone else's chrome, which owns the page's colour.
   ONE CLASS DEEP, every one of them: the .tv-chips .tv-chip-muted rule below
   is what keeps a crumb quiet, and a selector heavier than that one outranks
   it. */
.tv-pal .tv-chip,.tv-summon .tv-chip{
  color:var(--tv-fg);
  background:color-mix(in srgb,var(--tv-frost) var(--tv-chip-wash),transparent);
  border-color:color-mix(in srgb,var(--tv-frost) var(--tv-chip-edge),transparent);
}
/* Sort chips use the column header's pale green and the same shape, text,
   and removal control as filter chips. ordersRows limits the wash to
   tokens the renderer accepts as an order. */
.tv-pal .tv-chip-sort,.tv-summon .tv-chip-sort{
  background:color-mix(in srgb,var(--tv-col) var(--tv-sort-wash),transparent);
  border-color:color-mix(in srgb,var(--tv-col) var(--tv-chip-edge),transparent);
}
/* THE ARROWS ARE DRAWN, not spelled. A chained sort chip carries "->" between
   its columns and the renderer's face is monospace, so a coding font with
   contextual alternates (JetBrains Mono, Fira Code, Cascadia) ligates the pair
   into one arrow and the chip reads as the chain it is. Asked for explicitly
   because it is a fact about this chip rather than a default to inherit: a page
   that turns ligatures off wholesale would otherwise turn this one off with
   them, and a face without the alternate loses nothing but the join. */
.tv-chip-sort{
  font-variant-ligatures:contextual;
}
/* THE COLUMNS CHIP WEARS THE LINK HUE — the third chip voice: frost is the
   applied filter, the column band is the order, and the accent-derived link
   colour marks the token that shapes what the table SHOWS. Same shape, same
   edge rule, same wash arithmetic as the sort chip, one hue over. Only a
   token that names at least one column wears it — "showsColumns" is that
   test — so the half-typed "columns:" keeps the ordinary chip. */
.tv-pal .tv-chip-cols,.tv-summon .tv-chip-cols{
  background:color-mix(in srgb,var(--tv-link) var(--tv-cols-wash),transparent);
  border-color:color-mix(in srgb,var(--tv-link) var(--tv-chip-edge),transparent);
}
.tv-pal .tv-chip-view,.tv-summon .tv-chip-view{
  background:color-mix(in srgb,var(--tv-accent) var(--tv-cols-wash),transparent);
  border-color:color-mix(in srgb,var(--tv-accent) var(--tv-chip-edge),transparent);
}
.tv-pal .tv-chip:not(.tv-chip-muted):hover,
.tv-summon .tv-chip:not(.tv-chip-muted):hover{
  border-color:var(--tv-accent);
  color:var(--tv-accent);
}
.tv-chips{
  display:flex;
  flex-wrap:wrap;
  gap:5px;
  align-items:center;
}
/* One silhouette, spelled once, for every chip in the strip: a live filter
   token and a crumb. What each of them then respells is ink, ground and
   cursor. */
.tv-chip{
  display:inline-flex;
  align-items:center;
  gap:5px;
  padding:1px 4px 1px 8px;
  border-radius:999px;
  font-size:12px;
  cursor:pointer;
  color:var(--tv-fg);
  border:1px solid var(--tv-border);
  background:var(--tv-alt);
}
.tv-chip:not(.tv-chip-muted):hover{
  border-color:var(--tv-accent);
  color:var(--tv-accent);
}
/* The same operator face survives commit.  Its source token remains minus-led
   in the chip model; only the face drops the punctuation for a word a glance
   can read. */
.tv-pal .tv-chip-negated,.tv-summon .tv-chip-negated,.tv-chip-negated{
  background:color-mix(in srgb,var(--tv-flag) var(--tv-flag-wash),transparent);
  border-color:color-mix(in srgb,var(--tv-flag) var(--tv-chip-edge),transparent);
}
.tv-chip-neg{
  color:var(--tv-fg);
  font-size:9px;
  font-weight:700;
  letter-spacing:.05em;
}
/* A crumb: where the reader came FROM. Same silhouette and same edge as the
   live chip beside it, so the strip reads as one row: the rule respells no
   border at all, which leaves a crumb wearing whatever chip rule reaches it —
   frost-tinted inside the palette, the plain hairline outside it. The right
   padding goes back to the left's wherever the chip's padding is spelled, the
   remove mark being what a live chip is lopsided for. Inertness is carried by
   the cursor and by the hover rules declining to select a crumb, so hovering
   one moves nothing.

   Ink and ground are the whole difference: --tv-muted instead of the
   foreground, the page's own ground instead of the chip panel's. The ink is
   the floor that binds, as everywhere else here. --tv-muted is the tag ink and
   the ground is --tv-bg, which is what a transparent chip is drawn on in every
   mode, so it clears 4.5:1 in both themes (light 5.1, dark 11.5) while sitting
   quieter than a live chip's ink does on its own ground (19.9 and 15.4).
   Spelled with the row it lives in so it outranks the palette's own chip rule,
   the one other place a chip's ground is set.

   AND IT IS STRUCK THROUGH, because a crumb is a query that is NO LONGER IN
   FORCE: the mute alone says quiet, where the rule says the tokens under it
   are not narrowing anything on screen. A drill -- glance's shell binds it to
   the @ key -- leaves
   the whole query it came from standing in the strip, and a reader has to be
   able to tell it from the one that is applied at a glance. */
.tv-chips .tv-chip-muted{
  color:var(--tv-muted);
  background:transparent;
  cursor:default;
  padding-right:8px;
  text-decoration:line-through;
}
.tv-chip-x{
  font-style:normal;
  opacity:.55;
  padding:0 3px;
}
.tv-chip:hover .tv-chip-x{
  opacity:1;
}
/* The pin button-badge: far edge of the strip, dim until it is true. */
.tv-pin{
  cursor:pointer;
  opacity:.35;
  font-size:12px;
  line-height:1.4;
  user-select:none;
  filter:grayscale(1);
}
.tv-pin:hover{
  opacity:.7;
}
.tv-pin.tv-pinned{
  opacity:1;
  filter:none;
}
/* The suggestion list hangs under the box, over the table. .tv-root clips with
   overflow:hidden, so it scrolls internally rather than growing past it. */
.tv-ac{
  position:absolute;
  top:100%;
  left:0;
  min-width:100%;
  z-index:5;
  margin-top:2px;
  max-height:min(288px,40vh);
  overflow-y:auto;
  background:var(--tv-bg);
  border:1px solid var(--tv-border);
  border-radius:6px;
  box-shadow:0 4px 12px var(--tv-shadow);
}
.tv-ac-item{
  display:flex;
  justify-content:space-between;
  align-items:baseline;
  gap:14px;
  padding:3px 10px;
  white-space:nowrap;
  cursor:pointer;
  color:var(--tv-fg);
}
.tv-ac-n{
  color:var(--tv-muted);
  font-variant-numeric:tabular-nums;
}
/* An offer that is free text rather than a predicate says so where the counts
   are, in the ink the counts wear: it annotates the row, and no row carries
   both. */
.tv-ac-aside{
  color:var(--tv-muted);
}
/* A producer meta names a set only the producer can enumerate, and reads as
   the notation it is rather than as a value beside the concrete ones. */
.tv-ac-dim{
  opacity:.6;
  font-style:italic;
}
.tv-ac-note{
  padding:5px 10px;
  border-top:1px solid var(--tv-border);
  color:var(--tv-muted);
  font-size:11px;
  white-space:nowrap;
}
.tv-ac-item:hover{
  background:var(--tv-hover);
  color:var(--tv-accent);
}
/* The theme's own selections (ivy-current-match, company-tooltip-selection)
   are full-strength golden with bold weight and the default foreground — an
   accent-coloured label on that ground would be unreadable. */
.tv-ac-on{
  background:var(--tv-sel);
  color:var(--tv-fg);
  font-weight:600;
}
/* THE SCROLLER SCROLLS AND DRAWS NO BAR. The rows are driven by key and by
   wheel, so the bar is a stripe of chrome that carries nothing the header and
   the count do not already say — and a classic bar takes LAYOUT WIDTH, which
   the fill column then loses and the sideways scroll begins a bar's width
   early. Both spellings: Firefox reads the property, Chromium the pseudo. */
.tv-scroll{
  overflow:auto;
  position:relative;
  scrollbar-width:none;
}
.tv-scroll::-webkit-scrollbar{
  width:0;
  height:0;
}
/* THE DOCK: A SUMMONED BOX COMES ON THE CHIP STRIP'S OWN ROW, a grid row the
   two share — the chips take their width, the box takes the slack — rather than
   a second stripe of chrome over the table or an overlay across it. The row is
   the strip's whether or not the box is in it, so summoning moves nothing but
   the box appearing beside the chips: tv-typing is that summons, put on
   before the focus (display:none takes no keys) and taken off by the blur.
   Every mount that docks wears these, the tv-inline picker included. The table
   row takes spare height, so a compact table begins directly below the strip. */
.tv-dock{
  display:grid;
  grid-template-columns:auto minmax(0,1fr) auto;
  grid-template-rows:auto minmax(0,1fr) auto;
  align-items:center;
}
/* One hairline under the strip, and it is the scroller's own top edge. */
.tv-dock > .tv-chips{
  grid-area:1 / 1;
  border-bottom:none;
}
.tv-dock > .tv-chips:empty{
  display:none;
}
.tv-dock > .tv-bar{
  grid-area:1 / 2;
  display:none;
}
.tv-dock > .tv-pin{
  grid-area:1 / 3;
  margin-right:12px;
}
.tv-dock.tv-typing > .tv-bar{
  display:flex;
}
.tv-dock.tv-persistent-filter > .tv-bar{
  display:flex;
}
.tv-dock > .tv-scroll{
  grid-area:2 / 1 / 2 / -1;
  border-top:1px solid var(--tv-border);
}
/* THE HINT LINE IS THE THIRD ROW, spanning both columns. A picker has none, and
   a mount that keeps its page furniture has to say where this one goes: an
   auto-placed hint takes the first free cell, which carries its top edge across
   one column of the two. */
.tv-dock > .tv-hint{
  grid-area:3 / 1 / 3 / -1;
}
/* THE ROW DOES NOT GROW WHEN THE BOX ARRIVES: the strip's own padding is the
   air the box is centred in, so the table under it does not jump 8px down on
   every summons. The right edge keeps the strip's rhythm; the left is the
   chips' own right padding, already there. */
.tv-dock.tv-summon > .tv-bar{
  padding:0 12px 0 0;
  border-bottom:none;
}
.tv-dock.tv-summon .tv-filter-wrap{
  flex:1 1 auto;
}
.tv-dock.tv-summon .tv-filter{
  flex:1 1 auto;
}
/* The row is centred, which the table declines: it takes the row it was given
   and scrolls inside it. */
.tv-dock.tv-summon > .tv-scroll{
  align-self:stretch;
  min-height:0;
}
/* INLINE: the host has already drawn the box, so the mount brings none of its
   own, caps its window and marks no order — a picker is chosen from, not sorted.
   ITS BOX IS SUMMONED, NOT RESIDENT, and the dock above is where it lands; what
   is left here is the compact furniture, the small face included. */
.tv-inline{
  border:none;
  border-radius:0;
}
.tv-inline .tv-scroll{
  max-height:calc(12 * 2.05em);
}
.tv-inline.tv-dock > .tv-scroll{
  align-self:start;
}
.tv-inline th .tv-arrow{
  display:none;
}
.tv-inline > .tv-chips{
  padding:5px 8px;
}
.tv-inline > .tv-bar{
  padding:5px 8px 5px 0;
}
.tv-inline .tv-filter{
  font-size:12px;
  padding:2px 6px;
}
.tv-table{
  border-collapse:collapse;
  width:100%;
}
/* THE TITLE COLUMN FILLS; EVERY OTHER COLUMN IS EXACTLY ITS CONTENT, AS IT WAS
   FITTED — once per view, and never from content after that. A draft typed into
   and a row arriving with a longer value both move 0px; a query change refits
   (fitColumns), and so does a window resize.
   table-layout:fixed is what makes that real. Under auto a col width is a hint
   and the browser hands the window's slack to every column in proportion, so
   the gutter and the date columns grew with the window while the one column
   whose text runs long stayed as narrow as the rest. Fixed makes the col
   widths authoritative and leaves the ONE column carrying no width — the
   title's — to take what the others left; it is also what lets text-overflow
   reach a cell at all. The table keeps a min-width, written by applyWidths, so
   a window narrower than the sized columns plus the title's floor scrolls
   sideways, which is what overflow:auto on the scroller already did. A view
   with no title column has nothing to fill with and keeps the auto layout. */
.tv-table.tv-fill{
  table-layout:fixed;
}
/* A capped column, and a title narrower than its own text, end in an ellipsis
   rather than spilling under the column beside them. The gutter stays out of
   it: its glyph is exactly its width, so a rounding hair would eat the ]. */
.tv-fill th:not(.tv-box),.tv-fill td:not(.tv-box){
  overflow:hidden;
  text-overflow:ellipsis;
}
.tv-fill td.tv-fit-content{
  text-overflow:clip;
}
/* A header never widens its column: the cells set the width and a longer
   header is squeezed into it. What gets squeezed is the
   WORD — the pair is a flex row, the word shrinks to an ellipsis (min-width:0
   is what lets a flex item go under its own text) and the mark declines to
   shrink at all, so a sorted column always still says which way it is sorted
   and where it sits in the chain. The row is a span inside the cell rather
   than the cell itself because display:flex on a table-cell stops it being
   one. Nothing here fires without .tv-fill: with no column to fill, the header
   is paid for in the width and there is nothing to squeeze. */
/* WHAT A READER SCANS IS THE COLUMN OF WORDS, not the column of grounds. A pill
   sets its text in from the cell edge by its own padding, so a badge column's
   HEADER is set in by the same amount and the first letters line up: State over
   TODO, # over [#A]. The mark keeps the right edge, the padding riding on the
   flex row rather than on the cell. */
.tv-fill th.tv-badge .tv-hd{
  padding-left:var(--tv-pill-pad, 8px);
}
.tv-fill th .tv-hd{
  display:flex;
  align-items:baseline;
  min-width:0;
}
.tv-fill th .tv-hn{
  overflow:hidden;
  text-overflow:ellipsis;
  min-width:0;
}
.tv-fill th .tv-arrow{
  flex:none;
}
.tv-hd.tv-typed{
  display:inline-flex;
  position:relative;
  padding-bottom:13px;
}
.tv-vt{
  position:absolute;
  right:0;
  bottom:0;
  left:0;
  overflow:hidden;
  color:var(--tv-muted);
  font-size:.75em;
  font-weight:400;
  line-height:1.15;
  text-align:left;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.tv-fill th.tv-badge .tv-vt{
  left:var(--tv-pill-pad, 8px);
}
.tv-right .tv-vt{
  text-align:right;
}
/* A flex row does not take the cell's text-align, so the one alignment a
   column can declare is restated as the row's own. The CELLS are untouched —
   nothing made them flex — so this is the header catching up with them. */
.tv-fill th.tv-right .tv-hd{
  justify-content:flex-end;
}
/* The gutter's own measure and nothing over it: [X] is three characters, and
   24px is the cell padding both sides. The slack it used to carry was the auto
   layout's share of the window, which the fixed layout above no longer hands
   it. Written on the col because a cell's width is not what fixed layout
   reads, and for the same reason the coarse-pointer target below has to be
   restated here as a width — the min-width on the cell is inert under it. */
.tv-fill col.tv-gut{
  width:calc(3ch + 24px);
}
.tv-table.tv-details,.tv-details tbody{display:block;width:100%;}
.tv-details colgroup,.tv-details thead,.tv-details td.tv-detail:empty{display:none;}
.tv-table.tv-details tbody tr{display:grid;grid-template-columns:var(--tv-row-tracks);gap:3px 16px;padding:9px 10px;}
.tv-table.tv-details tbody td{display:block;min-width:0;padding:0;border:0;overflow:hidden;text-overflow:ellipsis;}
.tv-table.tv-details tbody td.tv-detail{grid-column:var(--tv-detail-start,1) / -1;order:1;white-space:normal;overflow-wrap:anywhere;color:var(--tv-muted);font-size:.8em;line-height:1.45;}
.tv-table.tv-icons tbody tr::before{content:"";grid-column:var(--tv-icon-column);grid-row:1 / span var(--tv-icon-rows);align-self:center;width:var(--tv-icon-size,36px);height:var(--tv-icon-size,36px);background:var(--tv-row-icon,url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='36' viewBox='0 0 36 36'%3E%3Crect x='3' y='3' width='30' height='30' rx='7' fill='%238995a2'/%3E%3Cpath d='M11 11h6v6h-6zm8 0h6v6h-6zm-8 8h6v6h-6zm8 0h6v6h-6z' fill='%23edf0f4'/%3E%3C/svg%3E")) center / contain no-repeat;pointer-events:none;}
.tv-table th,.tv-table td{
  padding:5px 12px;
  text-align:left;
  white-space:nowrap;
  border-bottom:1px solid var(--tv-border);
}
/* AN EMPTY CELL STILL FORMS A LINE BOX. A td with no text has no inline
   content and collapses to its padding, so a row whose cells are all empty --
   a property just added, a record awaiting its first edit -- stood a third
   the height of its neighbours, and an overlay anchored to its rect squashed
   with it. A zero-width space costs nothing visible and holds the line. */
.tv-table td:empty::after{
  content:"\\200B";
}
.tv-table th{
  position:sticky;
  top:0;
  background:var(--tv-bg);
  font-weight:600;
  color:var(--tv-muted);
  user-select:none;
  z-index:1;
}
.tv-table th.tv-sortable{
  cursor:pointer;
}
.tv-table th.tv-sortable:hover{
  color:var(--tv-accent);
}
.tv-table td.tv-right,.tv-table th.tv-right{
  text-align:right;
  font-variant-numeric:tabular-nums;
}
.tv-table tbody tr.tv-alt{
  background:var(--tv-alt);
}
/* A marked row's ground: the muted ink washed over the page's. It REPLACES the
   zebra rather than layering over it — one background slot, and a mark outranks
   a stripe — and it is neither of the washes that already say something, frost
   being the applied filter and --tv-sel the cursor. The cursor's rule follows
   this one, so a row that is both reads as the cursor and keeps its checked
   box. The tag ink is --tv-muted too, so its contrast on the wash must stay
   above 4.5:1. */
.tv-table tbody tr.tv-marked{
  background:color-mix(in srgb,var(--tv-muted) var(--tv-mark-wash),transparent);
}
/* A flagged row: the flag red washed over the page's ground, the same one-slot
   rule the mark follows. It sits between them in source order, which IS the
   precedence — cursor over flag over mark over zebra — because all four write
   the one background slot at the one specificity. Both washes keep
   --tv-muted above 4.5:1. */
.tv-table tbody tr.tv-flagged{
  background:color-mix(in srgb,var(--tv-flag) var(--tv-flag-wash),transparent);
}
.tv-table tbody tr.tv-sel{
  background:var(--tv-sel);
}
/* The background is one slot and the cursor wins it, so a flagged row under
   the cursor would otherwise stop saying it is flagged. The edge is a second
   channel that no other state writes: it survives every combination, which is
   what keeps the state readable rather than merely painted. */
.tv-table tbody tr.tv-flagged td:first-child{
  box-shadow:inset 3px 0 0 var(--tv-flag);
}
.tv-mark-edge .tv-table tbody tr.tv-marked td:first-child{
  box-shadow:inset 3px 0 0 var(--tv-accent);
}
.tv-mark-edge .tv-table tbody tr.tv-marked.tv-flagged td:first-child{
  box-shadow:inset 3px 0 0 var(--tv-accent),inset 6px 0 0 var(--tv-flag);
}
/* A PRODUCER'S OWN ROW SAYS SO IN THREE CHANNELS, hue being none of them on its
   own: the ACCENT EDGE down its left, the DASHED RULE fencing it off the rows it
   stands among, and GHOST INK -- muted and italic -- over the cells it was
   handed rather than typed. The cell grounds are cleared with it: the row is no
   data, so no wash that says something about a row may speak for it. */
.tv-table tbody tr.tv-producer>td{
  color:var(--tv-muted);
  font-style:italic;
  background-color:transparent;
  border-top:1px dashed var(--tv-border);
  border-bottom:1px dashed var(--tv-border);
}
.tv-table tbody tr.tv-producer>td:first-child{
  box-shadow:inset 3px 0 0 var(--tv-accent);
}
/* A badge it was handed is ghosted like the ink beside it; the pill's hue rides
   an inline custom property, so the dimming is all that is left to say it. */
.tv-table tbody tr.tv-producer .tv-pill{
  opacity:.6;
}
/* The open editor is the reader's own line and stands upright in the ghost. */
.tv-table tbody tr.tv-producer .tv-cell-edit{
  font-style:normal;
  color:var(--tv-fg);
}
/* A REFUSED ROW SAYS WHAT IT WANTS: the word leads the note in its last cell,
   and the two channels that fence the row off turn warn. */
.tv-table tbody tr.tv-producer.tv-refused>td{
  border-top-color:var(--tv-warn);
  border-bottom-color:var(--tv-warn);
}
.tv-table tbody tr.tv-producer.tv-refused>td:first-child{
  box-shadow:inset 3px 0 0 var(--tv-warn);
}
/* The gutter is chrome, the way the pager is: a fixed leading box that no
   producer sent and no width measurement sees. It is the CHECKBOX's alone —
   the flag's edge rides the row's FIRST cell whichever that is (the gutter
   under marks, the first data cell without them), so a mount that flags
   without marking pays no empty leading column.

   The checkbox is the MARKING table's alone, which is what .tv-marking on the
   root says. Blank header, org's own checkbox for a
   cell, and the box brightens on the rows it is checked on. The glyph is drawn
   from the row's class rather than written into the cell, so the state has one
   home: the class the row already carries. */
.tv-table th.tv-box,.tv-table td.tv-box{
  width:3ch;
  color:var(--tv-muted);
  user-select:none;
}
.tv-mark-gutter .tv-table td.tv-box{
  cursor:pointer;
}
.tv-mark-gutter .tv-table td.tv-box::before{
  content:"[ ]";
}
.tv-mark-gutter .tv-table tbody tr.tv-marked td.tv-box{
  color:var(--tv-fg);
}
.tv-mark-gutter .tv-table tbody tr.tv-marked td.tv-box::before{
  content:"[X]";
}
/* The selection is the row, and it crossfades in place — no overlay to keep in
   step with the rows underneath it. */
.tv-table tbody tr,.tv-table tbody td{
  transition:background-color .08s ease-out,
  box-shadow .08s ease-out;
}
.tv-calm .tv-table tbody tr,.tv-calm .tv-table tbody td{
  transition:none;
}
/* THE CURSOR IS A ROW AND A CELL WITHIN IT, and the rows carry nothing else.
   The cell is a 1px inset outline in --tv-point — the page's own point ink,
   #005A8D light and #FFC777 dark — over no ground at all: no radius, no
   border, the cell's own rect. The body draws no column band; tv-colsel is
   still stamped on every body cell of the column for tests and callers and
   dresses nothing.

   THE HEADER'S WASH IS THE COLUMN LOCATOR off the row: the pale green mixed into
   the page's ground rather than laid over it, arrived at opaquely because the
   header is sticky and rows scroll under it. Its strength is measured against
   the grounds it can land on, a locator staying quieter than a state.

   THE CELL WRITES NO BACKGROUND SLOT, which is what makes it free of
   "one gold at a time" (docs/invariants.md): a ring cannot stack with the
   cursor row's gold, with the mark, flag or zebra washes, and it needs no
   contrast budget from the ground under it. The ground-on-ground cell this
   replaced had to be held at 9% in dark — one point more put the tag ink under
   4.5:1 on the cursor row — and the ring has no such ceiling. */
.tv-table th.tv-colsel{
  background:color-mix(in srgb,var(--tv-col) var(--tv-col-wash),var(--tv-bg));
}
.tv-table tbody td.tv-cell-sel{
  outline:1px solid var(--tv-point);
  outline-offset:-1px;
  background:transparent;
}
/* WHAT A LINK LOOKS LIKE, spelled once for the two places one is drawn: the
   anchor a cell's own Org markup produces, and the whole title cell of a row a
   producer marked linked. One declaration, so a title that is half markup and
   half plain words comes out ONE colour — it used to come out two, the markup
   in the accent and the words in body ink under a cell-wide underline.
   The only state on this table written in TEXT rather than in a ground: the
   four row washes and the two selection bands all write backgrounds, so this
   contests none of them and reads through every combination — a linked row
   under the cursor, with the column band across that very cell, is still a
   link. Which is what --tv-link is measured on: every one of those grounds,
   4.5:1 on all of them, rather than the page alone. */
.tv-link,.tv-table tbody td.tv-linked{
  color:var(--tv-link);
  text-decoration:underline;
  text-underline-offset:2px;
}
.tv-doctor{
  display:inline-flex;
  align-items:center;
  padding:3px;
  border:1px solid transparent;
  border-radius:5px;
  color:var(--tv-doctor-ink);
  background:var(--tv-doctor-bg);
  font:inherit;
  font-size:.82em;
  line-height:1.5;
  white-space:nowrap;
  cursor:pointer;
}
.tv-doctor::before{content:"";width:12px;height:12px;flex:none;background:currentColor;mask:var(--tv-doctor-icon) center/contain no-repeat}
.tv-doctor[data-tone="damage"]{--tv-doctor-icon:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.6%22%3E%3Cpath%20d%3D%22m8%202%206%2011H2Z%22%2F%3E%3Cpath%20d%3D%22M8%206v3m0%201.5v1%22%2F%3E%3C%2Fsvg%3E")}
.tv-doctor[data-tone="warning"]{--tv-doctor-icon:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.6%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%225.5%22%2F%3E%3Cpath%20d%3D%22M5%208h6%22%2F%3E%3C%2Fsvg%3E")}
.tv-doctor[data-tone="choice"]{--tv-doctor-icon:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.6%22%3E%3Cpath%20d%3D%22M4%203v3c0%204%208%200%208%204v3M12%203v3c0%204-8%200-8%204v3%22%2F%3E%3Cpath%20d%3D%22m2%2011%202%202%202-2m4%200%202%202%202-2%22%2F%3E%3C%2Fsvg%3E")}
.tv-doctor:focus-visible{outline:2px solid var(--tv-point);outline-offset:2px}

.tv-table tbody tr{
  cursor:default;
}
.tv-table tbody tr.tv-pad td{
  padding:0;
  border:0;
}
/* The third role, and the quietest: no box at all. A filled pill is a state, a
   frost chip is an applied filter, and a tag is small muted text — which is
   what a tag is, a word the row happens to carry. Several of them separate on a
   middot rather than on the colons the cell spells them with; the colons are
   the storage, not the reading. The ink is the muted one the palette already
   carries, which clears the contrast floor on every row ground.
   THE SIZE IS TAG_EM, written from the const the width arithmetic spends: a
   run is measured and cut in this type, so the sheet and tagsCh cannot
   disagree about how much of a column a tag cell takes. */
.tv-tag,.tv-tags{
  color:var(--tv-muted);
  font-size:${TAG_EM}em;
}
.tv-tags .tv-tag{
  font-size:inherit;
  color:inherit;
}
/* never compound the two */
/* Shown in the form a query spells them, so what is read is what is typed: the
   value domain lowercases, and the tag key matches its value folded. Done in
   the stylesheet rather than in the markup, so the text a copy takes is the
   text the file holds. */
.tv-tag{
  text-transform:lowercase;
}
.tv-pill{
  display:inline-block;
  padding:0 var(--tv-pill-pad, 8px);
  border-radius:999px;
  font-weight:600;
  color:var(--tv-ink,var(--tv-badge));
  background:color-mix(in srgb,var(--tv-badge) 15%,transparent);
}
/* The order, written over the columns it orders. Every key of the chain marks
   its own header: the leading one in full ink because it is what the reader is
   reading by, the tie-breakers behind it dimmed to the muted floor, each
   wearing the place it holds in the chain. */
.tv-arrow{
  margin-left:4px;
  opacity:.55;
}
.tv-arrow.tv-lead{
  opacity:1;
}
.tv-ord{
  font-style:normal;
  font-size:.75em;
  vertical-align:baseline;
}
.tv-empty{
  padding:16px 12px;
  color:var(--tv-muted);
}
.tv-hint{
  padding:6px 12px;
  border-top:1px solid var(--tv-border);
  color:var(--tv-muted);
  font-size:12px;
}
/* A finger is not a pointer. Targets grow to the ~44px everyone settled on, and
   they grow by padding rather than by a set height, so the rows stay uniform
   and the measured row height carries the change into the windowing and the
   scroll arithmetic on its own. The filter reaches 16px because anything under
   it makes iOS zoom the page on focus. The chip's remove mark stops hiding
   behind a hover nobody can perform. */
@media (pointer:coarse){
  .tv-table th,.tv-table td{
    padding:12px;
  }
  .tv-table td.tv-box{
    min-width:44px;
  }
  .tv-fill col.tv-gut{
    width:max(calc(3ch + 24px),44px);
  }
  .tv-ac-item{
    padding:12px 12px;
  }
  .tv-chip{
    padding:13px 8px 13px 12px;
  }
  .tv-chips .tv-chip-muted{
    padding-right:12px;
  }
  .tv-chip-x{
    opacity:1;
    padding:0 8px;
  }
  .tv-filter,.tv-omni .tv-filter,.tv-panel .tv-filter{
    font-size:16px;
  }
}
.tv-key{
  color:var(--tv-fg);
  font-weight:600;
}
.tv-pg{
  color:var(--tv-accent);
  font-weight:600;
  cursor:pointer;
}
.tv-pg:hover{
  text-decoration:underline;
}
.tv-pg-off{
  color:var(--tv-muted);
  font-weight:400;
  cursor:default;
  text-decoration:none;
}
`;
        const el = document.createElement("style");
        el.textContent = css;
        document.head.appendChild(el);
    }
    /** One table policy over the renderer's authoritative interaction state. */
    function createController(a, initial, services, managePageReads = false) {
        let definition = initial;
        const host = services || {};
        let closed = false, suspended = false, loading = false, resyncing = false, generation = 0, epoch = 0;
        let revision = initial.source.revision ?? null;
        let source = null;
        let unsubscribe;
        let pendingTurn;
        const jobs = new Map();
        let draft = null;
        let deferredRestore = null;
        let blockedFrame = null;
        let error = "", sourceError = "";
        let editSession = null;
        let matchTexts = new WeakMap();
        const active = () => !closed && !suspended && (!host.active || host.active());
        const dataRows = () => a.rows().filter(row => !row.producer);
        const mode = () => draft ? "producer" : a.editor() ? "edit" : a.filter().open ? "filter" : "rows";
        const producerValue = () => draft ? { initialColumn: draft.initialColumn, cells: Object.assign({}, draft.row.cells), basis: draft.basis, under: draft.row.under ?? null } : null;
        function stateValue() {
            const point = a.point(), columns = a.columns();
            return { id: definition.id, mode: mode(), point: { id: point.id, column: point.col === null ? null : columns[point.col]?.key || null },
                query: a.query(), draft: a.filter().value, revision,
                marked: a.marked(), flagged: a.flagged(), producer: producerValue(), pending: [...jobs.keys()], error: error || sourceError, suspended, loading, total: a.total ? a.total() : a.rows().length - (draft ? 1 : 0) };
        }
        function changed(interacted = false) {
            if (closed)
                return;
            if (interacted)
                generation++;
            if (host.changed)
                host.changed(stateValue());
        }
        function report(message, failed = false) {
            if (failed)
                error = message;
            a.status(message);
            if (host.report)
                host.report(message, failed ? "error" : "info");
            changed();
        }
        function reportSource(message) {
            sourceError = message;
            a.status(message);
            if (host.report)
                host.report(message, "error");
            changed();
        }
        function delivered(work) {
            if (closed)
                return;
            return host.deliver ? host.deliver(() => closed ? undefined : work()) : work();
        }
        function fail(reason) { return { handled: true, ok: false, reason }; }
        function handled() { return { handled: true, ok: true }; }
        function leaveState() {
            if (jobs.size)
                return "pending";
            if (error || sourceError)
                return "failed";
            if (draft || a.editor())
                return "dirty";
            return "clean";
        }
        function schemaAllows(columns) {
            const editing = a.editor();
            if (!editing)
                return true;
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
            if (waiting?.turn === pendingTurn)
                pendingTurn = undefined;
            return waiting;
        }
        function update(frame, turn, sourceEpoch) {
            if (closed)
                return { ok: false, reason: "destroyed" };
            if (frame.kind === "producer") {
                if (!draft)
                    return { ok: false, reason: "definition" };
                if (jobs.has("@submit"))
                    return { ok: false, reason: "pending" };
                if (frame.columns && !schemaAllows(frame.columns))
                    return { ok: false, reason: "dirty-schema" };
                stageDraft();
                Object.assign(draft.row.cells, frame.cells);
                if ("basis" in frame)
                    draft.basis = frame.basis;
                const creating = producerDefinition();
                if (creating?.derive)
                    Object.assign(draft.row.cells, creating.derive(draft.row.cells));
                if (frame.columns)
                    a.apply({ kind: "snapshot", rows: dataRows(), columns: frame.columns });
                a.putProducer(draft.row);
                const editing = a.editor();
                if (editing && frame.cells && Object.prototype.hasOwnProperty.call(frame.cells, editing.key))
                    a.writeEditor(String(draft.row.cells[editing.key] ?? ""));
                if (editSession && "basis" in frame) {
                    editSession.basis = frame.basis;
                    if (a.editBasis)
                        a.editBasis(frame.basis);
                }
                changed();
                return { ok: true };
            }
            if (frame.kind === "snapshot" && typeof frame.revision === "number" && typeof revision === "number" && frame.revision < revision)
                return { ok: false, reason: "basis" };
            if (frame.kind === "patch" && frame.base !== revision) {
                reportSource("table update has a stale source basis");
                if (!resyncing) {
                    resyncing = true;
                    const basisEpoch = epoch;
                    Promise.resolve().then(() => {
                        if (basisEpoch !== epoch)
                            return;
                        pendingTurn = undefined;
                        read(turn);
                    });
                }
                return { ok: false, reason: "basis" };
            }
            if (frame.kind === "snapshot" && frame.columns && !schemaAllows(frame.columns))
                return { ok: false, reason: "dirty-schema" };
            const editing = a.editor();
            if (editing?.id && (!draft || editing.id !== draft.row.id)) {
                let ids = frame.kind === "snapshot" ? frame.rows.map(row => row.id) : (a.visible ? a.visible() : a.rows()).filter(row => !row.producer).map(row => row.id);
                if (frame.kind === "patch")
                    for (const op of frame.ops) {
                        if (op.op === "reset")
                            ids = op.rows.map(row => row.id);
                        else if (op.op === "insert")
                            ids.splice(op.index, 0, op.row.id);
                        else if (op.op === "upsert") {
                            if (!ids.includes(op.row.id))
                                ids.push(op.row.id);
                        }
                        else if (op.op === "delete")
                            ids.splice(op.index, 1);
                    }
                if (!ids.includes(editing.id)) {
                    blockedFrame = { frame, turn, sourceEpoch };
                    report("the edited Row is absent from the new source; finish or cancel its draft first", true);
                    return { ok: false, reason: "dirty-row" };
                }
            }
            takeBlockedFrame();
            if (turn === pendingTurn)
                pendingTurn = undefined;
            if (frame.kind === "snapshot" && frame.actions)
                definition = Object.assign({}, definition, { actions: frame.actions });
            matchTexts = new WeakMap();
            turn?.commit();
            a.apply(frame);
            // A snapshot can request landing at the top after a new query.
            if (frame.kind === "snapshot" && frame.land === "first") {
                const first = (a.visible ? a.visible() : a.rows()).find(row => !row.producer);
                if (first)
                    a.select(first.id, a.point().col ?? undefined);
            }
            if (definition.filter?.kind === "match")
                filterInput(a.query(), false);
            turn?.land();
            if (!a.point().id)
                a.move(1);
            if (frame.kind === "snapshot") {
                resyncing = false;
                if (sourceError) {
                    sourceError = "";
                    a.status(error);
                }
            }
            revision = frame.revision ?? revision;
            if (deferredRestore) {
                const kept = deferredRestore;
                deferredRestore = null;
                a.restore(kept);
            }
            changed();
            return { ok: true };
        }
        function stopSource() {
            const previous = source;
            const cleanup = unsubscribe;
            source = null;
            unsubscribe = undefined;
            pendingTurn = undefined;
            loading = false;
            if (blockedFrame?.sourceEpoch !== undefined)
                blockedFrame = null;
            previous?.abort();
            cleanup?.();
        }
        function startSource() {
            const startingEpoch = epoch;
            Promise.resolve().then(() => { if (startingEpoch === epoch)
                read(); });
        }
        async function read(turn) {
            if (closed || definition.source.kind !== "remote")
                return;
            if (turn && pendingTurn?.page === turn.page)
                return;
            const reading = definition.source;
            const ownEpoch = ++epoch;
            stopSource();
            if (closed || ownEpoch !== epoch)
                return;
            const controller = source = new AbortController();
            pendingTurn = turn;
            const snap = a.snapshot();
            const request = { query: a.query(), sort: snap.sort, page: turn?.page ?? snap.page, pageSize: a.pageSize ? a.pageSize() : definition.presentation?.pageSize || 0, epoch: ownEpoch };
            const current = () => !closed && ownEpoch === epoch && !controller.signal.aborted;
            let failedTurn = false;
            const receive = (frame) => {
                if (!current() || failedTurn)
                    return;
                return delivered(() => {
                    if (!current() || failedTurn)
                        return;
                    const landing = frame.kind === "producer" ? undefined : pendingTurn;
                    const result = update(frame, landing, ownEpoch);
                    if (!result.ok && result.reason !== "dirty-row" && !reading.subscribe &&
                        landing && current() && pendingTurn === landing)
                        pendingTurn = undefined;
                });
            };
            loading = !!reading.read;
            changed();
            if (!current())
                return;
            try {
                const cleanup = reading.subscribe?.(request, receive, controller.signal);
                if (!current()) {
                    cleanup?.();
                    return;
                }
                unsubscribe = cleanup;
                // A remote read may omit its frame when the renderer already has the latest rows.
                if (reading.read) {
                    const frame = await reading.read(request, controller.signal);
                    if (frame)
                        await receive(frame);
                    else if (current() && !reading.subscribe)
                        pendingTurn = undefined;
                }
            }
            catch (failure) {
                if (current()) {
                    failedTurn = !!pendingTurn;
                    pendingTurn = undefined;
                    await delivered(() => { if (current())
                        reportSource(failure instanceof Error ? failure.message : String(failure)); });
                }
            }
            finally {
                if (current()) {
                    loading = false;
                    changed();
                }
            }
        }
        function matchRows(rows) {
            if (definition.filter?.kind !== "match")
                return rows.slice();
            const value = a.query();
            const needle = String(definition.filter.normalize ? definition.filter.normalize(value) : value).trim().toLowerCase();
            const primary = definition.primaryColumn || a.columns()[0]?.key;
            const result = rows.filter(row => {
                if (row.producer || row.custom)
                    return true;
                let text = matchTexts.get(row);
                if (text === undefined) {
                    text = a.columns().map(column => displayText(row.cells?.[column.key]).toLowerCase()).join("\u001f");
                    matchTexts.set(row, text);
                }
                return text.includes(needle);
            });
            const rank = (row) => row.custom || needle && displayText(row.cells?.[primary]).toLowerCase() === needle ? 0 : 1;
            return needle ? result.sort((left, right) => rank(left) - rank(right)) : result;
        }
        function filterInput(value, interacted = true) {
            if (definition.filter?.kind !== "match" || !a.matchValue || closed)
                return false;
            const rows = a.rows().filter(row => !row.custom);
            const typed = value.trim(), primary = definition.primaryColumn || a.columns()[0]?.key;
            const folded = String(definition.filter.normalize ? definition.filter.normalize(typed) : typed).toLowerCase();
            let literal = null;
            if (typed && definition.filter.allowCustom && !definition.filter.validate?.(typed)
                && !rows.some(row => displayText(row.cells?.[primary]).toLowerCase() === folded)) {
                let id = `@table-literal:${definition.id}`;
                while (rows.some(row => row.id === id))
                    id += ":";
                literal = { id, custom: true, cells: Object.assign({ [primary]: typed }, definition.filter.customCells ? definition.filter.customCells(typed) : {}) };
            }
            a.matchValue(value, literal);
            const matching = matchRows(a.rows()).filter(row => !row.producer);
            const first = matching[0];
            if (first && (interacted || !matching.some(row => row.id === a.point().id)))
                a.select(first.id);
            changed(interacted);
            if (interacted && definition.source.kind === "remote")
                read();
            return true;
        }
        function filterKey(event) {
            if (definition.filter?.kind !== "match" || !active())
                return false;
            const key = host.key ? host.key(event) : event.key;
            const down = ["ArrowDown", "<down>", "C-n"].includes(key) || event.ctrlKey && event.key === "n";
            const up = ["ArrowUp", "<up>", "C-p"].includes(key) || event.ctrlKey && event.key === "p";
            if (down || up) {
                event.preventDefault();
                event.stopPropagation();
                a.move(down ? 1 : -1);
                changed(true);
                return true;
            }
            if (["Enter", "RET"].includes(key)) {
                event.preventDefault();
                event.stopPropagation();
                const invalid = definition.filter.validate?.(a.filter().value.trim());
                if (invalid) {
                    report(invalid, true);
                    return true;
                }
                if (!a.point().id)
                    return true;
                a.closeFilter();
                command("activate");
                return true;
            }
            if (["Escape", "ESC"].includes(key)) {
                event.preventDefault();
                event.stopPropagation();
                a.closeFilter();
                changed(true);
                return true;
            }
            return false;
        }
        function targetRows(action) {
            const point = a.point().id, marked = a.marked();
            const ids = action.targets === "flagged" ? a.flagged()
                : action.targets === "marked-or-point" && marked.length ? marked : point ? [point] : [];
            const rows = dataRows();
            return ids.map(id => rows.find(row => row.id === id) || { id }).filter(row => !rows.includes(row) || !action.eligible || action.eligible(row));
        }
        function frozenRow(row) {
            return Object.freeze(Object.assign({}, row, { cells: Object.freeze(Object.assign({}, row.cells)) }));
        }
        function applyResult(result, request, started) {
            const answer = result || {};
            const editing = a.editor();
            if (editing?.id && answer.identities?.[editing.id]) {
                const id = answer.identities[editing.id];
                if (editSession) {
                    editSession.id = id;
                    editSession.row = Object.assign({}, editSession.row, { id });
                }
                if (a.editIdentity)
                    a.editIdentity(id);
            }
            if (draft?.row.under && answer.identities?.[draft.row.under])
                draft.row.under = answer.identities[draft.row.under];
            if (answer.data)
                update(answer.data);
            const outcomes = answer.outcomes || request.ids.map(id => ({ id, status: answer.ok === false ? "failure" : "success", message: answer.error }));
            const succeeded = new Set(outcomes.filter(outcome => outcome.status === "success").map(outcome => outcome.id));
            const identities = answer.identities || {};
            const flags = a.flagged(), marks = a.marked();
            const nextFlags = flags.filter(id => request.action !== definition.flaggedAction || !succeeded.has(id)).map(id => identities[id] || id);
            const nextMarks = marks.map(id => identities[id] || id);
            const sameIds = (left, right) => left.length === right.length && left.every((id, index) => id === right[index]);
            if (!sameIds(flags, nextFlags))
                a.setFlags(nextFlags);
            if (!sameIds(marks, nextMarks))
                a.setMarks(nextMarks);
            const point = a.point();
            if (point.id && identities[point.id])
                a.select(identities[point.id], point.col ?? undefined);
            if (answer.point && started === generation) {
                const col = answer.point.column ? a.columns().findIndex(column => column.key === answer.point.column) : undefined;
                a.select(answer.point.id, col);
            }
            const failures = outcomes.filter(outcome => outcome.status !== "success");
            error = answer.error || failures.map(outcome => outcome.message || `${outcome.id}: ${outcome.status}`).join("; ");
            if (error)
                report(error, true);
            changed();
            return answer;
        }
        function run(action) {
            // A new press supersedes a pending confirmation. A running action keeps ownership of its job.
            const held = jobs.get(action.id);
            if (held && !held.confirming)
                return fail("pending");
            if (held) {
                held.controller.abort();
                jobs.delete(action.id);
            }
            if (!(action.modes || ["rows"]).includes(mode()))
                return fail("mode");
            const rows = targetRows(action);
            if (!rows.length && action.targets !== undefined)
                return fail("no-target");
            const frozen = Object.freeze(rows.map(frozenRow));
            const value = definition.filter?.kind === "match" ? a.filter().value : undefined;
            const request = Object.freeze({ action: action.id, ids: Object.freeze(rows.map(row => row.id)), rows: frozen, revision,
                basis: action.capture ? action.capture({ rows: frozen, loaded: dataRows(), revision, value }) : undefined, value });
            const controller = new AbortController(), started = generation;
            error = "";
            // Ask synchronously so the next key can answer the confirmation.
            let asked;
            try {
                if (action.confirm) {
                    const question = typeof action.confirm === "function" ? action.confirm(request) : action.confirm;
                    if (!host.confirm)
                        throw new Error("table action requires a confirmation host");
                    asked = host.confirm(typeof question === "string" ? { title: question } : question, request);
                }
                else
                    asked = true;
            }
            catch (failure) {
                asked = Promise.reject(failure);
            }
            const job = { controller, result: null, confirming: !!action.confirm };
            const result = Promise.resolve(asked).then(async (accepted) => {
                job.confirming = false;
                // Release a declined confirmation before another press.
                if (!accepted || closed || controller.signal.aborted) {
                    if (jobs.get(action.id) === job)
                        jobs.delete(action.id);
                    return;
                }
                const answer = await action.run(request, controller.signal);
                return await delivered(() => applyResult(answer, request, started));
            }).catch(failure => delivered(() => {
                report(failure instanceof Error ? failure.message : String(failure), true);
                return { ok: false, error };
            })).finally(() => {
                if (jobs.get(action.id) === job)
                    jobs.delete(action.id);
                changed();
            });
            job.result = result;
            jobs.set(action.id, job);
            changed();
            return { handled: true, ok: true, pending: result };
        }
        function flag(action, all, remove = false) {
            const eligible = (row) => !row.producer && !row.custom && (!action?.eligible || action.eligible(row));
            const flags = new Set(a.flagged());
            if (all) {
                const rows = definition.flaggedScope === "filtered" ? a.filtered?.() : dataRows();
                if (!rows)
                    return fail("filtered-rows-unavailable");
                flags.clear();
                for (const row of rows)
                    if (eligible(row))
                        flags.add(row.id);
            }
            else {
                const id = a.point().id, row = dataRows().find(row => row.id === id);
                if (!row)
                    return fail("no-target");
                if (remove)
                    flags.delete(row.id);
                else if (!eligible(row))
                    return fail("ineligible");
                else
                    flags.add(row.id);
            }
            a.setFlags([...flags]);
            if (!all && !remove)
                a.move(1);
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
            if (!creating)
                return fail("no-producer");
            if ("action" in creating)
                return command({ type: creating.action });
            if (draft) {
                openEditor(draft.row.id, draft.initialColumn || creating.initialColumn || draftFields()[0]);
                return handled();
            }
            if (jobs.has("@producer"))
                return fail("pending");
            const controller = new AbortController();
            const point = a.point();
            const result = Promise.resolve().then(() => typeof creating.initial === "function" ? creating.initial({ point, rows: dataRows() }) : creating.initial)
                .then(seed => delivered(() => {
                if (closed || controller.signal.aborted || jobs.get("@producer")?.controller !== controller)
                    return;
                let id = `@table-producer:${definition.id}`;
                while (a.rows().some(row => row.id === id))
                    id += ":";
                draft = { row: { id, producer: true, under: seed.under === undefined ? point.id : seed.under, cells: Object.assign({}, seed.cells) }, basis: seed.basis, initialColumn: seed.initialColumn || creating.initialColumn };
                if (creating.derive)
                    Object.assign(draft.row.cells, creating.derive(draft.row.cells));
                a.putProducer(draft.row);
                openEditor(id, seed.initialColumn || creating.initialColumn || draftFields()[0]);
                changed();
            })).catch(failure => delivered(() => { if (!controller.signal.aborted)
                report(String(failure), true); })).finally(() => { if (jobs.get("@producer")?.controller === controller) {
                jobs.delete("@producer");
                changed();
            } });
            jobs.set("@producer", { controller, result });
            changed();
            return { handled: true, ok: true, pending: result };
        }
        function stageDraft() {
            const editing = a.editor(), creating = producerDefinition();
            if (!draft || !editing || editing.id !== draft.row.id)
                return;
            draft.row.cells[editing.key] = editing.value;
            if (creating?.derive)
                Object.assign(draft.row.cells, creating.derive(draft.row.cells));
            a.putProducer(draft.row);
        }
        // Stage the open value before moving to another field on the same draft.
        function moveDraft(key) {
            const editing = a.editor();
            if (!draft || !editing || editing.id !== draft.row.id || !draftFields().includes(key))
                return false;
            stageDraft();
            return openEditor(draft.row.id, key);
        }
        function canEdit(id, key, kind = "cell") {
            const column = a.columns().find(candidate => candidate.key === key);
            const row = kind === "header" ? { id: "", cells: {} } : a.rows().find(candidate => candidate.id === id);
            const editor = kind === "header" ? column?.headerEditor : column?.editor;
            return !!row && !!column && !!editor && (!editor.when || editor.when({ row, column,
                value: kind === "header" ? column.header : row.cells?.[key], producer: !!row.producer, dark: a.dark ? a.dark() : false }));
        }
        function editorOpened() {
            const editing = a.editor();
            if (!editing) {
                editSession = null;
                return;
            }
            if (!canEdit(editing.id, editing.key, editing.kind)) {
                a.closeEditor();
                return;
            }
            const column = a.columns().find(candidate => candidate.key === editing.key);
            const row = editing.kind === "header" ? { id: "", cells: {} } : a.rows().find(candidate => candidate.id === editing.id);
            const contract = (editing.kind === "header" ? column.headerEditor : column.editor);
            const basis = contract.capture ? contract.capture({ row, column, value: row.cells?.[editing.key], producer: !!row.producer, dark: a.dark ? a.dark() : false })
                : draft && editing.id === draft.row.id ? draft.basis : undefined;
            editSession = { id: editing.id, key: editing.key, raw: editing.raw, contract, basis, row };
            if (a.editBasis)
                a.editBasis(basis);
        }
        function editorClosed() { editSession = null; }
        function openEditor(id, key, kind = "cell") {
            if (!canEdit(id, key, kind))
                return false;
            if (kind === "cell" && id !== null && a.point().id !== id)
                a.select(id, a.columns().findIndex(column => column.key === key));
            return a.edit(id, key, kind);
        }
        function validation(value) { return typeof value === "string" ? { error: value } : value || {}; }
        async function commit() {
            if (!active())
                return;
            const editing = a.editor();
            if (!editing || jobs.has("@editor") || jobs.has("@submit"))
                return;
            const creating = draft && editing.id === draft.row.id ? producerDefinition() : null;
            stageDraft();
            const column = a.columns().find(candidate => candidate.key === editing.key);
            const editor = editSession?.contract || editing.contract || (editing.kind === "header" ? column?.headerEditor : column?.editor);
            const frozen = Object.freeze({ id: editing.id, key: editing.key, value: editing.value, raw: editSession ? editSession.raw : editing.raw,
                row: editSession?.row ? frozenRow(editSession.row) : editing.row ? frozenRow(editing.row) : null, basis: editSession ? editSession.basis : editing.basis });
            const values = producerValue();
            let refused;
            try {
                refused = validation(creating ? creating.validate?.(values) : editor?.validate?.(frozen));
            }
            catch (failure) {
                refused = { error: failure instanceof Error ? failure.message : String(failure) };
            }
            if (refused.error) {
                report(refused.error, true);
                if (draft) {
                    draft.row.refused = refused.error;
                    a.putProducer(draft.row);
                }
                if (draft && refused.column)
                    openEditor(draft.row.id, refused.column);
                return { ok: false, error: refused.error };
            }
            const name = creating ? "@submit" : "@editor";
            const controller = new AbortController(), started = generation;
            error = "";
            a.editStatus(true);
            const execute = creating ? () => creating.submit(Object.freeze(values), controller.signal)
                : () => editor?.commit?.(frozen, controller.signal);
            const current = () => !closed && !controller.signal.aborted && jobs.get(name)?.controller === controller;
            const result = Promise.resolve().then(() => current() ? execute() : undefined).then(answer => delivered(() => {
                if (!current())
                    return;
                if (answer && "basis" in answer) {
                    if (creating && draft)
                        draft.basis = answer.basis;
                    if (editSession)
                        editSession.basis = answer.basis;
                    if (a.editBasis)
                        a.editBasis(answer.basis);
                }
                if (answer?.ok === false || answer?.error) {
                    applyResult(Object.assign({}, answer, { error: answer.error || "edit failed" }), { action: name, ids: editing.id ? [editing.id] : [], rows: [], revision }, started);
                    if (draft) {
                        draft.row.refused = answer.error || "edit failed";
                        a.putProducer(draft.row);
                    }
                    report(answer.error || "edit failed", true);
                    return answer;
                }
                takeBlockedFrame();
                if (creating) {
                    draft = null;
                    a.closeEditor();
                    a.putProducer(null);
                }
                else {
                    a.closeEditor();
                    if (!answer?.data && editing.kind === "header" && !editor?.commit) {
                        update({ kind: "snapshot", columns: a.columns().map(column => column.key === editing.key ? Object.assign({}, column, { header: editing.value }) : column), rows: dataRows() });
                    }
                    if (!answer?.data && editing.id !== null && !editor?.commit) {
                        const row = dataRows().find(candidate => candidate.id === editing.id);
                        if (row)
                            update({ kind: "snapshot", rows: dataRows().map(candidate => candidate === row ? Object.assign({}, row, { cells: Object.assign({}, row.cells, { [editing.key]: editing.value }) }) : candidate) });
                    }
                }
                const request = { action: name, ids: editing.id ? [editing.id] : [], rows: [], revision };
                return applyResult(answer, request, started);
            })).catch(failure => delivered(() => { if (!current())
                return; report(failure instanceof Error ? failure.message : String(failure), true); return { ok: false, error }; }))
                .finally(() => { if (jobs.get(name)?.controller === controller) {
                jobs.delete(name);
                if (!closed) {
                    a.editStatus(false);
                    changed();
                }
            } });
            jobs.set(name, { controller, result });
            changed();
            return result;
        }
        function cancel() {
            const editing = a.editor();
            const previous = editSession;
            const produced = producerValue();
            const creating = draft ? producerDefinition() : null;
            const opening = jobs.get("@producer");
            if (opening) {
                opening.controller.abort();
                jobs.delete("@producer");
            }
            for (const name of ["@editor", "@submit"]) {
                const pending = jobs.get(name);
                if (pending) {
                    pending.controller.abort();
                    jobs.delete(name);
                }
            }
            a.editStatus(false);
            a.closeEditor();
            if (draft) {
                draft = null;
                a.putProducer(null);
            }
            error = "";
            try {
                if (creating?.cancel && produced)
                    creating.cancel(produced);
                else if (previous?.contract.cancel && editing)
                    previous.contract.cancel(Object.freeze({ id: editing.id, key: editing.key,
                        value: editing.value, raw: previous.raw, row: previous.row, basis: previous.basis }));
            }
            catch (failure) {
                if (!closed)
                    report(failure instanceof Error ? failure.message : String(failure), true);
            }
            const waiting = takeBlockedFrame();
            if (waiting && (waiting.sourceEpoch === undefined || waiting.sourceEpoch === epoch))
                update(waiting.frame, waiting.turn, waiting.sourceEpoch);
            changed();
            return handled();
        }
        function editorKey(event) {
            const key = host.key ? host.key(event) : event.key === "Enter" ? "RET" : event.key === "Escape" ? "ESC" : event.key === "Tab" ? event.shiftKey ? "S-TAB" : "TAB" : null;
            if (!["RET", "ESC", "TAB", "S-TAB"].includes(key))
                return false;
            event.preventDefault();
            if (key !== "ESC" && (jobs.has("@editor") || jobs.has("@submit")))
                return true;
            if (key === "ESC") {
                cancel();
                return true;
            }
            if (key === "RET") {
                if (!event.repeat)
                    commit();
                return true;
            }
            const editing = a.editor();
            if (!editing)
                return true;
            if (draft && editing.id === draft.row.id) {
                const editor = editSession?.contract || a.columns().find(column => column.key === editing.key)?.editor;
                let refused;
                try {
                    refused = validation(editor?.validate?.(Object.freeze({ id: editing.id, key: editing.key, value: editing.value, raw: editSession?.raw ?? editing.raw, row: editSession?.row || editing.row || null, basis: editSession?.basis ?? editing.basis })));
                }
                catch (failure) {
                    refused = { error: failure instanceof Error ? failure.message : String(failure) };
                }
                if (refused.error) {
                    report(refused.error, true);
                    return true;
                }
                stageDraft();
                const fields = draftFields(), index = fields.indexOf(editing.key), by = key === "TAB" ? 1 : -1;
                openEditor(draft.row.id, fields[(index + by + fields.length) % fields.length]);
            }
            else {
                const cols = a.columns(), at = cols.findIndex(column => column.key === editing.key), by = key === "TAB" ? 1 : -1;
                const next = cols.slice().map((column, index) => ({ column, index })).filter(value => value.column.editor);
                // Wrap navigation inside the row. Leaving a single editable field open preserves its state.
                const ring = by > 0 ? next : next.slice().reverse();
                const after = ring.find(value => by > 0 ? value.index > at : value.index < at) || ring[0];
                if (!after || after.index === at)
                    return true;
                commit().then(result => { if (result?.ok !== false && after && active())
                    openEditor(editing.id, after.column.key); });
            }
            changed();
            return true;
        }
        const keyCommands = { n: "next", j: "next", "<down>": "next", ArrowDown: "next", "C-n": "next", p: "previous", k: "previous", "<up>": "previous", ArrowUp: "previous", "C-p": "previous",
            f: "forward", l: "forward", "<right>": "forward", ArrowRight: "forward", b: "backward", h: "backward", "<left>": "backward", ArrowLeft: "backward",
            "<next>": "page-next", PageDown: "page-next", "<prior>": "page-previous", PageUp: "page-previous", "<home>": "first", Home: "first", "<end>": "last", End: "last",
            RET: "activate", Enter: "activate", "/": "filter", "C-s": "filter", ".": "query", "C-DEL": "clear-filter", d: "flag", D: "flag-all", u: "unflag", x: "execute", "+": "create", ESC: "back", Escape: "back", DEL: "back", Backspace: "back", q: "back", m: "mark", M: "mark-all", U: "clear-marks" };
        function command(supplied) {
            if (!active())
                return fail(closed ? "destroyed" : "inactive");
            generation++;
            const cmd = typeof supplied === "string" ? { type: supplied } : supplied;
            let type = cmd.type;
            if (type === "key") {
                const own = (definition.actions || []).find(action => action.keys?.includes(cmd.key));
                if (own)
                    type = own.id;
                else
                    type = keyCommands[cmd.key] || "";
                if (!type)
                    return { handled: false, ok: false };
                if ((host.repeating && cmd.event ? host.repeating(cmd.event) : cmd.event?.repeat) && !["next", "previous", "forward", "backward"].includes(type))
                    return handled();
                if (a.editor() && !["back"].includes(type))
                    return { handled: false, ok: false };
                if (a.filter().open)
                    return { handled: false, ok: false };
            }
            const action = (definition.actions || []).find(candidate => candidate.id === type || candidate.commands?.includes(type));
            if (action)
                return run(action);
            if (a.editor() && !["commit", "cancel", "back"].includes(type))
                return fail("mode");
            const flagAction = (definition.actions || []).find(candidate => candidate.id === definition.flaggedAction);
            if (["flag", "flag-all", "unflag", "execute"].includes(type)) {
                if (!flagAction)
                    return { handled: false, ok: false };
                return type === "execute" ? run(Object.assign({}, flagAction, { targets: "flagged" })) : flag(flagAction, type === "flag-all", type === "unflag");
            }
            const point = a.point();
            if (type === "next" || type === "previous") {
                a.move((cmd.step || 1) * (type === "next" ? 1 : -1));
                changed();
                return handled();
            }
            if (type === "forward" || type === "backward") {
                if (point.id && (point.col !== null || type === "forward")) {
                    const count = a.columns().length;
                    const col = point.col === null ? 0 : point.col + (type === "forward" ? 1 : -1);
                    a.select(point.id, col < 0 || col >= count ? undefined : col);
                }
                changed();
                return handled();
            }
            if (type === "filter" || type === "query") {
                if (cmd.value !== undefined) {
                    a.setQuery(cmd.value);
                    changed();
                    read();
                }
                else
                    a.openFilter(type === "filter");
                return handled();
            }
            if (type === "clear-filter") {
                if (a.clearQuery)
                    a.clearQuery();
                else {
                    a.setQuery("");
                    read();
                }
                changed();
                return handled();
            }
            if (type === "page-next" || type === "page-previous") {
                if (!a.page?.(type === "page-next" ? 1 : -1))
                    return fail("page");
                changed();
                if (!managePageReads)
                    read();
                return handled();
            }
            if (type === "first" || type === "last") {
                a.edge?.(type === "last");
                changed();
                return handled();
            }
            if (type === "sort") {
                const key = cmd.column || (point.col === null ? "" : a.columns()[point.col]?.key);
                if (!key || !a.sort(key))
                    return fail("column");
                changed();
                read();
                return handled();
            }
            if (type === "mark" || type === "unmark" || type === "mark-all" || type === "clear-marks") {
                if (!definition.marks)
                    return { handled: false, ok: false };
                const marks = new Set(a.marked());
                if (type === "clear-marks")
                    marks.clear();
                else if (type === "mark-all") {
                    const rows = dataRows().filter(row => !row.custom);
                    if (rows.length && rows.every(row => marks.has(row.id)))
                        marks.clear();
                    else
                        for (const row of rows)
                            marks.add(row.id);
                }
                else if (type === "unmark") {
                    const flags = a.flagged();
                    if (point.id && flags.includes(point.id))
                        a.setFlags(flags.filter(id => id !== point.id));
                    else if (point.id)
                        marks.delete(point.id);
                }
                else if (point.id)
                    marks.has(point.id) ? marks.delete(point.id) : marks.add(point.id);
                a.setMarks([...marks]);
                if (type === "mark" || type === "unmark")
                    a.move(1);
                changed();
                return handled();
            }
            if (type === "create")
                return openProducer();
            if (type === "commit") {
                const result = commit();
                return { handled: true, ok: true, pending: result };
            }
            if (type === "cancel")
                return cancel();
            if (type === "back") {
                if (a.editor() || draft)
                    return cancel();
                if (a.filter().open) {
                    a.closeFilter();
                    changed();
                    return handled();
                }
                if (a.marked().length) {
                    a.setMarks([]);
                    changed();
                    return handled();
                }
                if (definition.filter?.kind === "match" && a.query()) {
                    filterInput("");
                    return handled();
                }
                if (a.dropQuery()) {
                    changed();
                    return handled();
                }
                if (host.back)
                    host.back();
                return handled();
            }
            if (type === "edit") {
                const id = cmd.id || point.id, key = cmd.column || (point.col === null ? definition.primaryColumn : a.columns()[point.col]?.key);
                return id && key && openEditor(id, key) ? handled() : fail("read-only");
            }
            if (type === "activate") {
                if (!point.id)
                    return fail("no-target");
                const column = point.col === null ? null : a.columns()[point.col];
                const activation = column?.activate || definition.activate;
                if (activation && "action" in activation)
                    return command(activation.action);
                const key = activation && "edit" in activation ? activation.edit === true ? column?.key : activation.edit : column?.editor ? column.key : null;
                return point.id && key && openEditor(point.id, key) ? handled() : fail("no-activation");
            }
            return { handled: false, ok: false };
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
        function restore(kept) {
            if (closed)
                return { ok: false, reason: "destroyed" };
            if (kept.id !== definition.id || kept.schema.join("\u0000") !== schema().join("\u0000"))
                return { ok: false, reason: "definition" };
            a.restore(kept);
            if (definition.filter?.kind === "match") {
                filterInput(kept.filter.value, false);
                if (kept.point.id)
                    a.select(kept.point.id, kept.point.column ? a.columns().findIndex(column => column.key === kept.point.column) : undefined);
            }
            if (kept.editor && editSession) {
                editSession.raw = kept.editor.raw;
                editSession.basis = kept.editor.basis;
                if (a.editBasis)
                    a.editBasis(kept.editor.basis);
            }
            if (kept.point.id && !dataRows().some(row => row.id === kept.point.id))
                deferredRestore = kept;
            if (kept.producer && producerDefinition()) {
                draft = { row: { id: `@table-producer:${definition.id}`, producer: true, under: kept.producer.under, cells: Object.assign({}, kept.producer.cells) }, basis: kept.producer.basis, initialColumn: kept.producer.initialColumn };
                a.putProducer(draft.row);
                if (kept.editor) {
                    openEditor(draft.row.id, kept.editor.column);
                    a.writeEditor(kept.editor.value);
                }
            }
            changed();
            return { ok: true };
        }
        function reset(next) {
            if (closed)
                return { ok: false, reason: "destroyed" };
            if (draft || a.editor() || jobs.size)
                return { ok: false, reason: "dirty-schema" };
            epoch++;
            stopSource();
            blockedFrame = null;
            deferredRestore = null;
            resyncing = false;
            definition = next;
            revision = next.source.revision ?? null;
            error = "";
            sourceError = "";
            matchTexts = new WeakMap();
            a.configure(next);
            a.status("");
            changed();
            if (next.initialFocus === "filter")
                a.openFilter(true);
            else {
                a.closeFilter();
                if (active() && next.initialFocus !== "none")
                    a.focus("rows");
            }
            read();
            return { ok: true };
        }
        return {
            dispatch: command, update: frame => update(frame), reset, state: stateValue, moveDraft, snapshot, restore, changed: () => changed(true), read, startSource, canEdit, editorOpened, editorClosed, filterInput, filterKey, matchRows, editorKey, commit, producer: producerValue, leaveState,
            focus(target = "rows") { if (active())
                a.focus(target); },
            suspend() { if (suspended)
                return; suspended = true; a.suspend(true); changed(); },
            resume() { if (!suspended)
                return; suspended = false; a.suspend(false); changed(); },
            start() { if (definition.filter?.kind === "match")
                filterInput(a.query(), false); if (!a.point().id) {
                const first = dataRows()[0];
                if (first)
                    a.select(first.id);
            } if (definition.initialFocus === "filter")
                a.openFilter(true);
            else if (active() && definition.initialFocus !== "none")
                a.focus("rows"); startSource(); },
            destroy() { if (closed)
                return; closed = true; editSession = null; epoch++; stopSource(); for (const job of jobs.values())
                job.controller.abort(); jobs.clear(); },
        };
    }
    /** Mount a table-view into CONTAINER; return a live handle (the streaming API). */
    function mount(container, provided, settings, restoreOptions) {
        injectStyle();
        let definition = provided && "source" in provided ? provided : null;
        const host = definition ? settings || {} : {};
        let api = null;
        let controller = null;
        let dead = false, suspended = false;
        let renderedCleanups = [];
        const o = definition
            ? Object.assign({ filterDock: "strip", actionHints: false }, definition.presentation || {}, restoreOptions || {}, { marks: !!definition.marks, flags: !!definition.flaggedAction,
                wrapRows: !!definition.layout?.wrapRows,
                initialQuery: definition.filter?.initialQuery || definition.presentation?.initialQuery || "" })
            : settings || {};
        const view = definition ? definitionView(definition) : provided;
        if (definition?.source.kind === "remote")
            o.onFilter = () => readSource();
        const activeWidget = () => !dead && !suspended && (!host.active || host.active());
        function definitionColumns(columns) {
            return columns.map(column => Object.assign({}, column, {
                editable: !!column.editor, secret: column.editor?.kind === "secret" || column.secret,
                checkbox: column.checkbox || (column.editor?.kind === "checkbox" ? { checked: "true", unchecked: "false" } : undefined),
            }));
        }
        function definitionView(next) {
            const columns = definitionColumns(next.columns);
            const actions = (next.actions || []).map(action => ({ command: action.id, label: action.label || action.id, key: action.keys?.[0] }));
            return { title: next.title, columns, rows: next.source.rows || [], actions, sort: next.sort, views: next.views };
        }
        function notify() { if (!dead && controller)
            controller.changed(); }
        const producerTerms = o.onFilter ? o.filterTerms || [] : [];
        const producerTerm = (tok) => !tok.quoted && tok.key === null
            && producerTerms.some(term => term.toLowerCase() === tok.value.toLowerCase());
        const composer = o.composer === true;
        const palette = o.palette === true;
        // Palette mode takes precedence because palette and inline handle Escape and Backspace differently.
        const inline = o.inline === true && !palette;
        const dock = o.filterDock === "overlay" || o.filterDock === "strip" ? o.filterDock
            : palette ? "overlay" : inline ? "strip" : "none";
        const summoned = dock !== "none" && !inline;
        const omnibox = o.omnibox === true || composer || inline;
        let marks = o.marks === true;
        const markGutter = marks && o.markGutter === true;
        // Flags inherit the marks option for compatibility when omitted.
        let flags = o.flags === undefined ? marks : o.flags === true;
        const actionHints = o.actionHints !== false; // absent means the legend shows
        const showSortStatus = o.showSortStatus !== false;
        let footerStatus = typeof o.footerStatus === "string" ? o.footerStatus.trim() : "";
        const flagHelp = typeof o.flagHelp === "string" && o.flagHelp.trim()
            ? o.flagHelp.trim() : "";
        const flagHelpHTML = flagHelp.split("·").map((part) => {
            const t = part.trim();
            if (!t)
                return "";
            const at = t.indexOf(" ");
            return at === -1 ? `<b class="tv-key">${esc(t)}</b>`
                : `<b class="tv-key">${esc(t.slice(0, at))}</b> ${esc(t.slice(at + 1).trim())}`;
        }).filter(Boolean).join(" · ");
        const chipLabel = typeof o.chipLabel === "function" ? o.chipLabel : null;
        const onPin = typeof o.onPin === "function" ? o.onPin : null;
        const onRefused = typeof o.onRefused === "function" ? o.onRefused : null;
        let pinned = !!o.pinned;
        // Only the checkbox gutter affects column indices. Flags use an edge on the first cell.
        const chrome = markGutter ? 1 : 0;
        let wrapRows = o.wrapRows === true;
        function effectivePageSize(requested) {
            const size = Math.max(0, Math.trunc(Number(requested) || 0));
            return wrapRows ? Math.min(size || 64, 64) : size;
        }
        let pageSize = effectivePageSize(o.pageSize);
        let page = 0;
        let sourceTotal = null;
        const remotePaging = () => definition?.source.kind === "remote" && !!definition.source.paging;
        // Native scrolling enters continuous mode. An explicit page turn resumes page slicing.
        let continuous = false;
        let dark = darkNow();
        const state = {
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
        let sorted = null;
        let order = null;
        let orderTest = null;
        let orderCmp = null;
        // Keep widths fitted to the view across row updates. A new view, explicit fit, or resize can refit.
        let widths = null;
        let fitWait = 0;
        let waitingForFonts = false;
        const texts = new Map();
        const domains = new Map();
        function rowText(r) {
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
            if (columns().some(column => column.fitContent))
                widths = null;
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
            const mine = ++idleGen; // anything already queued is now stale
            if (idleAt)
                clearTimeout(idleAt);
            idleAt = setTimeout(() => {
                idleAt = 0;
                idle(() => { if (!dead && mine === idleGen)
                    titleIndex(); });
            }, SETTLE);
        }
        let vocab = null;
        // Sample only nonempty cells when detecting a column's shape.
        function sampledShape(i, shapedBy, contraryTo) {
            let shaped = 0, contrary = 0, seen = 0;
            for (const r of state.rows) {
                const cell = rowText(r).cells[i];
                if (!cell)
                    continue;
                if (shapedBy(cell))
                    shaped++;
                else if (contraryTo(cell))
                    contrary++;
                if (++seen >= SAMPLE)
                    break;
            }
            return shaped >= SHAPED && !contrary;
        }
        // Detect multi-valued columns by cell shape because column names vary by producer.
        function multiColumn() {
            if (multiAt !== undefined)
                return multiAt;
            const cols = columns();
            multiAt = -1;
            const declared = cols.findIndex((c) => c.multi === true);
            if (declared !== -1)
                return (multiAt = declared);
            return (multiAt = cols.findIndex((_, i) => sampledShape(i, (s) => ORG_TAGS.test(s), (s) => s.indexOf(":") !== -1)));
        }
        let multiAt;
        function titleColumn() { return columns().findIndex((c) => c.key === (definition ? definition.primaryColumn : "title")); }
        function fillColumn() { return columns().findIndex((c) => c.key === (definition ? definition.layout?.fillColumn : "title")); }
        function tagVocab() {
            if (vocab)
                return vocab;
            const at = multiColumn();
            const ids = new Map();
            if (at !== -1)
                for (const r of state.rows) {
                    if (!standing(r))
                        continue; // a producer's own row is no data
                    for (const tag of tagsIn(rowText(r).cells[at])) {
                        const held = ids.get(tag);
                        if (held)
                            held.add(r.id);
                        else
                            ids.set(tag, new Set([r.id]));
                    }
                }
            vocab = { list: Array.from(ids.keys()).sort(), ids };
            return vocab;
        }
        // Opt-in content fitting follows the visible result set.
        function dropOrder() {
            order = null;
            cancelEase();
            if (columns().some(column => column.fitContent))
                widths = null;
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
        if (!omnibox && !summoned) {
            bar.appendChild(titleEl);
            bar.appendChild(chipsEl);
        }
        if (dock !== "overlay")
            bar.appendChild(filterWrap);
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
        if (omnibox || summoned)
            root.appendChild(chipsEl);
        if (dock !== "overlay")
            root.appendChild(bar);
        if (dock === "strip" && onPin)
            root.appendChild(pinEl);
        if (!composer)
            root.appendChild(scroll);
        if (hasHint)
            root.appendChild(hint);
        if (dock === "overlay")
            root.appendChild(veil);
        let colEls = [];
        let arrowEls = [];
        const geom = { row: ROW_H, head: ROW_H };
        // Only renderRows updates the window bounds and the order used to draw them.
        const win = { first: -1, last: -1, rows: [] };
        let remeasuring = false;
        let selAt = -1;
        // A sort direction string overrides ascending. Bare asc and desc keep empty cells last.
        function normalizeSort(sort) {
            if (!sort)
                return [];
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
        function colByKey(k) { return columns().find((c) => c.key === k); }
        // The sortable flag governs reader gestures. Producer sort keys may name any live column.
        const namesColumn = (k) => !!colByKey(k);
        // Resolve comparators once per sort, outside the per-row comparison.
        function chainComparator() {
            const keys = [];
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
            if (!keys.length)
                return null;
            // Resolve empty-cell placement before applying direction so reversing the sort preserves null placement.
            const rank = (k, a, b) => {
                const av = (a.cells || {})[k.key];
                const bv = (b.cells || {})[k.key];
                const ae = displayText(av) === "";
                const be = displayText(bv) === "";
                if (ae !== be)
                    return (ae ? 1 : -1) * (k.nullsFirst ? -1 : 1);
                if (ae)
                    return 0;
                return k.sign * k.cmp(av, bv);
            };
            if (keys.length === 1)
                return (a, b) => rank(keys[0], a, b);
            return (a, b) => {
                for (const k of keys) {
                    const c = rank(k, a, b);
                    if (c)
                        return c;
                }
                return 0;
            };
        }
        // Describe only sort keys the comparator can resolve.
        function sortChain() {
            const out = [];
            for (const k of state.sortKeys) {
                const col = colByKey(k.column);
                if (col)
                    out.push({ key: k, header: String(col.header || col.key) });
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
                if (keys.indexOf(k) === -1)
                    keys.push(k);
            for (const k of SHAPING_KEYS)
                if (keys.indexOf(k) === -1)
                    keys.push(k);
            return keys;
        }
        // Narrowed sessions hide shaping keys from completion while the parser still sees them.
        function offeredKeys() {
            return narrowing ? queryKeys().filter((k) => !shapesView(k)) : queryKeys();
        }
        // An explicit empty query sort takes precedence over the seeded order.
        function chainFor(q) {
            const named = sortsIn(q, queryKeys(), namesColumn);
            return named === null ? stated : named;
        }
        let stated = state.sortKeys;
        const DATEISH = /^\d{4}-\d{2}(-\d{2})?([ T]\d{2}:\d{2})?$/;
        const COULD_BE_DATE = /^[<[]?\d/;
        // Match ISO date cells while tolerating editable date-like forms in the sample.
        function dateColumn(i) {
            return sampledShape(i, (s) => DATEISH.test(s), (s) => !COULD_BE_DATE.test(s));
        }
        // Sample date columns for planned because producers choose their own keys.
        function dateColumns() {
            if (dateAt !== undefined)
                return dateAt;
            dateAt = [];
            for (let i = 0; i < columns().length; i++)
                if (dateColumn(i))
                    dateAt.push(i);
            return dateAt;
        }
        let dateAt;
        // Use one clock read for all day words in a compiled query.
        let compiledDay = localDay();
        // Comparison syntax applies only to date fields. Text fields match operator characters literally.
        function datedKey(key) {
            const cells = fieldCells(key);
            const dc = dateColumns();
            return !!cells && cells.length > 0 && cells.every((i) => dc.indexOf(i) !== -1);
        }
        // An unfinished date comparison contributes no atom.
        function atomsIn(key, value) {
            const alts = alternatives(value);
            if (!datedKey(key))
                return alts;
            // Range syntax requires a literal on each end.
            return alts.map(compacted).filter((v) => {
                const d = dateValue(v);
                const owed = d.lo !== "" && (d.op !== RANGE || d.hi !== "");
                return owed && !halfShift(d.lo) && !halfShift(d.hi);
            });
        }
        function atomsOf(tok) {
            return tok.key === null ? (tok.value ? [tok.value] : [])
                : atomsIn(tok.key, tok.value.toLowerCase());
        }
        // A token with no atom contributes no axis unless it is negated.
        function vacuousHere(tok, atoms) {
            return !tok.negated && atoms.length === 0;
        }
        function tokenTest(tok, atoms) {
            // See ../../docs/web-renderer.org and ../../SCHEMA.md for field matching and metas.
            if (tok.key === null)
                return freeTest(tok.value.toLowerCase());
            const key = tok.key;
            if (!atoms.length)
                return () => true; // half-typed: narrows nothing
            if (atoms.length === 1)
                return valueTest(key, atoms[0]);
            const tests = atoms.map((v) => valueTest(key, v));
            return (r) => {
                for (const t of tests)
                    if (t(r))
                        return true;
                return false;
            };
        }
        function freeTest(v) {
            return v ? (r) => rowText(r).search.includes(v) : () => true;
        }
        function fieldCells(key) {
            const col = colByKey(key);
            if (col)
                return [columns().indexOf(col)];
            return key === PLANNED_KEY ? dateColumns() : null;
        }
        // A virtual date key reads all its date cells, with one value test applied to each.
        function valueTest(key, v) {
            if (key === SUBSTRING_KEY && !colByKey(key))
                return freeTest(v);
            const cells = fieldCells(key);
            if (!cells)
                return () => true; // no such key: narrows nothing
            if (v === EMPTY_META)
                return (r) => cells.every((i) => rowText(r).cells[i] === "");
            const tests = cells.map((i) => cellTest(i, v));
            if (tests.length === 1)
                return tests[0];
            return (r) => {
                for (const t of tests)
                    if (t(r))
                        return true;
                return false;
            };
        }
        function cellTest(i, v) {
            const col = columns()[i];
            if (i === multiColumn() && META.test(v)) {
                const want = starless(v);
                return (r) => tagsIn(rowText(r).cells[i]).indexOf(want) !== -1;
            }
            if (col && col.type === "badge") {
                if (v === ACTIVE_META)
                    return (r) => rowText(r).cells[i] === "";
                const want = undecorated(v), worn = `[#${want}]`;
                return (r) => { const c = rowText(r).cells[i]; return c === want || c === worn; };
            }
            if (dateColumn(i))
                return stampTest(i, v);
            return (r) => rowText(r).cells[i].includes(v);
        }
        function stampTest(i, v) {
            const d = dateValue(v);
            const lo = literalIn(d.lo, compiledDay), hi = literalIn(d.hi, compiledDay);
            if (lo === "")
                return () => false;
            // The bare prefix check already excludes empty cells.
            if (d.op === "")
                return (r) => rowText(r).cells[i].startsWith(lo);
            if (!DATE_LIT.test(lo))
                return () => false;
            if (d.op === RANGE && !DATE_LIT.test(hi))
                return () => false;
            // A range must hold within one cell, including when planned spans multiple date columns.
            const holds = d.op === RANGE
                ? dated((c) => cmpTest(CMP_GE, lo, c) && cmpTest(CMP_LE, hi, c))
                : dated((c) => cmpTest(d.op, lo, c));
            return (r) => holds(rowText(r).cells[i]);
        }
        // Conjoin plain and negated terms on an axis, then widen with added terms.
        function axisTest(ax) {
            const base = ax.base, wide = ax.wide;
            const every = (r) => { for (const t of base)
                if (!t(r))
                    return false; return true; };
            if (!wide.length)
                return base.length === 1 ? base[0] : every; // an unwidened axis: one AND
            const some = base.length > 0;
            return (r) => {
                if (some && every(r))
                    return true;
                for (const t of wide)
                    if (t(r))
                        return true;
                return false;
            };
        }
        function queryMatcher(q) {
            const axes = new Map();
            compiledDay = localDay(); // one clock read, before any row
            for (const tok of parseQuery(q, queryKeys())) {
                if (tok.key && SHAPING_KEYS.indexOf(tok.key) !== -1)
                    continue;
                // Use the same parsed atoms to decide both whether a token is vacuous and how it matches.
                const atoms = atomsOf(tok);
                if (vacuousHere(tok, atoms))
                    continue;
                const key = tok.key === null ? SUBSTRING_KEY : tok.key;
                let ax = axes.get(key);
                if (!ax) {
                    ax = { base: [], wide: [] };
                    axes.set(key, ax);
                }
                const test = tokenTest(tok, atoms);
                if (tok.added)
                    ax.wide.push(test);
                else
                    ax.base.push(tok.negated ? (r) => !test(r) : test);
            }
            const musts = [];
            for (const ax of axes.values())
                musts.push(axisTest(ax));
            if (!musts.length)
                return null;
            if (musts.length === 1)
                return musts[0];
            return (r) => {
                for (const t of musts)
                    if (!t(r))
                        return false;
                return true;
            };
        }
        // Re-anchor producer rows after sorting and while updating cached lists.
        function placeProducers(arr) {
            for (const p of ownRows()) {
                const was = arr.indexOf(p);
                if (was !== -1)
                    arr.splice(was, 1);
                const at = p.under === null || p.under === undefined
                    ? -1 : arr.findIndex((r) => r.id === p.under);
                arr.splice(at + 1, 0, p);
            }
        }
        function ordered() {
            if (order)
                return order;
            if (!sorted) {
                orderCmp = chainComparator();
                sorted = state.rows.slice(); // never sort the store itself
                if (orderCmp)
                    sorted.sort(orderCmp);
                placeProducers(sorted);
            }
            orderTest = definition?.filter?.kind === "match" ? row => row.custom || rowText(row).search.includes(state.filter.toLowerCase()) : queryMatcher(state.filter);
            order = definition?.filter?.kind === "match" && controller ? controller.matchRows(sorted)
                : orderTest ? sorted.filter((r) => !standing(r) || orderTest(r)) : sorted.slice();
            return order;
        }
        function pageCount() {
            return pageSize ? Math.max(1, Math.ceil((remotePaging() && sourceTotal !== null ? sourceTotal : ordered().length) / pageSize)) : 1;
        }
        // The virtualizer receives the page slice unless continuous mode supplies the full list.
        function paged() {
            const rows = ordered();
            if (remotePaging() || !pageSize || continuous)
                return rows;
            if (page >= pageCount())
                page = pageCount() - 1; // the set shrank under it
            const at = page * pageSize;
            return rows.slice(at, at + pageSize);
        }
        // In continuous mode the cursor page is derived from the viewport.
        function cursorPage() {
            if (!pageSize)
                return 0;
            if (!continuous)
                return Math.min(page, pageCount() - 1);
            const i = state.selected === null
                ? -1 : ordered().findIndex((r) => r.id === state.selected);
            return i === -1 ? Math.min(page, pageCount() - 1) : Math.floor(i / pageSize);
        }
        // Use the cursor page for API-visible rows even while continuous mode renders the full list.
        function shownRows() {
            const rows = ordered();
            if (!pageSize || !continuous)
                return paged();
            const at = cursorPage() * pageSize;
            return rows.slice(at, at + pageSize);
        }
        // Translate to the corresponding absolute row when entering continuous mode.
        function goContinuous() {
            if (remotePaging() || !pageSize || continuous || variableRows())
                return;
            const skipped = page * pageSize;
            continuous = true;
            scroll.scrollTop += skipped * geom.row;
            if (selAt >= 0)
                selAt += skipped;
        }
        function matches(r) { return !orderTest || orderTest(r); }
        // Fit widths from cell contents and reserved badge choices. Headers have a separate allowance.
        function colWidths() {
            if (widths)
                return widths;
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
                    if (n > cell[i])
                        cell[i] = n;
                }
            }
            const fitted = cols.map((c, i) => {
                const at = chain.findIndex(({ key }) => key.column === c.key);
                // See ../../docs/web-renderer.org for the separate allowance for header marks.
                const mark = at === -1 ? 0 : sortMark(chain, at).length + 1;
                const head = String(c.header ?? c.key).length;
                const doctor = !definition && c.key === "doctor";
                const toned = o.cellTone && rows.some(row => o.cellTone(row, c));
                const pill = doctor ? 20 : ((c.type === "badge" && cell[i]) || toned) ? PILL_PAD : 0;
                if (doctor)
                    cell[i] = head;
                return { ch: c.widthPx === undefined ? Math.max((c.minWidthCh || 0) + mark, fill ? (cell[i] || head) + mark
                        : Math.max(head + mark, cell[i])) : 0,
                    ground: c.widthPx === undefined ? CELL_PAD + pill : c.widthPx };
            });
            if (rows.length)
                widths = fitted;
            return fitted;
        }
        function fitColumns() { widths = null; repaint(true); }
        function tagsRoom() {
            const at = multiColumn();
            if (at === -1 || fillColumn() === -1)
                return Infinity;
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
            if (fill && chrome) {
                ch += BOX_CH;
                pad += CELL_PAD;
            }
            for (let i = 0; i < colEls.length; i++) {
                const n = fill && !cols[i].fitContent ? Math.min(w[i].ch, COL_MAX_CH) : w[i].ch;
                const px = fill && i === at ? "" : cols[i].widthPx !== undefined ? `${cols[i].widthPx}px` : `calc(${n}ch + ${w[i].ground}px)`;
                if (fill && i !== at) {
                    ch += n;
                    pad += w[i].ground;
                }
                if (colEls[i].style.width !== px)
                    colEls[i].style.width = px;
            }
            const min = fill ? `calc(${ch}ch + ${pad}px)` : "";
            if (table.style.minWidth !== min)
                table.style.minWidth = min;
        }
        function renderHead() {
            if (dead)
                return;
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
            if (heldHeader)
                heldHeader.input.remove();
            colgroup.innerHTML = "";
            headRow.innerHTML = "";
            colEls = [];
            arrowEls = [];
            // Omit the gutter from column and arrow arrays to preserve data-column indexing.
            if (chrome) {
                const gut = document.createElement("col");
                gut.className = "tv-gut"; // pinned to the glyph's measure by the sheet
                colgroup.appendChild(gut);
                const box = document.createElement("th");
                box.className = "tv-box"; // blank: the count is the hint line's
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
                const cell = headRow.querySelectorAll("th[data-key]")[heldHeader.col];
                if (cell) {
                    cell.replaceChildren(heldHeader.input);
                    heldHeader.cell = cell;
                    if (focusedHeader && (!definition || activeWidget()))
                        heldHeader.input.focus();
                }
            }
            applyWidths(); // the colgroup is new; the widths are not on it
        }
        const sortMark = (chain, at) => (chain[at].key.ascending ? "▲" : "▼")
            + (chain.length > 1 ? superscript(at + 1) : "");
        function renderArrows() {
            const chain = sortChain(), cols = columns();
            for (let i = 0; i < arrowEls.length; i++) {
                const at = chain.findIndex(({ key }) => key.column === cols[i].key);
                const mark = at === -1 ? "" : sortMark(chain, at);
                arrowEls[i].innerHTML = mark.length < 2 ? mark
                    : mark[0] + `<i class="tv-ord">${mark.slice(1)}</i>`;
                arrowEls[i].className = "tv-arrow" + (at === 0 ? " tv-lead" : "");
                arrowEls[i].style.display = at === -1 ? "none" : ""; // no empty arrow's margin
            }
        }
        // Share class derivation between HTML rendering and in-place updates.
        function linkedCell(r) { return r.linked ? titleColumn() : -1; }
        const standing = (r) => !r.producer;
        // Skip producer rows inside the movement walk so they consume no cursor steps.
        function standingFrom(rows, at, dir) {
            for (let i = at; i >= 0 && i < rows.length; i += dir)
                if (standing(rows[i]))
                    return i;
            return -1;
        }
        // Stripe by display index so partial windows retain the full list's parity.
        function rowClasses(r, i) {
            return [["tv-alt", i % 2 === 1],
                ["tv-producer", !!r.producer],
                ["tv-refused", !!(r.producer && r.refused)],
                ["tv-marked", markSet.shows(r.id)],
                ["tv-flagged", flagSet.shows(r.id)],
                ["tv-sel", r.id === state.selected]];
        }
        // Pass row and column derivations through so per-cell rendering avoids recalculation.
        function cellClasses(r, c, linkedAt, multi) {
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
        function cellSelectionClasses(id, c) {
            const inCol = c === state.selCol;
            return [["tv-colsel", inCol], ["tv-cell-sel", inCol && id === state.selected]];
        }
        function classAttr(pairs) {
            let out = "";
            for (let k = 0; k < pairs.length; k++)
                if (pairs[k][1])
                    out += out ? " " + pairs[k][0] : pairs[k][0];
            return out;
        }
        // Write only changed classes to keep selection movement cheap.
        function stampClasses(el, pairs) {
            const cl = el.classList;
            for (let k = 0; k < pairs.length; k++)
                if (cl.contains(pairs[k][0]) !== pairs[k][1])
                    cl.toggle(pairs[k][0], pairs[k][1]);
        }
        const familyProblemDetails = {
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
        function doctorHTML(row, summary) {
            if (!summary)
                return "";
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
        function rowHTML(r, i, multi, room) {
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
        function padHTML(h) {
            return `<tr class="tv-pad" style="height:${h}px">`
                + `<td colspan="${columns().length + chrome}"></td></tr>`;
        }
        function renderRows(force) {
            if (dead)
                return;
            if (composer)
                return; // no table behind the bar: nothing to paint
            keepSelection();
            const rows = paged();
            const total = rows.length;
            const rowH = geom.row;
            const port = scroll.clientHeight || rowH * 20; // before layout: a screenful
            // Overscan covers rounding and rows hidden by the sticky header.
            const top = Math.max(0, (scroll.scrollTop || 0) - geom.head);
            const variable = variableRows();
            const first = variable ? 0 : Math.max(0, Math.floor(top / rowH) - OVERSCAN);
            const last = variable ? total : Math.min(total, first + Math.ceil(port / rowH) + OVERSCAN * 2);
            if (!force && first === win.first && last === win.last)
                return;
            win.first = first;
            win.last = last;
            win.rows = rows;
            // Read the fitted width once per window so every cell cuts against the same measure.
            const multi = multiColumn(), room = tagsRoom();
            let html = first > 0 ? padHTML(first * rowH) : "";
            for (let i = first; i < last; i++)
                html += rowHTML(rows[i], i, multi, room);
            if (last < total)
                html += padHTML((total - last) * rowH);
            const heldEditor = cellEdit && cellEdit.kind === "cell" ? cellEdit : null;
            const editorFocused = !!heldEditor && heldEditor.input.contains(document.activeElement);
            for (const clean of renderedCleanups)
                clean();
            renderedCleanups = [];
            if (heldEditor)
                heldEditor.input.remove();
            tbody.innerHTML = html;
            const renderers = columns().map((column, index) => ({ column, index })).filter(entry => entry.column.render);
            if (renderers.length) {
                const rowNodes = tbody.querySelectorAll("tr[data-id]");
                for (let at = 0; at < rowNodes.length; at++) {
                    const row = rows[first + at];
                    const cells = rowNodes[at].querySelectorAll("td:not(.tv-box)");
                    for (const entry of renderers) {
                        const cleanup = entry.column.render(cells[entry.index], cellContext(row, entry.column));
                        if (typeof cleanup === "function")
                            renderedCleanups.push(cleanup);
                    }
                }
            }
            if (heldEditor) {
                const rowNode = [...tbody.querySelectorAll("tr[data-id]")].find(node => node.getAttribute("data-id") === heldEditor.id);
                const cell = rowNode?.querySelectorAll("td:not(.tv-box)")[heldEditor.col];
                if (cell) {
                    cell.replaceChildren(heldEditor.input);
                    heldEditor.cell = cell;
                    if (editorFocused && (!definition || activeWidget()))
                        heldEditor.input.focus();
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
            const tds = tbody.querySelectorAll("td:not(.tv-box)");
            const cols = columns();
            const over = [];
            for (let i = 0; i < tds.length; i++)
                over.push(tds[i].scrollWidth > tds[i].clientWidth + 1);
            const cuts = [];
            let canvas;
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
                if (!over[i])
                    continue;
                const cell = tds[i];
                const text = cell.textContent || "";
                cell.title = text;
                if (!canShorten || !cols[cell.cellIndex - chrome]?.wordBoundary ||
                    cell === cellEdit?.cell || cell.querySelector("input,textarea"))
                    continue;
                if (canvas === undefined)
                    canvas = document.createElement("canvas").getContext("2d");
                if (!canvas)
                    continue;
                const style = getComputedStyle(cell);
                canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                const room = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
                const ends = [...text.matchAll(/\S+(?=\s|$)/g)].map(match => match.index + match[0].length);
                let lo = 0, hi = ends.length;
                while (lo < hi) {
                    const mid = (lo + hi) >>> 1;
                    if (canvas.measureText(text.slice(0, ends[mid]) + " …").width <= room)
                        lo = mid + 1;
                    else
                        hi = mid;
                }
                cuts.push({ cell, keep: lo ? ends[lo - 1] : 0 });
            }
            for (const { cell, keep } of cuts) {
                // Keep inline links and formatting in the surviving text.
                const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
                let node, offset = keep;
                while ((node = walker.nextNode())) {
                    const length = node.textContent.length;
                    if (offset > length) {
                        offset -= length;
                        continue;
                    }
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
            if (!hasHint)
                return; // the node was never appended
            hint.innerHTML = hintHTML(ordered().length);
        }
        function measure() {
            if (variableRows())
                return;
            const tr = tbody.querySelector("tr[data-id]");
            if (!tr || typeof tr.getBoundingClientRect !== "function")
                return;
            const head = thead.getBoundingClientRect().height;
            if (head > 0)
                geom.head = head;
            const h = tr.getBoundingClientRect().height;
            if (h > 0 && Math.abs(h - geom.row) > 0.5 && !remeasuring) {
                geom.row = h; // the spacers are wrong; redraw once
                remeasuring = true;
                renderRows(true);
                remeasuring = false;
            }
        }
        // Use modeled geometry while the DOM window still represents the previous row count.
        function maxScroll(port) {
            const rows = paged();
            const content = win.rows.length === rows.length
                ? scroll.scrollHeight : geom.head + rows.length * geom.row;
            return Math.max(0, content - port);
        }
        function pageInfo() {
            const total = remotePaging() && sourceTotal !== null ? sourceTotal : ordered().length;
            const pages = pageCount();
            const at = cursorPage();
            return pageSize
                ? { page: at + 1, pages, from: total ? at * pageSize + 1 : 0,
                    to: Math.min(total, at * pageSize + (remotePaging() ? ordered().length : pageSize)), total }
                : { page: 1, pages: 1, from: total ? 1 : 0, to: total, total };
        }
        function grouped(n) {
            return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        }
        function pagerHTML() {
            const p = pageInfo();
            const span = p.from === p.to
                ? grouped(p.from) : `${grouped(p.from)}–${grouped(p.to)}`;
            const step = (dir, label, can) => `<b class="tv-pg${can ? "" : " tv-pg-off"}" data-pg="${dir}">${label}</b>`;
            return `${esc(span)} of ${esc(grouped(p.total))}`
                + ` · ${step(-1, "‹ prev", p.page > 1)}`
                + ` · ${step(1, "next ›", p.page < p.pages)}`;
        }
        function hintHTML(shown) {
            const total = state.rows.length;
            const count = shown === total ? `${total} rows` : `${shown}/${total} rows`;
            let out = pageCount() > 1 ? pagerHTML() : `${esc(count)}`;
            if (footerStatus)
                out += ` · ${esc(footerStatus)}`;
            if (showSortStatus) {
                const chain = sortText();
                out += ` · ${esc(chain ? `sort ${chain}` : "unsorted")}`;
            }
            if (actionHints)
                for (const a of actions()) {
                    if (!a.key)
                        continue;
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
        function cellCol(col) {
            if (col === null || col === undefined)
                return null;
            const at = Math.trunc(col);
            return at >= 0 && at < columns().length ? at : null;
        }
        function setSelected(id, col) {
            // Pointer and keyboard selection observe the same restriction on producer rows.
            const on = state.rows.find((r) => r.id === id);
            if (on && !standing(on))
                return;
            state.selected = id ?? null;
            state.selCol = id === null || id === undefined ? null : cellCol(col);
            selAt = indexOfSelected();
            stampSelection();
            if (api)
                notify();
        }
        // Keep the cursor near the previous screen position when its row disappears.
        function keepSelection() {
            if (state.selected === null)
                return;
            const rows = paged();
            if (!rows.length) {
                state.selected = null;
                state.selCol = null;
                selAt = -1;
                return;
            }
            if (selAt >= 0 && rows[selAt] && rows[selAt].id === state.selected)
                return;
            if (rows.some((r) => r.id === state.selected))
                return;
            const want = Math.max(0, Math.min(rows.length - 1, selAt));
            // The old slot may now hold a producer row. Choose the closest selectable row.
            const at = standingFrom(rows, want, 1);
            selAt = at === -1 ? standingFrom(rows, want, -1) : at;
            if (selAt === -1) {
                state.selected = null;
                state.selCol = null;
                return;
            }
            state.selected = rows[selAt].id;
        }
        function indexOfSelected() {
            if (state.selected === null)
                return -1;
            const rows = paged();
            // Reuse the cached selection index only while it still names the selected row.
            if (selAt >= 0 && rows[selAt] && rows[selAt].id === state.selected)
                return selAt;
            return rows.findIndex((r) => r.id === state.selected);
        }
        // Update selection classes in place to keep the current window and editor nodes.
        function stampSelection() {
            const trs = tbody.children;
            let k = 0;
            for (let i = 0; i < trs.length; i++) {
                const tr = trs[i];
                if (tr.dataset.id === undefined)
                    continue; // a spacer, not a row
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
        function rowState(drawn) {
            const ids = new Set();
            return {
                ids,
                shows(id) { return drawn() && ids.has(id); },
                toggle(id) {
                    const on = !ids.has(id);
                    if (on)
                        ids.add(id);
                    else
                        ids.delete(id);
                    paintMarks();
                    return on;
                },
                drop(id) { if (ids.delete(id))
                    paintMarks(); },
                addAll(rows) {
                    const before = ids.size;
                    for (const r of rows)
                        ids.add(r.id);
                    if (ids.size !== before)
                        paintMarks();
                    return ids.size;
                },
                clear() {
                    if (!ids.size)
                        return;
                    ids.clear();
                    paintMarks();
                },
                // Return visible IDs in display order followed by hidden IDs.
                list() {
                    const out = shownRows().filter((r) => ids.has(r.id)).map((r) => r.id);
                    const shown = new Set(out);
                    for (const id of ids)
                        if (!shown.has(id))
                            out.push(id);
                    return out;
                },
            };
        }
        const markSet = rowState(() => marks);
        const flagSet = rowState(() => flags);
        // Mark the entire current filtered set across pages.
        function markAll() {
            return marks ? markSet.addAll(ordered().filter(standing)) : 0;
        }
        function paintMarks() {
            wantSelection = true;
            wantHint = true;
            schedule();
        }
        function selectRow(id, col) {
            let rows = paged();
            let i = rows.findIndex((r) => r.id === id);
            if (i === -1 && pageSize && !continuous) {
                const index = ordered().findIndex((row) => row.id === id);
                if (index < 0)
                    return false;
                const target = Math.floor(index / pageSize);
                if (target !== page) {
                    page = target;
                    renderRows(true);
                }
                rows = paged();
                i = rows.findIndex((r) => r.id === id);
            }
            if (i === -1 || !standing(rows[i]))
                return false;
            const was = selAt;
            state.selected = id;
            state.selCol = cellCol(col);
            selAt = i;
            paintSelection(was);
            if (api)
                notify();
            return true;
        }
        function paintSelection(was) {
            wantSelection = true;
            if (flagHelp)
                wantHint = true;
            if (selAt >= 0)
                easeToRow(selAt, was === undefined ? selAt : was);
            // Stamp selection immediately so movement does not flicker while the window update waits.
            stampSelection();
            schedule();
        }
        // One frame loop owns scrolling, selection paint, and virtual window updates.
        let frameId = 0;
        let wantWindow = false; // the scroll moved; re-window if it has to
        let wantSelection = false; // the selection moved; re-stamp the marks
        let wantHint = false; // the count moved; rewrite the status line
        let easeAt = 0; // where the viewport is heading
        let easing = false;
        let aim = { row: -1, down: true, from: 0 };
        function schedule() { if (!frameId)
            frameId = frame(tick); }
        function tick() {
            frameId = 0;
            if (easing) {
                // Measure in the frame that owns the scroll step so stale geometry cannot stop it early.
                measure();
                const port = scroll.clientHeight || 0;
                if (port)
                    easeAt = aimed(port);
                const step = easeAt - scroll.scrollTop;
                if (Math.abs(step) < SNAP_PX) {
                    scroll.scrollTop = easeAt;
                    easing = false;
                }
                else {
                    const was = scroll.scrollTop;
                    scroll.scrollTop = was + step * EASE;
                    // Treat a rejected scroll step as arrival because the browser clamps fractional ends.
                    if (scroll.scrollTop === was) {
                        if (stackedRows())
                            scroll.scrollTop = easeAt;
                        easing = false;
                    }
                }
                wantWindow = true;
            }
            // Use repaint for window updates so an open editor survives rebuilt rows.
            if (wantWindow || wantSelection)
                repaint();
            if (wantSelection)
                stampSelection();
            if (wantHint)
                renderHint();
            wantWindow = wantSelection = false;
            if (easing)
                schedule();
        }
        function aimed(port) {
            const element = variableRows() ? tbody.children[aim.row] : null;
            const bounds = element?.getBoundingClientRect();
            const top = bounds ? bounds.top - scroll.getBoundingClientRect().top + scroll.scrollTop - (scroll.clientTop || 0)
                : geom.head + aim.row * geom.row;
            const foot = top + (bounds ? bounds.height : geom.row);
            let to = aim.from;
            if (aim.down) {
                if (foot - aim.from > port * 2 / 3)
                    to = foot - port * 2 / 3;
            }
            else if (top - aim.from < port / 3)
                to = top - port / 3;
            return Math.max(0, Math.min(maxScroll(port), to));
        }
        // Retarget from the pending destination so repeated keys cannot move the scroll origin.
        function easeToRow(i, was) {
            const port = scroll.clientHeight || 0;
            if (!port)
                return;
            const from = easing ? easeAt : scroll.scrollTop;
            aim = { row: i, down: was < 0 || i >= was, from }; // downward, or the first pick
            const to = aimed(port);
            if (to === from && !easing)
                return; // the band already holds it
            if (calm) {
                scroll.scrollTop = to;
                easing = false;
                return;
            }
            easeAt = to;
            easing = true;
        }
        // A narrowed session offers and commits only filtering tokens.
        let narrowing = false;
        // Report each rejected spelling once per session.
        let spoken = new Set();
        function openFilter(how) {
            narrowing = !!(how && how.narrow === true);
            spoken = new Set();
            input.placeholder = narrowing ? NARROW_HINT : WHOLE_HINT;
            if (dock === "overlay")
                veil.style.display = "";
            // Reveal the docked box before focusing it.
            if (dock === "strip")
                root.classList.add("tv-typing");
            input.focus();
            if (input.select)
                input.select();
        }
        function closeFilter() {
            closeAc();
            if (dock === "overlay")
                veil.style.display = "none";
            input.blur(); // the blur listener un-summons; one owner for the class
        }
        // Discard session refusals when closing the narrowed box.
        function endNarrow() {
            if (definition?.filter?.kind === "match") {
                narrowing = false;
                return;
            }
            if (!narrowing)
                return;
            const kept = typedQuery(); // the box, less what it refused
            narrowing = false;
            spoken = new Set();
            input.placeholder = WHOLE_HINT;
            if (kept !== input.value.trim()) {
                input.value = kept;
                renderNegation();
            }
        }
        function clearTyped() {
            if (!input.value)
                return false;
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
            if (input.setSelectionRange)
                input.setSelectionRange(1, 1);
            renderNegation();
            return true;
        }
        const filtering = () => document.activeElement === input;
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
        function turnTo(to, land) {
            const pages = pageCount();
            const at = Math.max(0, Math.min(pages - 1, to));
            if (at === page && !continuous)
                return false;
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
        function landPage(land, col, forceRender = true) {
            // A producer can empty the list while continuous scrolling is in flight.
            const rows = paged();
            if (!rows.length) {
                renderRows(forceRender);
                return;
            }
            const first = land === "first";
            scroll.scrollTop = first ? 0 : maxScroll(scroll.clientHeight || 0);
            easing = false;
            selAt = first ? -1 : rows.length;
            renderRows(forceRender);
            selectRow(rows[first ? 0 : rows.length - 1].id, col ?? undefined);
        }
        function selectStep(step) {
            let rows = paged();
            if (!rows.length)
                return false;
            const dir = step < 0 ? -1 : 1;
            const col = state.selCol;
            const at = state.selected === null
                ? -1 : rows.findIndex((r) => r.id === state.selected);
            const from = at === -1 ? (dir > 0 ? 0 : rows.length - 1) : at + dir;
            const next = standingFrom(rows, from, dir);
            if (next !== -1)
                return selectRow(rows[next].id, col ?? undefined);
            if (remotePaging()) {
                return turnTo(page + dir, dir > 0 ? "first" : "last");
            }
            if (!pageSize || continuous)
                return false; // the true end of the set
            if (variableRows())
                return turnTo(page + dir, dir > 0 ? "first" : "last");
            goContinuous();
            rows = paged();
            const here = rows.findIndex((r) => r.id === state.selected);
            const across = standingFrom(rows, here + dir, dir);
            if (across === -1)
                return false;
            return selectRow(rows[across].id, col ?? undefined);
        }
        function selectFirstVisible() {
            const rows = paged();
            if (!rows.length)
                return;
            if (state.selected !== null && rows.some((r) => r.id === state.selected))
                return;
            selectRow(rows[0].id, state.selCol ?? undefined);
        }
        // All sort gestures install their chain through the same redraw path.
        function applyChain(chain) {
            state.sortKeys = chain;
            page = 0; // a different order, read from the top
            continuous = false;
            dropSorted();
            scroll.scrollTop = 0;
            renderArrows();
            renderChips();
            renderRows(true);
        }
        const sameChain = (a, b) => a.length === b.length
            && a.every((k, i) => k.column === b[i].column && k.ascending === b[i].ascending
                && !!k.nullsFirst === !!b[i].nullsFirst);
        function sortTo(key, ascending) {
            if (!colByKey(key))
                return false;
            stated = [{ column: key, ascending, nullsFirst: false }];
            applyChain(stated); // a stated order is in force as it is stated
            return true;
        }
        function sortPromote(key) {
            const col = colByKey(key);
            if (!col || col.sortable !== true)
                return false;
            const chain = state.sortKeys, lead = chain[0];
            writeSort(lead && lead.column === key
                ? [{ column: key, ascending: !lead.ascending, nullsFirst: lead.nullsFirst }]
                    .concat(chain.slice(1))
                : [{ column: key, ascending: true, nullsFirst: false }]
                    .concat(chain.filter((k) => k.column !== key)));
            return true;
        }
        // Rewrite the applied sort chips before delivering the query.
        function writeSort(chain) {
            const keys = queryKeys();
            chips = chips.filter((c) => !parseQuery(c, keys).some((t) => t.key === SORT_KEY));
            if (chain.length)
                pushChip(sortToken(chain));
            renderChips();
            deliver();
        }
        function dispatch(command, row) {
            if (!row)
                return;
            if (definition) {
                setSelected(row.id);
                widgetDispatch(command);
                return;
            }
            if (o.onAction)
                o.onAction(command, row.id, row);
            root.dispatchEvent(new CustomEvent("tableview-action", { detail: { command, id: row.id, row } }));
        }
        function followLink(target, row) {
            if (o.onLink) {
                o.onLink(target, row);
            }
            else if (/^https?:\/\//i.test(target))
                window.open(target, "_blank", "noopener");
            root.dispatchEvent(new CustomEvent("tableview-link", { detail: { target, row } }));
        }
        function defaultCommand() {
            const a = actions().find((x) => x.key === "RET") || actions()[0];
            return a && a.command;
        }
        const hit = (e) => e.target;
        const rowOf = (rows, tr) => rows.find((r) => r.id === tr.dataset.id);
        // Convert gutter-adjusted DOM positions to data-column indices in one place.
        function colOf(tr, td) {
            if (!td)
                return null;
            const at = Array.prototype.indexOf.call(tr.children, td) - chrome;
            return at < 0 ? null : at;
        }
        const onBox = (target) => markGutter && !!target.closest("td.tv-box");
        const onMarkEdge = (event, tr) => {
            const x = event.clientX - tr.getBoundingClientRect().left;
            return marks && !markGutter && x >= 0 && x <= 6;
        };
        scroll.addEventListener("click", (e) => {
            const t = hit(e);
            if (!t)
                return;
            const a = t.closest("a.tv-link");
            if (a) {
                e.preventDefault();
                const tr = a.closest("tr[data-id]");
                followLink(a.dataset.target, (tr && rowOf(state.rows, tr)) || null);
                return;
            }
            const th = t.closest("th[data-key]");
            if (th) {
                sortPromote(String(th.dataset.key));
                return;
            }
            const tr = t.closest("tr[data-id]");
            if (!tr)
                return;
            if (onBox(t) || onMarkEdge(e, tr)) {
                if (tr.dataset.id !== undefined)
                    markSet.toggle(tr.dataset.id);
                notify();
                return;
            }
            setSelected(tr.dataset.id ?? null, colOf(tr, t.closest("td")));
            if (definition) {
                // Pointer activation requires a target drawn inside the cell. The bare cell only selects.
                const column = state.selCol === null ? null : columns()[state.selCol], td = t.closest("td");
                if (column?.activate && "action" in column.activate && td && t !== td) {
                    e.preventDefault();
                    widgetDispatch("activate");
                }
            }
            else if (t.closest(".tv-doctor")) {
                e.preventDefault();
                dispatch("headline-history", rowOf(state.rows, tr));
            }
        });
        let cellEdit = null;
        // Keep the same edit token on repaint and advance it on a fresh open.
        let cellToken = 0;
        const columnEditable = (col, id = null) => {
            const c = columns()[col];
            if (!definition)
                return !!(c && c.editable);
            if (controller)
                return controller.canEdit(id, c?.key || "");
            if (!c?.editor)
                return false;
            const row = state.rows.find(candidate => candidate.id === id);
            return !!row && (!c.editor.when || c.editor.when(cellContext(row, c)));
        };
        const cellRaw = (id, col) => {
            const r = state.rows.find((x) => x.id === id), c = columns()[col];
            return r && c ? String((r.cells || {})[c.key] ?? "") : "";
        };
        function closeCellEditor() {
            if (!cellEdit)
                return;
            const closing = cellEdit;
            const restoreFocus = closing.input.contains(document.activeElement);
            cellEdit = null;
            controller?.editorClosed();
            if (closing.cleanup)
                closing.cleanup();
            if (closing.custom?.destroy)
                closing.custom.destroy();
            renderRows(true);
            renderHead();
            if (restoreFocus && definition && activeWidget())
                root.focus();
        }
        function commitCellEditor() {
            if (!cellEdit)
                return;
            if (definition) {
                commitWidgetEdit();
                return;
            }
            const { id, col, kind, input } = cellEdit;
            const value = input.value;
            closeCellEditor();
            if (o.onEdit)
                o.onEdit(id, col, value, kind);
            root.dispatchEvent(new CustomEvent("tableview-edit", { detail: { id, col, value, kind } }));
        }
        // Close any existing editor before looking up the new cell because closing redraws the table.
        function openCellEditor(cell, id, col, kind, raw, sel, keep) {
            if (!cell)
                return false;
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
            if (column && column.secret)
                input.autocomplete = "off";
            input.value = raw;
            cell.innerHTML = "";
            cell.appendChild(input);
            const open = keep || { raw, token: ++cellToken };
            cellEdit = { cell, id, col, kind, input, raw: open.raw, token: open.token };
            if (definition) {
                const context = cellContext(state.rows.find(row => row.id === id) || { id: "", cells: {} }, column);
                const editor = kind === "header" ? column.headerEditor : column.editor;
                const edit = cellEdit;
                edit.contract = editor;
                edit.basis = undefined;
                edit.row = context.row;
                if (editor?.kind === "custom" && editor.mount) {
                    const custom = editor.mount(cell, context);
                    cell.replaceChildren(custom.element);
                    edit.custom = custom;
                    edit.input = custom.element;
                }
                else if (editor?.bind)
                    edit.cleanup = editor.bind(input, context);
            }
            if (definition)
                controller?.editorOpened();
            if (!cellEdit)
                return false;
            const opened = cellEdit;
            const field = opened.input;
            if (!definition || activeWidget()) {
                if (opened.custom?.focus)
                    opened.custom.focus();
                else
                    field.focus();
            }
            if (!checkbox) {
                if (sel && field.setSelectionRange)
                    field.setSelectionRange(sel[0], sel[1]);
                else if (field.select)
                    field.select();
            }
            field.addEventListener("beforeinput", e => { if (field.dataset.tvPending === "true")
                e.preventDefault(); });
            // A new keystroke clears the previous refusal in both the row and its model.
            field.addEventListener("input", () => {
                const tr = field.closest("tr.tv-producer.tv-refused");
                const row = tr && state.rows.find(candidate => candidate.producer && candidate.id === tr.getAttribute("data-id"));
                if (row) {
                    row.refused = "";
                    tr.classList.remove("tv-refused");
                }
            });
            field.addEventListener("click", e => { if (field.dataset.tvPending === "true" && field.type === "checkbox")
                e.preventDefault(); });
            field.addEventListener("keydown", (e) => {
                // Stop propagation so a host keymap cannot act on keys typed in the editor.
                e.stopPropagation();
                if (e.defaultPrevented)
                    return;
                if (field.dataset.tvPending === "true" && (e.key === " " || e.key === "Tab")) {
                    e.preventDefault();
                    return;
                }
                // Offer editor keys to the producer before reading widget commands.
                if (o.onCellKey && cellEdit && o.onCellKey(e, openCell()))
                    return;
                if (definition && editorKey(e))
                    return;
                if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    commitCellEditor();
                }
                else if (e.key === "Escape") {
                    e.preventDefault();
                    closeCellEditor();
                }
            });
            return true;
        }
        const openCell = () => ({
            id: cellEdit.id, col: cellEdit.col, key: keyOf(cellEdit.col),
            value: readEditorValue(), raw: cellEdit.raw, token: cellEdit.token
        });
        function readEditorValue() {
            const editing = cellEdit;
            return editing?.custom ? editing.custom.value() : editing?.input.value || "";
        }
        const keyOf = (col) => { const c = columns()[col]; return c ? c.key : ""; };
        // Producer drafts opt in to editing independently of their column.
        const producerRow = (id) => !standing(state.rows.find((r) => r.id === id) || {});
        function editCell(id, col, sel, raw, keep) {
            if (definition ? !columnEditable(col, id) : !producerRow(id) && !columnEditable(col))
                return false;
            closeCellEditor();
            const tr = ([...tbody.querySelectorAll("tr[data-id]")]
                .find((x) => x.dataset.id === id) || null);
            if (!tr)
                return false;
            const td = [...tr.querySelectorAll("td:not(.tv-box)")][col];
            return openCellEditor(td, id, col, "cell", raw == null ? cellRaw(id, col) : raw, sel, keep);
        }
        const getEditing = () => (cellEdit && cellEdit.kind === "cell"
            ? { id: cellEdit.id, col: cellEdit.col, key: keyOf(cellEdit.col), value: readEditorValue() } : null);
        function cellRect(id, col) {
            const tr = ([...tbody.querySelectorAll("tr[data-id]")]
                .find((x) => x.dataset.id === id) || null);
            const td = tr && [...tr.querySelectorAll("td:not(.tv-box)")][col];
            return td ? td.getBoundingClientRect() : null;
        }
        // Keep typed content, caret, and the original editor token when a repaint replaces its cell.
        function holdEditor() {
            const at = getEditing();
            if (!at || at.id === null)
                return null;
            const { input, raw, token } = cellEdit;
            return { id: at.id, col: at.col, value: readEditorValue(), raw, token,
                sel: [input.selectionStart ?? readEditorValue().length,
                    input.selectionEnd ?? readEditorValue().length] };
        }
        // Restore the caret on repaint. Selecting all would swallow the next keystroke.
        function resumeEditor(held) {
            if (held && !cellEdit)
                editCell(held.id, held.col, held.sel, held.value, held);
        }
        function repaint(force) {
            const held = holdEditor();
            renderRows(force);
            resumeEditor(held);
        }
        function editHeader(col) {
            if (definition ? !columns()[col]?.headerEditor : !columnEditable(col))
                return false;
            closeCellEditor();
            const th = [...headRow.querySelectorAll("th[data-key]")][col];
            const c = columns()[col];
            // Trim a blank header's placeholder space before opening the editor.
            return openCellEditor(th, null, col, "header", c ? String(c.header || "").trim() : "");
        }
        scroll.addEventListener("change", (event) => {
            const input = event.target;
            if (!(input instanceof HTMLInputElement) || !input.classList.contains("tv-cell-checkbox"))
                return;
            const tr = input.closest("tr[data-id]"), td = input.closest("td");
            if (!tr || !td)
                return;
            const id = tr.getAttribute("data-id"), col = colOf(tr, td), box = columns()[col]?.checkbox;
            if (!box)
                return;
            const value = input.checked ? box.checked : box.unchecked;
            if (definition) {
                const producer = !!state.rows.find(row => row.id === id)?.producer;
                if (cellEdit && !(producer && cellEdit.id === id && controller?.moveDraft(columns()[col].key))) {
                    input.checked = cellRaw(id, col) === box.checked;
                    api.setFooterStatus("finish or cancel the current edit first");
                    return;
                }
                if (!cellEdit)
                    editCell(id, col);
                if (!cellEdit)
                    return;
                cellEdit.input.value = value;
                cellEdit.input.checked = value === box.checked;
                // A draft switch remains open for editing. A data-row switch commits immediately.
                if (producer)
                    cellEdit.input.focus();
                else
                    commitWidgetEdit();
                return;
            }
            commitCellEditor();
            if (o.onEdit)
                o.onEdit(id, col, value, "cell");
            root.dispatchEvent(new CustomEvent("tableview-edit", { detail: { id, col, value, kind: "cell" } }));
            editCell(id, col, null, value);
        });
        // Header edits are explicit so a double-click cannot interfere with sort or column selection.
        scroll.addEventListener("dblclick", (e) => {
            const t = hit(e);
            if (!t)
                return;
            const tr = t.closest("tr[data-id]");
            const td = t.closest("td");
            if (tr && td && tr.dataset.id !== undefined
                && editCell(tr.dataset.id, colOf(tr, td)))
                e.stopImmediatePropagation();
        });
        let pressAt = 0, pressX = 0, pressY = 0, pressRan = false;
        let pressOn = null;
        function cancelPress() {
            if (pressAt) {
                clearTimeout(pressAt);
                pressAt = 0;
            }
            pressOn = null;
        }
        scroll.addEventListener("touchstart", (e) => {
            const t = hit(e);
            const tr = t && t.closest("tr[data-id]");
            const touch = e.touches && e.touches[0];
            if (!tr || !touch)
                return;
            // Let gutter taps complete normally so long-press suppression cannot swallow the checkbox click.
            if (onBox(t) || (t && t.closest(".tv-doctor")))
                return;
            // Long-press activation follows the same producer-row restriction as cursor navigation.
            if (!standing(rowOf(state.rows, tr) || {}))
                return;
            cancelPress();
            pressRan = false;
            pressOn = tr.dataset.id ?? null;
            pressX = touch.clientX;
            pressY = touch.clientY;
            const at = colOf(tr, t.closest("td"));
            pressAt = setTimeout(() => {
                pressAt = 0;
                if (pressOn === null)
                    return;
                pressRan = true;
                setSelected(pressOn, at);
                if (definition)
                    widgetDispatch("activate");
                else {
                    const cmd = defaultCommand();
                    if (cmd)
                        dispatch(cmd, state.rows.find((r) => r.id === pressOn));
                }
            }, LONG_PRESS);
        });
        scroll.addEventListener("touchmove", (e) => {
            const touch = e.touches && e.touches[0];
            if (!touch || pressOn === null)
                return;
            if (Math.abs(touch.clientX - pressX) > PRESS_SLOP
                || Math.abs(touch.clientY - pressY) > PRESS_SLOP)
                cancelPress();
        });
        scroll.addEventListener("touchend", (e) => {
            if (pressRan) {
                e.preventDefault();
                pressRan = false;
            }
            cancelPress();
        });
        scroll.addEventListener("touchcancel", cancelPress);
        scroll.addEventListener("dblclick", (e) => {
            const t = hit(e);
            if (!definition && t && t.closest(".tv-doctor")) {
                e.preventDefault();
                return;
            }
            const tr = t && t.closest("tr[data-id]");
            if (!tr)
                return;
            const r = rowOf(state.rows, tr);
            if (!r || !standing(r))
                return;
            if (definition) {
                const col = colOf(tr, t.closest("td"));
                if (columns()[col]?.activate && "action" in columns()[col].activate) {
                    e.preventDefault();
                    return;
                }
                setSelected(r.id, col);
                widgetDispatch("activate");
            }
            else {
                const cmd = defaultCommand();
                if (cmd)
                    dispatch(cmd, r);
            }
        });
        scroll.addEventListener("scroll", () => { wantWindow = true; cancelPress(); schedule(); });
        for (const how of ["wheel", "touchmove", "pointerdown", "keydown"])
            scroll.addEventListener(how, cancelEase);
        let chips = [];
        // The narrowed box keeps multiword input as one substring phrase.
        function phraseQuery(value) {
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
        let crumbs = [];
        // Exclude refused shaping tokens before delivering a narrowed query, even while the text remains in the box.
        function typedQuery() {
            const v = input.value;
            if (!narrowing || !v.trim())
                return v.trim();
            const phrase = phraseQuery(v);
            if (phrase !== null)
                return phrase;
            const kept = [];
            for (const t of parseQuery(v, queryKeys()))
                if (!shapesView(t.key))
                    kept.push(v.slice(t.start, t.end));
            return kept.join(" ");
        }
        function effectiveQuery() {
            const typed = typedQuery();
            if (!chips.length)
                return typed;
            const front = chips.join(" ");
            return typed ? front + " " + typed : front;
        }
        function crumbOf(c) {
            return c && typeof c === "object"
                ? { label: String(c.label ?? ""), query: String(c.query ?? "") } : null;
        }
        // Chip aliases affect presentation only. Delivery uses the unmodified query.
        function chipText(tok) {
            if (chipLabel) {
                const alias = chipLabel(tok);
                if (typeof alias === "string" && alias)
                    return alias;
            }
            return spelled(tok);
        }
        // Render a negation label without changing its source token.
        function chipFace(tok) {
            const text = chipText(tok), t = asToken(tok);
            if (!t || !t.negated)
                return `<span class="tv-chip-body">${esc(text)}</span>`;
            const body = text.startsWith("-") ? text.slice(1) : text;
            return `<span class="tv-chip-neg">NOT</span>`
                + `<span class="tv-chip-body">${esc(body)}</span>`;
        }
        function spelled(tok) {
            const t = asToken(tok);
            if (!t || t.key !== null || !t.value || producerTerm(t))
                return tok;
            const value = /[\s&"]/.test(t.value) ? `"${t.value}"` : t.value;
            return `${signMark(t)}${SUBSTRING_KEY}:${value}`;
        }
        function crumbStrip() {
            if (crumbs.length <= CRUMB_MAX)
                return crumbs.map((c) => c.label);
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
                html += `<span class="tv-pin${pinned ? " tv-pinned" : ""}" title="${pinned ? "this view is the default" : "pin this view as the default"}">📌</span>`;
            chipsEl.innerHTML = html;
            chipsEl.style.display = (crumbs.length || chips.length
                || (onPin && dock !== "strip")) ? "" : "none";
            if (dock === "strip" && onPin) {
                pinEl.className = `tv-pin${pinned ? " tv-pinned" : ""}`;
                pinEl.title = pinned ? "this view is the default" : "pin this view as the default";
                pinEl.textContent = "📌";
            }
        }
        const asToken = (tok) => parseQuery(tok, queryKeys())[0];
        function ordersRows(tok) {
            const t = asToken(tok);
            if (!t || t.key !== SORT_KEY)
                return false;
            return sortSegments(t).some((s) => s.toLowerCase() === NONE_META
                || !!sortKeyOf(s, namesColumn));
        }
        // Unknown producer column names still count as column selections.
        function showsColumns(tok) {
            const t = asToken(tok);
            if (!t || t.key !== COLUMNS_KEY || t.negated || t.added)
                return false;
            return t.value.split(",").some((n) => n !== "");
        }
        function namesView(tok) {
            const t = asToken(tok);
            return !!t && t.key === VIEW_KEY && !t.negated && !t.added
                && savedViews().some(view => view.name.toLowerCase() === t.value.toLowerCase());
        }
        const chipClassOf = (tok) => (asToken(tok)?.negated ? " tv-chip-negated" : "")
            + (ordersRows(tok) ? " tv-chip-sort"
                : showsColumns(tok) ? " tv-chip-cols" : namesView(tok) ? " tv-chip-view" : "");
        function sortChip(q) {
            const chain = sortsIn(q, queryKeys(), namesColumn);
            return chain && chain.length ? sortToken(chain) : `${SORT_KEY}:${NONE_META}`;
        }
        function pushChip(tok) {
            if (ordersRows(tok)) {
                const at = chips.findIndex(ordersRows);
                const folded = sortChip(at === -1 ? tok : chips[at] + " " + tok);
                if (at === -1)
                    chips.push(folded);
                else
                    chips[at] = folded;
                return;
            }
            if (!chips.some((c) => c === tok))
                chips.push(tok);
        }
        // Match sign twins by meaning so different spellings can cancel.
        function twinAt(tok) {
            if (tok.negated === tok.added)
                return -1; // unsigned: no twin to find
            return chips.findIndex((c) => {
                const ts = parseQuery(c, queryKeys());
                if (ts.length !== 1)
                    return false;
                const t = ts[0];
                return t.negated === tok.added && t.added === tok.negated
                    && t.key === tok.key && t.value === tok.value;
            });
        }
        function commitChip(text, tok) {
            const at = twinAt(tok);
            if (at === -1)
                pushChip(text);
            else
                chips.splice(at, 1);
        }
        // The caller keeps rejected text in the box. Report each spelling once.
        function refuse(text) {
            if (spoken.has(text))
                return;
            spoken.add(text);
            if (onRefused)
                onRefused(text);
        }
        // A trailing unfinished token stays in the input unless the reader explicitly commits it.
        function chipUp(all) {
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
            if (!toks.length)
                return false;
            const last = toks[toks.length - 1];
            const keep = !all && last.end === v.length ? last : null;
            const left = [];
            let moved = false;
            // Commit in source order so successive opposing tokens can cancel within one input.
            for (const t of toks) {
                if (t === keep)
                    continue;
                const text = v.slice(t.start, t.end);
                if (narrowing && shapesView(t.key)) {
                    left.push(text);
                    refuse(text);
                    continue;
                }
                commitChip(text, t);
                moved = true;
            }
            if (!moved)
                return false; // nothing finished: the box stands as typed
            if (keep)
                left.push(v.slice(keep.start));
            input.value = left.join(" ");
            renderNegation();
            if (input.setSelectionRange)
                input.setSelectionRange(input.value.length, input.value.length);
            renderChips();
            return true;
        }
        // A new query refits widths against its result set.
        function applyFilter() {
            const v = effectiveQuery();
            if (v === state.filter)
                return;
            state.filter = v;
            dropOrder(); // `sorted' stands: only the filter moved
            widths = null;
            scroll.scrollTop = 0;
            renderRows(true);
        }
        let lastQuery = "";
        function deliver(onFrame) {
            const q = effectiveQuery();
            // Suppress repeat deliveries because input and debounce paths can settle on the same query.
            if (q === lastQuery)
                return;
            lastQuery = q;
            page = 0; // a different question, read from the top
            continuous = false;
            // Install query sorting before notifying the producer.
            const chain = chainFor(q);
            if (!sameChain(chain, state.sortKeys))
                applyChain(chain);
            if (o.onFilter)
                o.onFilter(q);
            else if (onFrame)
                frame(applyFilter);
            else
                applyFilter();
            notify();
        }
        function stripLastToken() {
            if (input.value.trim()) {
                input.value = "";
                renderNegation();
                if (debounce) {
                    clearTimeout(debounce);
                    debounce = 0;
                }
                closeAc();
                deliver();
                return true;
            }
            if (!chips.length)
                return false;
            dropChip(chips.length - 1);
            return true;
        }
        function clearQuery() {
            const hadQuery = !!input.value || !!chips.length || !!lastQuery;
            if (debounce) {
                clearTimeout(debounce);
                debounce = 0;
            }
            input.value = "";
            chips.length = 0;
            closeAc();
            renderNegation();
            renderChips();
            if (definition?.filter?.kind === "match" && hadQuery)
                controller?.filterInput("");
            else
                deliver();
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
            if (start === null || end === null || start !== end)
                return false;
            const before = input.value.slice(0, start);
            if (!/(^|\s)not$/i.test(before))
                return false;
            input.value = before.slice(0, -3) + "-" + input.value.slice(end);
            const caret = start - 2;
            if (input.setSelectionRange)
                input.setSelectionRange(caret, caret);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
        }
        // A summoned box delivers on commit only.
        function armFilter() {
            if (summoned)
                return;
            if (debounce)
                clearTimeout(debounce);
            debounce = setTimeout(() => {
                debounce = 0;
                deliver(true);
            }, DEBOUNCE);
        }
        input.addEventListener("input", () => {
            renderNegation();
            if (o.onFilterInput)
                o.onFilterInput(input.value);
            armFilter();
            openAc();
        });
        // See ../../docs/web-renderer.org for renderer-local suggestion order.
        const AC_MAX = 12; // suggestions offered at once
        const TITLE_MAX = 5; // whole titles offered
        const TITLE_MIN = 2; // ... and only past this much typing
        const DOMAIN_MAX = 200; // distinct values kept before the prefix narrows them
        let ac = null;
        let acAt = 0;
        function domainOf(col) {
            let d = domains.get(col.key);
            if (!d) {
                const i = columns().indexOf(col);
                if (i === multiColumn()) {
                    const v = tagVocab();
                    const counts = new Map();
                    for (const tag of v.list)
                        counts.set(tag, (v.ids.get(tag) || new Set()).size);
                    d = { list: declaredMetas(col).concat(v.list), counts };
                    domains.set(col.key, d);
                    return d;
                }
                const fixed = domainValues(col);
                const counts = new Map();
                const found = [];
                for (const r of state.rows) {
                    if (!standing(r))
                        continue; // a producer's own row lends no value
                    const lower = rowText(r).cells[i];
                    if (!lower)
                        continue;
                    const n = counts.get(lower);
                    if (n !== undefined) {
                        counts.set(lower, n + 1);
                        continue;
                    }
                    counts.set(lower, 1);
                    if (!fixed && found.length < DOMAIN_MAX)
                        found.push(displayText((r.cells || {})[col.key]));
                }
                d = { list: fixed || found.sort(), counts };
                domains.set(col.key, d);
            }
            return d;
        }
        function tokenAtCaret() {
            const v = input.value;
            const caret = typeof input.selectionStart === "number" ? input.selectionStart : v.length;
            for (const t of parseQuery(v, queryKeys()))
                if (caret >= t.start && caret <= t.end)
                    return t;
            return null;
        }
        function stageAt() {
            const phrase = phraseQuery(input.value);
            if (phrase !== null) {
                const value = input.value.trim(), start = input.value.indexOf(value);
                const tok = { negated: false, added: false, key: null, value,
                    quoted: false, start, end: start + value.length, sep: -1 };
                return { stage: "key", tok, col: null, prefix: value };
            }
            const t = tokenAtCaret();
            if (!t || t.quoted)
                return null;
            if (t.key !== null) {
                // Suppress completion for shaping keys that a narrowed box would refuse at commit.
                if (narrowing && shapesView(t.key))
                    return null;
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
                if (!col)
                    return null;
                // Date operator heads open a value stage instead of completing the token.
                const onDate = dateColumn(columns().indexOf(col));
                return { stage: onDate ? "date" : "value", tok: t, col,
                    prefix: t.value.slice(t.value.lastIndexOf(ALT) + 1) };
            }
            if ((!t.value && !t.negated && !t.added) || splitAt(t.value) !== -1)
                return null;
            return { stage: "key", tok: t, col: null, prefix: t.value };
        }
        // Exclude the token under the caret when hiding alternatives already carried on the axis.
        function axisCarries(key, tok) {
            const keys = queryKeys();
            const out = new Set();
            const take = (q, skip) => {
                for (const t of parseQuery(q, keys)) {
                    if (t.key !== key || t.start === skip)
                        continue;
                    for (const alt of alternatives(t.value))
                        out.add(meant(alt.toLowerCase()));
                }
            };
            take(chips.join(" "), -1);
            take(input.value, tok.start);
            return out;
        }
        function suggestFor(st) {
            const p = st.prefix.toLowerCase();
            const viewStage = st.stage === "view";
            const out = [];
            if ((viewStage || st.stage === "key") && !narrowing && !st.tok.negated && !st.tok.added) {
                for (const { name, query } of savedViews()) {
                    if (!name || !name.toLowerCase().startsWith(p))
                        continue;
                    const viewToken = VIEW_KEY + ":" + fieldValue(name);
                    out.push({ text: viewStage ? name : viewToken, viewToken,
                        count: -1, full: true, dim: false, aside: query });
                    if (out.length === AC_MAX)
                        return out;
                }
            }
            if (viewStage)
                return out;
            if (st.stage === "sort") {
                const at = p.indexOf(":");
                const wantCol = at === -1 ? p : p.slice(0, at);
                const wantDir = at === -1 ? null : p.slice(at + 1);
                const chained = sortSegments(st.tok).slice(0, -1)
                    .map((s) => s.split(":")[0].toLowerCase());
                const offer = (text, dim) => out.push({ text, count: -1, full: true, dim: !!dim });
                if (!p && !chained.length && state.sortKeys.length)
                    out.push({ text: sortToken(state.sortKeys).slice(SORT_KEY.length + 1),
                        count: -1, full: false, dim: false });
                for (const c of columns()) {
                    if (out.length >= AC_MAX)
                        break;
                    if (c.sortable !== true)
                        continue;
                    const key = String(c.key), lower = key.toLowerCase();
                    if (chained.indexOf(lower) !== -1)
                        continue;
                    if (wantDir === null) {
                        if (!lower.startsWith(wantCol))
                            continue;
                        offer(key);
                        if (lower === wantCol)
                            offer(key + ":desc");
                    }
                    else if (lower === wantCol) {
                        for (const d of ["asc", "desc"])
                            if (d.startsWith(wantDir))
                                offer(key + ":" + d);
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
                    if (out.length >= AC_MAX)
                        break;
                    const key = String(c.key), lower = key.toLowerCase();
                    if (taken.indexOf(lower) !== -1)
                        continue;
                    if (!lower.startsWith(p))
                        continue;
                    out.push({ text: key, count: -1, full: true, dim: false });
                }
                return out.slice(0, AC_MAX);
            }
            if (!st.col) {
                const viewsOffered = out.length > 0;
                const terms = producerTerms.filter(term => term.toLowerCase().startsWith(p)).slice(0, AC_MAX - out.length);
                for (const term of terms)
                    out.push({ text: term, count: -1, full: true, dim: false, aside: "filter" });
                const hits = [];
                for (const c of columns()) {
                    if (!domainValues(c) && columns().indexOf(c) !== multiColumn())
                        continue;
                    const dom = domainOf(c);
                    for (const v of dom.list) {
                        const lower = String(v).toLowerCase();
                        if (!opensWith(lower, p))
                            continue;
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
                    const top = hits.shift();
                    out.push({ text: top.text, count: top.count, full: true, dim: top.dim });
                }
                const keys = offeredKeys();
                const opens = keys.filter((k) => k.toLowerCase().startsWith(p));
                for (const k of opens.filter((k) => k.toLowerCase() === p)
                    .concat(opens.filter((k) => k.toLowerCase() !== p))) {
                    out.push({ text: k + ":", count: -1, full: false, dim: false });
                    if (out.length === AC_MAX)
                        break;
                }
                for (const hit of hits) {
                    if (out.length === AC_MAX)
                        break;
                    out.push({ text: hit.text, count: hit.count, full: true, dim: hit.dim });
                }
                if (p.length >= TITLE_MIN) {
                    const opensT = [], holds = [];
                    for (const t of titleIndex().titles) {
                        if (t.lower.indexOf(p) === -1)
                            continue;
                        if (t.lower === p)
                            continue; // spelled already; the literal has it
                        if (t.lower.indexOf('"') !== -1)
                            continue;
                        (t.lower.startsWith(p) ? opensT : holds).push(t);
                    }
                    for (const t of opensT.concat(holds).slice(0, TITLE_MAX)) {
                        if (out.length === AC_MAX)
                            break;
                        const show = displayText(t.cell);
                        out.push({ text: `"${show}"`, show, aside: "title",
                            count: -1, full: true, dim: false });
                    }
                }
                const spelled = viewsOffered || terms.length > 0 || exact || keys.some((k) => k.toLowerCase() === p);
                out.splice(spelled ? 1 : 0, 0, literalOffer(st.prefix));
                if (out.length > AC_MAX)
                    out.pop();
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
            const carried = st.tok.added ? axisCarries(st.tok.key, st.tok) : null;
            let whole = null;
            for (const v of domain) {
                if (whole && out.length >= AC_MAX)
                    break;
                const lower = String(v).toLowerCase(), raw = head + String(v), text = fieldValue(raw);
                if (carried && carried.has(meant(raw.toLowerCase())))
                    continue;
                if (!opensWith(lower, p2))
                    continue;
                // Counts belong to literal domain values. A comparison can match a different set of rows.
                const meta = reserved(String(v), onDate);
                const item = { text, count: meta || head ? -1 : dom.counts.get(lower) || 0,
                    full: true, dim: meta };
                if (spells(lower, p2)) {
                    whole = item;
                    continue;
                }
                if (out.length < AC_MAX)
                    out.push(item);
            }
            // Comparison heads stay below completed values and keep the token open.
            if (onDate)
                for (const op of CMPS.filter((c) => c !== pd && c.startsWith(pd))) {
                    if (out.length >= AC_MAX)
                        break;
                    out.push({ text: op, count: -1, full: false, dim: true });
                }
            // Offer shift signs for complete bases and units only after a typed count.
            if (onDate) {
                const stem = shiftBase(p2);
                if (stem)
                    for (const sign of SHIFT_SIGNS) {
                        if (out.length >= AC_MAX)
                            break;
                        out.push({ text: head + stem + sign, count: -1, full: false, dim: true });
                    }
                const hs = AC_SHIFT.exec(p2);
                const typed = hs ? shiftBase(p2.slice(0, hs.index)) : null;
                if (hs && typed !== null)
                    for (const u of UNITS) {
                        if (out.length >= AC_MAX)
                            break;
                        out.push({ text: head + typed + hs[1] + hs[2] + u,
                            count: -1, full: true, dim: true });
                    }
            }
            if (whole) {
                out.unshift(whole);
                if (out.length > AC_MAX)
                    out.pop();
            }
            return out;
        }
        const fieldValue = (text) => /[\s&]/.test(text) ? `"${text}"` : text;
        function literalOffer(text) {
            const value = /[\s:&"]/.test(text) ? `"${text}"` : text;
            const tok = `${SUBSTRING_KEY}:${value}`;
            return { text: tok, show: tok, aside: "text search",
                count: -1, full: true, dim: false };
        }
        // Cache distinct raw title cells and expand links only for the few suggestions rendered.
        let wordIndex = null;
        function titleIndex() {
            if (wordIndex)
                return wordIndex;
            const at = titleColumn();
            const titles = [];
            const seen = new Set();
            const titleKey = at === -1 ? "" : columns()[at].key;
            if (at !== -1)
                for (const r of state.rows) {
                    const lower = rowText(r).cells[at];
                    if (!lower || seen.has(lower))
                        continue;
                    seen.add(lower);
                    titles.push({ lower, cell: (r.cells || {})[titleKey] });
                }
            wordIndex = { titles };
            return wordIndex;
        }
        function closeAc() {
            if (!ac)
                return;
            ac = null;
            acEl.innerHTML = "";
            acEl.style.display = "none";
        }
        function renderAc() {
            if (!ac)
                return;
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
            if (!st) {
                closeAc();
                return;
            }
            const items = suggestFor(st);
            if (!items.length) {
                closeAc();
                return;
            }
            ac = { stage: st.stage, tok: st.tok, items };
            acAt = 0;
            renderAc();
        }
        function moveAc(step) {
            if (!ac)
                return;
            const n = ac.items.length;
            acAt = (acAt + step + n) % n;
            renderAc();
        }
        function acceptAc(item) {
            if (!ac)
                return;
            if (item.viewToken) {
                if (debounce) {
                    clearTimeout(debounce);
                    debounce = 0;
                }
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
                : v.slice(t.start, Math.max(t.sep + 1, bar + 1, comma + 1, arrow === -1 ? 0 : arrow + SORT_ARROW.length));
            const ins = head + item.text + (item.full ? " " : "");
            input.value = v.slice(0, t.start) + ins + v.slice(t.end);
            renderNegation();
            const caret = t.start + ins.length;
            if (input.setSelectionRange)
                input.setSelectionRange(caret, caret);
            armFilter();
            openAc(); // a key opens its values; a finished value closes the list
        }
        acEl.addEventListener("mousedown", (e) => e.preventDefault()); // the box keeps focus
        acEl.addEventListener("click", (e) => {
            const t = hit(e);
            const item = t && t.closest(".tv-ac-item");
            if (item && ac)
                acceptAc(ac.items[Number(item.dataset.i)]);
        });
        // Hide the summoned box on blur, including native Tab and row clicks.
        input.addEventListener("blur", () => {
            closeAc();
            endNarrow(); // the session is the box's; one owner for the flag
            if (dock === "strip")
                root.classList.remove("tv-typing");
        });
        // Cancel the pending debounce before delivering an explicit commit.
        function flushFilter(all) {
            if (debounce) {
                clearTimeout(debounce);
                debounce = 0;
            }
            chipUp(all);
            deliver(); // synchronous: Enter waits for no frame
        }
        input.addEventListener("keydown", (e) => {
            if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === "Backspace") {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat)
                    clearQuery();
                return;
            }
            if (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "s") {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (definition?.filter?.kind === "match" && matchKey(e))
                return;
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
                    if (down) {
                        moveAc(1);
                        return;
                    }
                    if (up) {
                        moveAc(-1);
                        return;
                    }
                    // Inline Escape dismisses the picker even while suggestions stand open.
                    if (e.key === "Escape") {
                        closeAc();
                        if (inline)
                            abandonFilter();
                        return;
                    }
                    const taken = ac.items[acAt];
                    const finished = taken.full;
                    acceptAc(taken);
                    if (taken.viewToken || e.key === "Tab" || !finished)
                        return;
                    closeAc();
                }
            }
            if (e.key === "Backspace" && !input.value) {
                e.preventDefault();
                e.stopPropagation();
                if (e.repeat)
                    return;
                // An empty summoned box exits filtering before Backspace can remove an applied chip.
                if (summoned) {
                    closeFilter();
                    return;
                }
                if (inline) {
                    abandonFilter();
                    return;
                }
                if (chips.length)
                    dropChip(chips.length - 1);
                else
                    handOver();
                return;
            }
            if (e.key !== "Enter" && e.key !== "Escape")
                return;
            e.preventDefault(); // and, for Escape, the native search-box clear
            e.stopPropagation();
            if (e.key === "Escape") {
                if (inline) {
                    abandonFilter();
                    return;
                }
                if (!(clearNegatedPart() || clearTyped()))
                    closeFilter();
                return;
            }
            if (input.value.trim()) {
                flushFilter(true); // `chipUp' reads the box, then empties it
                // Keep focus while a refused token remains to be edited.
                if (input.value.trim())
                    return;
            }
            else {
                input.value = ""; // stray whitespace is nothing to commit
                renderNegation();
                if (debounce) {
                    clearTimeout(debounce);
                    debounce = 0;
                    deliver();
                }
            }
            handOver();
        });
        veil.addEventListener("mousedown", (e) => {
            if (hit(e) === veil) {
                e.preventDefault();
                closeFilter();
            }
        });
        hint.addEventListener("click", (e) => {
            const t = hit(e);
            const step = t && t.closest(".tv-pg");
            if (!step || step.classList.contains("tv-pg-off"))
                return;
            turnTo(cursorPage() + Number(step.dataset.pg), Number(step.dataset.pg) > 0 ? "first" : "last");
        });
        function dropChip(at) {
            chips.splice(at, 1);
            renderChips();
            deliver();
        }
        chipsEl.addEventListener("mousedown", (e) => e.preventDefault()); // box keeps focus
        chipsEl.addEventListener("click", (e) => {
            const t = hit(e);
            if (t && t.closest(".tv-pin")) {
                if (onPin)
                    onPin();
                return;
            }
            const chip = t && t.closest(".tv-chip");
            // A crumb has no data-i. Parsing it as an index would remove the first query chip.
            if (!chip || chip.dataset.i === undefined)
                return;
            dropChip(Number(chip.dataset.i));
        });
        pinEl.addEventListener("click", () => { if (onPin)
            onPin(); });
        function place(arr, row, filtered) {
            const at = arr.findIndex((r) => r.id === row.id);
            if (at !== -1)
                arr.splice(at, 1);
            if (filtered && !matches(row))
                return;
            if (!orderCmp) { // unsorted: mirror the store's order
                if (at === -1)
                    arr.push(row);
                else
                    arr.splice(at, 0, row);
                return;
            }
            let lo = 0, hi = arr.length; // after its equals, like a stable sort
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (orderCmp(row, arr[mid]) < 0)
                    hi = mid;
                else
                    lo = mid + 1;
            }
            arr.splice(lo, 0, row);
        }
        function unplace(arr, id) {
            const at = arr.findIndex((r) => r.id === id);
            if (at !== -1)
                arr.splice(at, 1);
        }
        // See ../../docs/web-renderer.org for silent query seeding.
        function seedQuery(q) {
            if (definition?.filter?.kind === "match") {
                chips.length = 0;
                input.value = q;
                lastQuery = q;
                state.filter = q;
                dropOrder();
                renderChips();
                return;
            }
            chips.length = 0;
            if (typeof q === "string" && q.trim())
                for (const t of parseQuery(q, queryKeys()))
                    pushChip(q.slice(t.start, t.end));
            renderChips(); // `pushChip' fills the array and draws nothing
            lastQuery = effectiveQuery();
            if (!o.onFilter)
                state.filter = lastQuery;
            state.sortKeys = chainFor(lastQuery);
        }
        if (typeof o.initialQuery === "string" && o.initialQuery.trim())
            seedQuery(o.initialQuery);
        else
            renderChips();
        titleEl.textContent = state.view.title || "Table";
        renderHead();
        renderRows(true);
        queueIndex();
        function onTheme() {
            const now = darkNow();
            if (now === dark)
                return;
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
            themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        // Coalesce resize measurements and refit the fixed-width columns on the next frame.
        let observedWidth = root.clientWidth || null;
        let observedHeight = root.clientHeight || null;
        const onResize = () => {
            if (fitWait)
                return;
            fitWait = frame(() => {
                fitWait = 0;
                if (resizeObserver) {
                    const width = root.clientWidth, height = root.clientHeight;
                    // A parked mount retains its rows and measures again when visible.
                    if (!root.isConnected || !width || !height)
                        return;
                    const known = observedWidth !== null;
                    const widthChanged = width !== observedWidth, heightChanged = height !== observedHeight;
                    observedWidth = width;
                    observedHeight = height;
                    if (!known || (!widthChanged && !heightChanged))
                        return;
                    if (!widthChanged) {
                        repaint();
                        return;
                    }
                }
                fitColumns();
            });
        };
        const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
        if (resizeObserver)
            resizeObserver.observe(root);
        else if (typeof addEventListener === "function")
            addEventListener("resize", onResize);
        const widgetDispatch = (command) => controller ? controller.dispatch(command) : { handled: false, ok: false };
        const updateWidget = (frame) => controller ? controller.update(frame) : { ok: false, reason: "definition" };
        const resetWidget = (next) => controller ? controller.reset(next) : { ok: false, reason: "definition" };
        const widgetState = () => controller?.state();
        const snapshotWidget = () => controller ? controller.snapshot() : renderSnapshot();
        const restoreWidget = (kept) => controller ? controller.restore(kept) : { ok: false, reason: "definition" };
        const leaveState = () => controller ? controller.leaveState() : cellEdit ? "dirty" : "clean";
        const readSource = (turn) => controller?.read(turn);
        const editorKey = (event) => controller?.editorKey(event) || false;
        const commitWidgetEdit = () => controller?.commit();
        function cellContext(row, column) {
            return { row, column, value: row?.cells?.[column?.key], producer: !!row?.producer, dark };
        }
        function widgetKey(event) {
            if (event.defaultPrevented)
                return;
            const key = host.key ? host.key(event) : defaultKey(event);
            const result = widgetDispatch({ type: "key", key, event });
            if (result.handled)
                event.preventDefault();
        }
        function defaultKey(event) {
            if (event.ctrlKey && !event.altKey && !event.metaKey) {
                if (event.key === "Backspace")
                    return "C-DEL";
                if (event.key.toLowerCase() === "s")
                    return "C-s";
            }
            if (event.key === "Enter")
                return "RET";
            if (event.key === "Escape")
                return "ESC";
            if (event.key === "Backspace")
                return "DEL";
            if (event.ctrlKey)
                return `C-${event.key}`;
            return event.key;
        }
        function matchInput(event) {
            if (controller?.filterInput(input.value))
                event.stopImmediatePropagation();
        }
        function matchKey(event) { return controller?.filterKey(event) || false; }
        function renderSnapshot() {
            const editing = cellEdit;
            return { id: definition?.id || null, schema: columns().map(column => column.key),
                point: { id: state.selected, column: state.selCol === null ? null : columns()[state.selCol]?.key || null },
                query: lastQuery, filter: { open: filtering(), value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection },
                sort: api.getSort(), marks: [...markSet.ids], flags: [...flagSet.ids], page, continuous,
                scroll: { top: scroll.scrollTop, left: scroll.scrollLeft },
                editor: editing ? { id: editing.id, kind: editing.kind, column: keyOf(editing.col), value: readEditorValue(), raw: editing.raw, basis: editing.basis,
                    start: editing.input.selectionStart ?? null, end: editing.input.selectionEnd ?? null } : undefined };
        }
        function restoreRender(kept) {
            seedQuery(kept.query);
            stated = normalizeSort(kept.sort);
            state.sortKeys = stated;
            markSet.ids.clear();
            for (const id of kept.marks)
                markSet.ids.add(id);
            flagSet.ids.clear();
            for (const id of kept.flags)
                flagSet.ids.add(id);
            page = kept.page;
            continuous = kept.continuous;
            state.selected = kept.point.id;
            state.selCol = kept.point.column === null ? null : columns().findIndex(column => column.key === kept.point.column);
            clearTexts();
            dropSorted();
            renderRows(true);
            scroll.scrollTop = kept.scroll.top;
            scroll.scrollLeft = kept.scroll.left;
            input.value = kept.filter.value;
            renderNegation();
            if (kept.filter.open && activeWidget())
                openFilter({ narrow: true });
            if (input.setSelectionRange)
                input.setSelectionRange(kept.filter.start, kept.filter.end, kept.filter.direction || undefined);
            if (kept.editor && (kept.editor.kind === "header" || kept.editor.id && state.rows.some(row => row.id === kept.editor.id))) {
                const at = columns().findIndex(column => column.key === kept.editor.column);
                if (kept.editor.kind === "header")
                    editHeader(at);
                else
                    editCell(kept.editor.id, at);
                if (cellEdit) {
                    const editing = cellEdit;
                    if (editing.custom?.setValue)
                        editing.custom.setValue(kept.editor.value);
                    else
                        editing.input.value = kept.editor.value;
                    editing.raw = kept.editor.raw;
                    editing.basis = kept.editor.basis;
                    editing.input.setSelectionRange?.(kept.editor.start, kept.editor.end);
                }
            }
        }
        function configureRender(next) {
            if (debounce) {
                clearTimeout(debounce);
                debounce = 0;
            }
            closeAc();
            definition = next;
            page = 0;
            continuous = false;
            sourceTotal = null;
            marks = !!next.marks;
            flags = !!next.flaggedAction;
            wrapRows = !!next.layout?.wrapRows;
            pageSize = effectivePageSize(restoreOptions?.pageSize ?? next.presentation?.pageSize);
            o.icons = restoreOptions?.icons ?? next.presentation?.icons;
            root.classList.toggle("tv-persistent-filter", !!(restoreOptions?.persistentFilter ?? next.presentation?.persistentFilter));
            if (next.source.kind === "remote")
                o.onFilter = () => readSource();
            else
                delete o.onFilter;
            api.setView(definitionView(next));
            seedQuery(next.filter?.initialQuery || next.presentation?.initialQuery || "");
            clearTexts();
            dropSorted();
            renderRows(true);
            const first = api.getVisible().find(standing);
            if (first)
                api.select(first.id);
        }
        function applyRender(frame) {
            if (frame.total !== undefined)
                sourceTotal = frame.total;
            if (frame.kind === "patch") {
                api.applyDelta(frame.ops);
                return;
            }
            if (frame.columns) {
                const editor = cellEdit;
                const key = editor ? keyOf(editor.col) : null;
                const pointKey = state.selCol === null ? null : keyOf(state.selCol);
                const old = columns();
                const geometryChanged = old.length !== frame.columns.length || frame.columns.some((column, index) => {
                    const was = old[index];
                    return !was || ["key", "header", "type", "align", "sortable", "multi", "detail", "minWidthCh", "widthPx",
                        "fitContent", "wordBoundary", "sourceTags"].some(field => was[field] !== column[field]);
                });
                state.view.columns = definitionColumns(frame.columns);
                if (editor)
                    editor.col = columns().findIndex(column => column.key === key);
                state.selCol = pointKey === null ? null : columns().findIndex(column => column.key === pointKey);
                if (geometryChanged) {
                    widths = null;
                    clearTexts();
                    renderHead();
                }
            }
            if (frame.actions)
                state.view.actions = frame.actions.map(action => ({ command: action.id, key: action.keys?.[0], label: action.label || action.id }));
            if (frame.title !== undefined) {
                state.view.title = frame.title;
                titleEl.textContent = frame.title;
            }
            // Refit only when a source frame declares a new result set.
            if (frame.refit)
                widths = null;
            api.setRows(frame.rows);
        }
        function createWidgetController() {
            const legacy = !definition;
            const configured = definition || { id: "legacy", columns: state.view.columns, source: { kind: "local", rows: state.rows },
                actions: actions().map(action => ({ id: action.command, keys: action.key ? [action.key] : [], targets: "point", run: request => {
                        const row = state.rows.find(candidate => candidate.id === request.ids[0]);
                        if (row && o.onAction)
                            o.onAction(action.command, row.id, row);
                    } })), marks, presentation: o };
            const nativeHost = Object.assign({}, host, {
                active: () => !dead && !suspended && (!host.active || host.active()),
                changed: (observed) => {
                    if (host.changed)
                        host.changed(observed);
                    root.dispatchEvent(new CustomEvent("tableview-state", { detail: observed }));
                },
            });
            const adapter = {
                rows: () => state.rows,
                visible: () => shownRows(),
                filtered: () => ordered(),
                dark: () => dark,
                columns,
                point: () => ({ id: state.selected, col: state.selCol }),
                query: () => lastQuery,
                filter: () => ({ open: filtering(), value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection }),
                editor: () => cellEdit ? Object.assign({}, openCell(), { kind: cellEdit.kind,
                    row: cellEdit.row || state.rows.find(row => row.id === cellEdit.id) || null,
                    basis: cellEdit.basis, contract: cellEdit.contract }) : null,
                marked: () => [...markSet.ids], flagged: () => [...flagSet.ids],
                select: selectRow, move: selectStep,
                setQuery: value => { seedQuery(value); if (!o.onFilter) {
                    state.filter = lastQuery;
                    dropOrder();
                    renderRows(true);
                } },
                openFilter: narrow => openFilter({ narrow }), closeFilter,
                edit: (id, key, kind = "cell") => kind === "header" ? editHeader(columns().findIndex(column => column.key === key)) : editCell(id, columns().findIndex(column => column.key === key)),
                matchValue: (value, literal) => {
                    if (input.value !== value)
                        input.value = value;
                    lastQuery = value;
                    state.filter = value;
                    state.rows = state.rows.filter(row => !row.custom);
                    if (literal)
                        state.rows.unshift(literal);
                    clearTexts();
                    dropSorted();
                    renderRows(true);
                    renderNegation();
                },
                writeEditor: value => {
                    const editing = cellEdit;
                    if (editing?.custom?.setValue)
                        editing.custom.setValue(value);
                    else if (editing)
                        editing.input.value = value;
                },
                closeEditor: closeCellEditor,
                editStatus: pending => {
                    if (cellEdit) {
                        cellEdit.input.readOnly = pending;
                        cellEdit.input.setAttribute("aria-busy", String(pending));
                        cellEdit.input.dataset.tvPending = String(pending);
                    }
                },
                editBasis: basis => { if (cellEdit)
                    cellEdit.basis = basis; },
                editIdentity: id => { if (cellEdit) {
                    cellEdit.id = id;
                    const editing = cellEdit;
                    if (editing.row)
                        editing.row = Object.assign({}, editing.row, { id });
                } },
                setMarks: ids => { markSet.ids.clear(); for (const id of ids)
                    markSet.ids.add(id); stampSelection(); renderHint(); },
                setFlags: ids => { flagSet.ids.clear(); for (const id of ids)
                    flagSet.ids.add(id); stampSelection(); renderHint(); },
                apply: applyRender, configure: configureRender,
                putProducer: row => {
                    const existing = state.rows.find(candidate => candidate.producer && candidate.id.startsWith("@table-producer:"));
                    if (row)
                        api.upsertRow(row);
                    else if (existing)
                        api.deleteRow(existing.id);
                },
                sort: sortPromote,
                page: step => turnTo(cursorPage() + step, step > 0 ? "first" : "last"),
                pageSize: () => pageSize,
                total: () => sourceTotal === null ? state.rows.length - (controller?.producer() ? 1 : 0) : sourceTotal,
                // At the selected page edge, a second press advances to the adjacent page.
                edge: last => {
                    const rows = shownRows().filter(standing), row = last ? rows[rows.length - 1] : rows[0];
                    if (!row)
                        return false;
                    if (state.selected === row.id && pageSize && !continuous && turnTo(cursorPage() + (last ? 1 : -1), last ? "last" : "first")) {
                        if (remotePaging())
                            return true;
                        const turned = shownRows().filter(standing), end = last ? turned[turned.length - 1] : turned[0];
                        return !!end && selectRow(end.id, state.selCol ?? undefined);
                    }
                    return selectRow(row.id, state.selCol ?? undefined);
                },
                dropQuery: stripLastToken, clearQuery, snapshot: renderSnapshot, restore: restoreRender,
                focus: target => { if (target === "filter")
                    openFilter({ narrow: true });
                else if (target === "editor" && cellEdit)
                    cellEdit.input.focus();
                else {
                    input.blur();
                    root.focus();
                } },
                suspend: on => { suspended = on; if (!legacy)
                    root.inert = on; }, status: message => api.setFooterStatus(message),
            };
            controller = createController(adapter, configured, nativeHost, true);
        }
        api = {
            el: root,
            getColumns: columns,
            setView(v) {
                if (dead)
                    return;
                closeCellEditor();
                state.view = v || { columns: [] };
                state.rows = (v && v.rows) ? v.rows.slice() : [];
                stated = normalizeSort(v && v.sort);
                state.sortKeys = stated;
                state.selected = null;
                state.selCol = null;
                state.filter = "";
                markSet.ids.clear(); // a different view; these were about the last one
                flagSet.ids.clear();
                crumbs = []; // and the trail was a path through it
                chips = [];
                input.value = "";
                renderNegation();
                renderChips();
                clearTexts();
                dropSorted();
                widths = null; // A NEW COLUMN SET: the head fits it (`renderHead')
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
            setRows(rows) {
                if (dead)
                    return;
                const held = holdEditor();
                state.rows = (rows || []).slice().concat(ownRows());
                placeProducers(state.rows);
                clearTexts();
                dropSorted();
                continuous = false;
                renderRows(true);
                resumeEditor(held);
            },
            upsertRow(row) {
                if (dead)
                    return;
                const i = state.rows.findIndex((r) => r.id === row.id);
                if (i === -1)
                    state.rows.push(row);
                else
                    state.rows[i] = row;
                texts.delete(row.id);
                dropDomains();
                // Re-anchor producer rows after insertion in both cached lists.
                placeProducers(state.rows);
                if (sorted) {
                    place(sorted, row, false);
                    placeProducers(sorted);
                }
                if (order && orderCmp) {
                    place(order, row, true);
                    placeProducers(order);
                }
                else if (order)
                    dropOrder();
                repaint(true);
            },
            deleteRow(id) {
                if (dead)
                    return;
                // Capture the editor before deleting its row so the repaint can discard the detached editor.
                const held = holdEditor();
                state.rows = state.rows.filter((r) => r.id !== id);
                markSet.ids.delete(id); // the row is gone; a mark on it would outlive it
                flagSet.ids.delete(id);
                texts.delete(id);
                dropDomains();
                if (sorted) {
                    unplace(sorted, id);
                    placeProducers(sorted);
                }
                if (order) {
                    unplace(order, id);
                    placeProducers(order);
                }
                renderRows(true); // which keeps the place
                resumeEditor(held && held.id !== id ? held : null);
            },
            applyDelta(ops) {
                if (dead)
                    return;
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
                    const store = (row) => state.rows.findIndex((r) => r.id === row.id);
                    if (op.op === "upsert") {
                        const at = store(op.row);
                        if (at === -1)
                            state.rows.push(op.row);
                        else
                            state.rows[at] = op.row;
                        texts.delete(op.row.id);
                    }
                    else if (op.op === "insert") {
                        const at = op.index < win.length ? store(win[op.index]) : -1;
                        state.rows.splice(at === -1 ? state.rows.length : at, 0, op.row);
                        texts.delete(op.row.id);
                    }
                    else if (op.op === "delete") {
                        const gone = win[op.index];
                        const at = gone ? store(gone) : -1;
                        if (at !== -1) {
                            texts.delete(gone.id);
                            markSet.ids.delete(gone.id); // as `deleteRow': the row is gone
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
            getSelection() { return { id: state.selected, col: state.selCol }; },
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
            getQuery() { return lastQuery; },
            /**
             * Replace the crumb trail, oldest first. Anything that is not an object
             * is dropped; a missing `label' or `query' reads as "".
             */
            setCrumbs(list) {
                crumbs = [];
                for (const c of list || []) {
                    const one = crumbOf(c);
                    if (one)
                        crumbs.push(one);
                }
                renderChips();
            },
            /**
             * The trail as it stands, oldest first — copies, so a consumer reading
             * it cannot move the strip by editing what it was handed.
             */
            getCrumbs() { return crumbs.map((c) => ({ label: c.label, query: c.query })); },
            setPinned(on) { pinned = !!on; renderChips(); },
            setQuery(q) { seedQuery(String(q == null ? "" : q)); },
            /**
             * Push one crumb on the end. What a consumer does as it drills IN.
             * how deep the trail is now
             */
            pushCrumb(c) {
                const one = crumbOf(c);
                if (one) {
                    crumbs.push(one);
                    renderChips();
                }
                return crumbs.length;
            },
            /**
             * Take the last crumb off and hand it back, or null on an empty trail.
             * It is popped and NOT applied: whoever owns the fetching owns what a
             * query means, so a consumer walking out re-applies the `query' itself.
             */
            popCrumb() {
                if (!crumbs.length)
                    return null;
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
                if (dead)
                    return;
                dead = true;
                controller?.destroy();
                closeCellEditor();
                for (const clean of renderedCleanups)
                    clean();
                renderedCleanups = [];
                root.removeEventListener("keydown", widgetKey);
                if (frameId) {
                    if (typeof cancelAnimationFrame === "function")
                        cancelAnimationFrame(frameId);
                    else
                        clearTimeout(frameId);
                }
                if (fitWait) {
                    if (typeof cancelAnimationFrame === "function")
                        cancelAnimationFrame(fitWait);
                    else
                        clearTimeout(fitWait);
                }
                if (debounce)
                    clearTimeout(debounce);
                cancelPress();
                if (themeQuery && themeQuery.removeEventListener)
                    themeQuery.removeEventListener("change", onTheme);
                if (themeWatch)
                    themeWatch.disconnect();
                if (resizeObserver)
                    resizeObserver.disconnect();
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
            sortBy(column, ascending) { return sortTo(column, ascending !== false); },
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
            getSort() { return state.sortKeys.map((k) => Object.assign({}, k)); },
            /**
             * Replace the whole chain — SCHEMA's `sort' shape or `getSort''s.  An
             * empty one leaves the rows in the order they arrived, which is the CLEAR
             * a consumer binds.  A producer's call, like `sortBy': it writes no
             * query, so a query naming sort keys still outranks it.
             */
            setSort(sort) { stated = normalizeSort(sort); applyChain(stated); },
            setFooterStatus(status) {
                const next = String(status == null ? "" : status).trim();
                if (footerStatus === next)
                    return;
                footerStatus = next;
                renderHint();
            },
            openFilter,
            closeFilter,
            selectStep,
            /** Turn forward a page, landing on its first row. */
            nextPage() { return turnTo(cursorPage() + 1, "first"); },
            /** Turn back a page, landing on its last. */
            previousPage() { return turnTo(cursorPage() - 1, "last"); },
            /**
             * Where the reading is: the page and how many there are, and the span of
             * the filtered set on show. Counted from one, the way it reads.
             */
            pageInfo,
            /**
             * Mark ID, or unmark it.
             * its new state
             */
            toggleMark(id) { return markSet.toggle(id); },
            markAll,
            /** Take every mark off. Flags are a different question and stay. */
            clearMarks() { markSet.clear(); },
            /** The marked ids: those on show first, then the rest. */
            getMarked() { return markSet.list(); },
            /** How many rows are marked, the hidden ones counted. */
            markedCount() { return markSet.ids.size; },
            /**
             * Flag ID, or unflag it.
             * its new state
             */
            flagRow(id) { return flagSet.toggle(id); },
            /** Take the flag off ID, whether or not it had one. */
            unflagRow(id) { flagSet.drop(id); },
            /** Take every flag off. Marks are a different question and stay. */
            clearFlags() { flagSet.clear(); },
            /** The flagged ids, ordered like `getMarked'. */
            getFlagged() { return flagSet.list(); },
            /** How many rows are flagged, the hidden ones counted. */
            flaggedCount() { return flagSet.ids.size; },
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
                if (!activeWidget())
                    return;
                if (target === "filter")
                    openFilter({ narrow: true });
                else if (target === "editor" && cellEdit)
                    cellEdit.input.focus();
                else {
                    input.blur();
                    root.focus();
                }
            },
        };
        createWidgetController();
        if (definition) {
            if (definition.filter?.kind === "match" && !restoreOptions?.restore)
                controller.filterInput(lastQuery, false);
            root.classList.add("tv-widget");
            root.style.fontSize = "13px";
            root.style.fontFamily = 'var(--glance-mono, "JetBrains Mono", "Fira Code", "SF Mono", Menlo, Consolas, monospace)';
            root.tabIndex = 0;
            if (host.bindKeys)
                root.addEventListener("keydown", widgetKey);
            input.addEventListener("input", matchInput, true);
            if (restoreOptions?.restore)
                restoreWidget(restoreOptions.restore);
            else if (definition.initialFocus === "filter")
                openFilter({ narrow: true });
            else if (!state.selected) {
                const first = api.getVisible().find(standing);
                if (first)
                    api.select(first.id);
            }
            if (definition.initialFocus !== "filter" && definition.initialFocus !== "none" && !restoreOptions?.restore && activeWidget())
                root.focus();
            controller.startSource();
        }
        return api;
    }
    const TableView = { cellHTML, mount, createController, displayText, comparator, parseQuery };
    root.TableView = TableView;
    if (typeof module !== "undefined" && module.exports)
        module.exports = TableView;
})(typeof window !== "undefined" ? window : this);
