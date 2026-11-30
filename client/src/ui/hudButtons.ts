// Shared helper for the HUD button row (".hud-buttons": FPS / Map / Menu / Almanac / Quest Board ...).
//
// The phone-portrait HUD has room for about three small buttons next to the minimap, so every button says
// what happens to it on a narrow screen (<= 700 px wide, see styles.css):
//   narrow: 'row'   stays in the row (use for the two or three things a phone player needs all the time)
//   narrow: 'more'  moves into the "..." dropdown at the end of the row (default)
// On wider screens there is no dropdown: everything is one row, in insertion order.
//
//   import { addHudButton } from '../ui/hudButtons.ts';
//   addHudButton(ui.createHudButton(), { narrow: 'more' });      // e.g. the Quest Board button
//
// Text inside a button that should disappear on narrow screens (key hints such as " (B)") goes into
// <span class="hud-wide">…</span>.

import { h } from './dom.ts';

export interface HudButtonOptions {
  /** What happens on a narrow (phone portrait) screen. Default 'more'. */
  narrow?: 'row' | 'more';
  /** Container holding the HUD, or the ".hud-buttons" row itself (default: document). */
  root?: ParentNode;
}

function ensureMore(row: HTMLElement): HTMLElement {
  let list = row.querySelector<HTMLElement>(':scope > .hud-more > .hud-more-list');
  if (list) return list;
  list = h('div', { class: 'hud-more-list', id: 'hud-more-list' });
  const toggle = h('button', { type: 'button', class: 'hud-more-toggle', id: 'hud-more-toggle', title: 'More', 'aria-label': 'More buttons', 'aria-expanded': 'false' }, '⋯');
  const more = h('div', { class: 'hud-more' }, toggle, list);
  const setOpen = (open: boolean): void => { more.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); };
  toggle.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!more.classList.contains('open')); });
  // choosing an entry or tapping anywhere else closes the dropdown
  list.addEventListener('click', () => setOpen(false));
  row.ownerDocument.addEventListener('pointerdown', (e) => { if (!more.contains(e.target as Node)) setOpen(false); });
  row.append(more);
  return list;
}

/** The HUD button row inside `root` (or `root` itself when it is the row); null before the HUD exists. */
export function hudButtonRow(root: ParentNode = document): HTMLElement | null {
  if (root instanceof HTMLElement && root.classList.contains('hud-buttons')) return root;
  return root.querySelector<HTMLElement>('.hud-buttons');
}

/**
 * Put a button into the HUD row. Returns false (and does nothing) when there is no HUD row —
 * the caller may then append the button wherever it likes.
 * Plain `row.append(button)` (what older code does) keeps working and behaves like narrow: 'row'.
 */
export function addHudButton(button: HTMLElement, opts: HudButtonOptions = {}): boolean {
  const row = hudButtonRow(opts.root);
  if (!row) return false;
  if ((opts.narrow ?? 'more') === 'more') ensureMore(row).append(button); else row.append(button);
  return true;
}
