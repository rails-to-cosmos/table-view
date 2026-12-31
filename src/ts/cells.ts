type Cell = TableViewCell;

// Producer rows opt all cells into editing regardless of the column's editable flag.
type Column = TableViewColumn;

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const ORG_LINK = /\[\[([^\]]+?)\](?:\[([^\]]*?)\])?\]/g;

function displayText(val: Cell|undefined): string {
  if (val === null || val === undefined) return "";
  let s = typeof val === "string" ? val : String(val);
  // Skip link rewriting on the display-text hot path when no link can occur.
  if (s.indexOf("[[") !== -1)
    s = s.replace(ORG_LINK, (_, target, desc) => desc || target);
  return s.replace(/[\u0000-\u001f\u007f]+/g, " ");
}

// Vocabulary and cell rendering share this splitter.
function tagsIn(cell: string) { return cell.split(":").filter(Boolean); }

const TAG_SEP = " · ";
const TAG_MORE = "…";

function tagsWide(tags: string[]) {
  let n = 0;
  for (let i = 0; i < tags.length; i++) n += tags[i].length + (i ? TAG_SEP.length : 0);
  return n;
}

// Reserve room for the omission mark whenever a value gets cut.
function tagsFit(tags: string[], room: number): number {
  if (tagsWide(tags) <= room) return tags.length;
  let used = 0, kept = 0;
  for (const t of tags) {
    const w = used + (kept ? TAG_SEP.length : 0) + t.length;
    if (w + 1 + TAG_MORE.length > room) break;   // the mark rides a space behind
    used = w;
    kept++;
  }
  return kept;
}

const ORG_TAGS = /^:[^:]+(:[^:]+)*:$/;

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
function rgbOf(hex: string): number[]|null {
  const m = HEX.exec(String(hex).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const channel = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92
                                           : Math.pow((c / 255 + 0.055) / 1.055, 2.4));
const luma = (c: number[]) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
function contrast(a: number[], b: number[]) {
  const x = luma(a) + 0.05, y = luma(b) + 0.05;
  return x > y ? x / y : y / x;
}
const blend = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const hexOf = (c: number[]) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

const inkCache: Map<string, string> = new Map();

// Adjust lightness in the existing hue to meet AA against the tinted pill.
function inkFor(color: string, dark: boolean): string {
  const key = color + (dark ? "|d" : "|l");
  const had = inkCache.get(key);
  if (had !== undefined) return had;
  const hue = rgbOf(color), ground = rgbOf(dark ? "#000000" : "#FFFFFF");
  let ink = color;
  if (hue && ground) {
    const pill = blend(ground, hue, 0.15);          // what the wash comes out as
    const toward = dark ? [255, 255, 255] : [0, 0, 0];
    let out = hue;
    for (let t = 0; t < 0.95 && contrast(out, pill) < 4.5; ) {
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
  if (asked === "dark") return true;
  if (asked === "light") return false;
  return typeof matchMedia === "function"
      && matchMedia("(prefers-color-scheme: dark)").matches;
}

// A finite room caps whole tag values. The lines option preserves breaks for wrapped rows.
function cellHTML(col: Column, val: Cell|undefined, dark = darkNow(), room?: number|null, lines?: boolean): string {
  if (col.sourceTags) return `<span class="tv-source-tags">${esc(displayText(val))}</span>`;
  if (room !== null && room !== undefined) {
    const raw = displayText(val);
    const tags = tagsIn(raw);
    if (!tags.length) return esc(raw);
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
}   // the fill column's floor, in characters
// See ../../docs/web-renderer.org for the unit used to measure and cut whole values.
const TAG_EM = 0.92;       // crumb chips drawn before the oldest collapse

function tagsCh(cell: string): number {
  const tags = tagsIn(cell);
  return tags.length ? Math.ceil(tagsWide(tags) * TAG_EM) : cell.length;
}

const tagRoom = (ch: number) => Math.floor(ch / TAG_EM);

export {
  ORG_TAGS,
  TAG_EM,
  cellHTML,
  darkNow,
  displayText,
  esc,
  tagRoom,
  tagsCh,
  tagsIn,
};
