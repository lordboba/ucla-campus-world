// UI kit: the ui-sdk web components (https://ui-sdk.dev) the overlay UI is built from, their themed default
// look (kit.css over @ui-sdk/core/web.css) and two helpers: Heroicons and icon buttons with a tooltip.
//
// Importing this module registers the custom elements (ui-tabs, ui-slider, ui-tooltip, ui-toast-region ...).
// Every UI module that builds one of them imports its helpers from here, so the registration always comes first.

import './kit.css';
import '@ui-sdk/web/button';
import '@ui-sdk/web/radio';
import '@ui-sdk/web/segmented-control';
import '@ui-sdk/web/slider';
import '@ui-sdk/web/tabs';
import '@ui-sdk/web/toast';
import '@ui-sdk/web/tooltip';
import { h } from './dom.ts';
// Heroicons (https://heroicons.com), 24 px outline set, inlined as SVG text by Vite (?raw)
import ArrowUpRight from 'heroicons/24/outline/arrow-up-right.svg?raw';
import ChevronDoubleUp from 'heroicons/24/outline/chevron-double-up.svg?raw';
import ViewfinderCircle from 'heroicons/24/outline/viewfinder-circle.svg?raw';
import XCircle from 'heroicons/24/outline/x-circle.svg?raw';
import Flag from 'heroicons/24/outline/flag.svg?raw';
import Forward from 'heroicons/24/outline/forward.svg?raw';
import PuzzlePiece from 'heroicons/24/outline/puzzle-piece.svg?raw';
import HandRaised from 'heroicons/24/outline/hand-raised.svg?raw';
import CommandLine from 'heroicons/24/outline/command-line.svg?raw';
import MapIcon from 'heroicons/24/outline/map.svg?raw';
import ArrowsPointingOut from 'heroicons/24/outline/arrows-pointing-out.svg?raw';
import Bars3 from 'heroicons/24/outline/bars-3.svg?raw';
import CursorArrowRays from 'heroicons/24/outline/cursor-arrow-rays.svg?raw';
import Play from 'heroicons/24/outline/play.svg?raw';
import ArrowPath from 'heroicons/24/outline/arrow-path.svg?raw';
import MagnifyingGlass from 'heroicons/24/outline/magnifying-glass.svg?raw';
import Cog6Tooth from 'heroicons/24/outline/cog-6-tooth.svg?raw';
import LinkIcon from 'heroicons/24/outline/link.svg?raw';
import Sparkles from 'heroicons/24/outline/sparkles.svg?raw';
import Trophy from 'heroicons/24/outline/trophy.svg?raw';
import XMark from 'heroicons/24/outline/x-mark.svg?raw';
import Bolt from 'heroicons/24/outline/bolt.svg?raw';

export { ArrowUpRight, ChevronDoubleUp, ViewfinderCircle, XCircle, Flag, Forward, PuzzlePiece, HandRaised, CommandLine, MapIcon, ArrowsPointingOut, Bars3, CursorArrowRays, Play, ArrowPath, MagnifyingGlass, Cog6Tooth, LinkIcon, Sparkles, Trophy, XMark, Bolt };

const parsed = new Map<string, SVGElement>();

/** A Heroicon as an inline SVG, hidden from screen readers (the button around it carries the name). */
export function icon(svg: string, size = 18): SVGElement {
  let proto = parsed.get(svg);
  if (!proto) {
    const t = document.createElement('template');
    t.innerHTML = svg.trim();
    proto = t.content.firstElementChild as SVGElement;
    proto.removeAttribute('data-slot');
    for (const n of [...proto.childNodes]) if (n.nodeType === Node.TEXT_NODE) n.remove(); // the files' indentation is not label text
    proto.setAttribute('aria-hidden', 'true');
    proto.setAttribute('class', 'ic');
    parsed.set(svg, proto);
  }
  const el = proto.cloneNode(true) as SVGElement;
  el.setAttribute('width', String(size)); el.setAttribute('height', String(size));
  return el;
}

/**
 * Wrap a button in a ui-sdk tooltip that names it. The button keeps its id, classes and handlers; the returned
 * element is what goes into the page. Icon-only buttons get their aria-label from `label`.
 */
export function withTip(button: HTMLElement, label: string, side: 'top' | 'bottom' | 'left' | 'right' = 'bottom'): HTMLElement {
  if (!button.textContent?.trim()) button.setAttribute('aria-label', label);
  return h('ui-tooltip', { class: 'kit-tip' },
    h('ui-tooltip-trigger', {}, button),
    h('ui-tooltip-content', { side, class: 'kit-tip-content' }, label));
}

/** An icon button (optionally with a short label) wrapped in a tooltip. */
export function iconButton(opts: { id?: string; cls?: string; node: string; label: string; text?: string; side?: 'top' | 'bottom' | 'left' | 'right'; onClick?: () => void }): { el: HTMLElement; button: HTMLButtonElement } {
  const attrs: Record<string, string | ((e: never) => void)> = { type: 'button', class: `kit-ibtn ${opts.cls ?? ''}`.trim() };
  if (opts.id) attrs.id = opts.id;
  if (opts.onClick) attrs.onclick = opts.onClick;
  const button = h('button', attrs, icon(opts.node), opts.text ? h('span', {}, opts.text) : null);
  return { el: withTip(button, opts.label, opts.side), button };
}
