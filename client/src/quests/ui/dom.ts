// DOM helpers for the quest UI (no framework). Text always goes through textContent / attributes set with
// setAttribute, never innerHTML, so nothing from the data files or other players can inject markup.
import type { QuestId } from '../../../../shared/quests.ts';

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | ((e: never) => void) | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, '').toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Set textContent only when it changed (the tracker updates a few times a second). */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
type Shape = [tag: 'path' | 'circle' | 'rect' | 'ellipse', attrs: Record<string, string | number>];

/** Original 24x24 line icons, one per quest, drawn with currentColor. */
const ICONS: Record<QuestId | 'close' | 'wardrobe' | 'board' | 'back' | 'check' | 'lock', Shape[]> = {
  'first-day': [['circle', { cx: 12, cy: 13, r: 7.5 }], ['path', { d: 'M12 9v4.2l2.8 1.8M8 3.5 5 6M16 3.5 19 6' }]],
  'photo-hunt': [['rect', { x: 3, y: 7, width: 18, height: 12.5, rx: 2.5 }], ['circle', { cx: 12, cy: 13.2, r: 3.6 }], ['path', { d: 'M8.5 7 10 4.5h4L15.5 7' }]],
  'bear-tag': [['ellipse', { cx: 12, cy: 15.5, rx: 4.6, ry: 3.8 }], ['circle', { cx: 6.2, cy: 10.5, r: 1.9 }], ['circle', { cx: 10, cy: 6.6, r: 1.9 }], ['circle', { cx: 14.4, cy: 6.6, r: 1.9 }], ['circle', { cx: 18, cy: 10.5, r: 1.9 }]],
  'finals-delivery': [['path', { d: 'M6 9h11l-1.2 10.5H7.2zM5 9h13M17 11.5h1.6a2.2 2.2 0 0 1 0 4.4H16.6M9.5 6.2c0-1.4 1.4-1.4 1.4-2.8M13 6.2c0-1.4 1.4-1.4 1.4-2.8' }]],
  'game-day': [['path', { d: 'M12 21v-7M6 4v10h12V4' }], ['ellipse', { cx: 12, cy: 7.2, rx: 2.3, ry: 1.5, transform: 'rotate(-35 12 7.2)' }]],
  'explorer-stamps': [['circle', { cx: 12, cy: 12, r: 8.5, 'stroke-dasharray': '2.2 2.2' }], ['path', { d: 'm12 6.8 1.5 3.3 3.6.4-2.7 2.4.8 3.5-3.2-1.8-3.2 1.8.8-3.5-2.7-2.4 3.6-.4z' }]],
  'hide-seek': [['path', { d: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z' }], ['circle', { cx: 12, cy: 12, r: 2.8 }]],
  'dorm-move-in': [['path', { d: 'M3.5 8 12 4l8.5 4v9L12 21l-8.5-4zM3.5 8 12 12l8.5-4M12 12v9M7.6 6.1l8.6 4' }]],
  'swing-trials': [['ellipse', { cx: 13.5, cy: 12, rx: 4.6, ry: 7.6 }], ['path', { d: 'M2.5 12h9M8.5 9l3 3-3 3' }]],
  'landmark-tour': [['path', { d: 'M3.5 20h17M5 20V10M9.7 20V10M14.3 20V10M19 20V10M3.5 10h17L12 4z' }]],
  'tunnel-survey': [['path', { d: 'M4 20v-8a8 8 0 0 1 16 0v8M8 20v-8a4 4 0 0 1 8 0v8M2.5 20h19' }]],
  'class-rush': [['path', { d: 'M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z' }]],
  close: [['path', { d: 'M6 6l12 12M18 6 6 18' }]],
  back: [['path', { d: 'M14.5 5.5 8 12l6.5 6.5' }]],
  wardrobe: [['path', { d: 'M12 6.5a2.2 2.2 0 1 0-2.2-2.2M12 6.5V9l8.5 6.2a1.3 1.3 0 0 1-.8 2.3H4.3a1.3 1.3 0 0 1-.8-2.3L12 9' }]],
  board: [['rect', { x: 4, y: 4.5, width: 16, height: 12, rx: 1.5 }], ['path', { d: 'M7 20v-3.5M17 20v-3.5M7.5 8h4M7.5 11h9' }]],
  check: [['path', { d: 'm5 12.5 4.5 4.5L19 7.5' }]],
  lock: [['rect', { x: 5.5, y: 10.5, width: 13, height: 9.5, rx: 2 }], ['path', { d: 'M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5' }]],
};
export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 20): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ICONS[name]) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

/** Accent colour per quest (card band, icon tile). */
export const QUEST_ACCENT: Record<QuestId, string> = {
  'first-day': '#f2c14e', 'photo-hunt': '#8bb8e8', 'bear-tag': '#e0a030', 'finals-delivery': '#c98b5e', 'game-day': '#5fbf7a',
  'explorer-stamps': '#7fa8d6', 'hide-seek': '#b79cf0', 'dorm-move-in': '#d9a26b', 'swing-trials': '#6fd0e0', 'landmark-tour': '#e3b65a',
  'tunnel-survey': '#c98a5a', 'class-rush': '#ff9e6b',
};

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/**
 * Keeps Tab / Shift+Tab inside `root` and calls `onEscape` for Esc. Returns the function that removes the
 * trap and puts the focus back where it was.
 */
export function trapFocus(root: HTMLElement, onEscape: () => void): () => void {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape(); return; }
    if (e.key !== 'Tab') { e.stopPropagation(); return; }   // gameplay keys never leak out of a panel
    const items = focusables(root);
    if (items.length === 0) { e.preventDefault(); root.focus(); return; }
    const first = items[0], last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !root.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !root.contains(active))) { e.preventDefault(); first.focus(); }
    e.stopPropagation();
  };
  root.addEventListener('keydown', onKey);
  return () => {
    root.removeEventListener('keydown', onKey);
    if (previous && previous.isConnected) previous.focus({ preventScroll: true });
  };
}

/** Re-focus the element carrying the same data-fk after a re-render (keeps keyboard users in place). */
export function keepFocus(root: HTMLElement, render: () => void): void {
  const active = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.getAttribute('data-fk') ?? null;
  const scrollers = Array.from(root.querySelectorAll<HTMLElement>('[data-scroll]')).map((el) => [el.getAttribute('data-scroll'), el.scrollTop] as const);
  render();
  for (const [name, top] of scrollers) {
    const el = root.querySelector<HTMLElement>(`[data-scroll="${name}"]`);
    if (el) el.scrollTop = top;
  }
  if (active === null) return;
  const next = key !== null ? Array.from(root.querySelectorAll<HTMLElement>('[data-fk]')).find((el) => el.getAttribute('data-fk') === key) : null;
  if (next && !(next as HTMLButtonElement).disabled) next.focus({ preventScroll: true });
  else (root.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? focusables(root)[0] ?? root).focus({ preventScroll: true });
}
