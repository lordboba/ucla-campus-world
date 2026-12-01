// Shared helper for the feature entry buttons (Almanac, Quest Board, Emote, Social, Chatter ...).
//
// The HUD itself is minimal: location line, the Menu button, minimap, interaction prompt and toasts. It has NO
// row of feature buttons. Buttons handed to addHudButton() are collected in ONE container that the Esc menu
// shows on its Game page ("Activities", #menu-activities — see menu/menu.ts). The container exists before the
// menu does, so features may register in any order; their hotkeys are untouched.
//
//   import { addHudButton } from '../ui/hudButtons.ts';
//   addHudButton(ui.createHudButton());                          // e.g. the Quest Board button
//   addHudButton(toggle, { keepMenuOpen: true });                // an on/off switch: the menu stays open
//
// Clicking an entry closes the menu first (so the panel it opens is not underneath it) unless keepMenuOpen.

import { h } from './dom.ts';

export interface HudButtonOptions {
  /** Kept for callers of the old HUD row (phone layout hint). Ignored: every entry lives in the menu now. */
  narrow?: 'row' | 'more';
  /** Kept for callers of the old HUD row. Ignored: there is one container per document. */
  root?: ParentNode;
  /** The button is a switch, not a panel opener: leave the menu open when it is clicked. */
  keepMenuOpen?: boolean;
}

/** Attribute on a button that must not close the menu when clicked. */
export const KEEP_MENU_OPEN_ATTR = 'data-keep-menu';

let host: HTMLElement | null = null;

/** The one container of feature entry buttons (created on first use; the menu adopts it into its Game page). */
export function activityButtonHost(): HTMLElement {
  host ??= h('div', { class: 'gp-menu-activities', id: 'menu-activities' });
  return host;
}

/** The HUD's own button row (it holds the Menu button only); null before the HUD exists. */
export function hudButtonRow(root: ParentNode = document): HTMLElement | null {
  if (root instanceof HTMLElement && root.classList.contains('hud-buttons')) return root;
  return root.querySelector<HTMLElement>('.hud-buttons');
}

/**
 * Register a feature's entry button. It is shown in the Esc menu (Game page, "Activities"), not on the HUD.
 * Always returns true (the old contract: false = "no HUD row, place it yourself").
 */
export function addHudButton(button: HTMLElement, opts: HudButtonOptions = {}): boolean {
  if (opts.keepMenuOpen) button.setAttribute(KEEP_MENU_OPEN_ATTR, '');
  activityButtonHost().append(button);
  return true;
}
