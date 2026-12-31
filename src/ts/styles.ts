import { TAG_EM } from "./cells";

let styleInjected = false;
function injectStyle() {
  if (styleInjected) return;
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

export { injectStyle };
