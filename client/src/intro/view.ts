// DOM for the intro: prompt chip with control glyphs, celebration burst, "What next?" card and the
// tip toast. No game imports: everything goes through callbacks. Styles: ./intro.css.

import './intro.css';
import { INTRO_STEPS, type Glyph, type InputDevice, type StepPrompt } from './glyphs.ts';
import type { TipMessage } from './tips.ts';

type Attrs = Record<string, string>;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const k of Object.keys(attrs)) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
  e.append(...kids);
  return e;
}
/** Static, trusted SVG markup only (never user text). */
function svg(cls: string, viewBox: string, inner: string): HTMLElement {
  const s = el('span', { 'aria-hidden': 'true' });
  s.innerHTML = `<svg class="${cls}" viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
  return s.firstElementChild as HTMLElement;
}

const MOUSE_BODY = '<rect x="5" y="3" width="20" height="28" rx="10" fill="#f4f6fa" stroke="#aeb7c6" stroke-width="1.5"/><path d="M15 3v11M5 14h20" stroke="#aeb7c6" stroke-width="1.5"/>';
const GLYPH_SVG: Record<string, [string, string]> = {
  'mouse-move': ['0 0 30 34', '<g class="pulse">' + MOUSE_BODY + '</g><path d="M1 17l3-3v6zM29 17l-3-3v6z" fill="#ffd100"/>'],
  'mouse-left': ['0 0 30 34', MOUSE_BODY + '<path d="M15 3.8C9.8 3.8 5.8 7.9 5.8 13v.2H15z" fill="#ffd100"/>'],
  'mouse-right': ['0 0 30 34', MOUSE_BODY + '<path d="M15 3.8c5.2 0 9.2 4.1 9.2 9.2v.2H15z" fill="#ffd100"/>'],
  stick: ['0 0 38 38', '<circle cx="19" cy="19" r="16.5" fill="rgba(15,28,44,0.55)" stroke="rgba(255,255,255,0.6)" stroke-width="2"/><circle class="pulse" cx="19" cy="15" r="7" fill="#f4f6fa"/><path d="M19 3.5l3 3.5h-6z" fill="#ffd100"/>'],
  drag: ['0 0 38 38', '<path d="M6 13c6-7 20-7 26 0" stroke="#ffd100" stroke-width="2.4" stroke-linecap="round"/><path d="M4 9l1.5 5.5L11 13M34 9l-1.500 5.5L27 13" stroke="#ffd100" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><g class="pulse"><circle cx="19" cy="24" r="7.5" fill="rgba(255,255,255,0.22)" stroke="#f4f6fa" stroke-width="2"/><circle cx="19" cy="24" r="3" fill="#f4f6fa"/></g>'],
};

export function renderGlyph(g: Glyph): HTMLElement {
  switch (g.kind) {
    case 'key': return el('kbd', { class: 'ucw-key' + (g.wide ? ' wide' : ''), 'aria-hidden': 'true' }, g.label);
    case 'sep': return el('span', { class: 'ucw-sep', 'aria-hidden': 'true' }, g.text);
    case 'tap': return el('span', { class: 'ucw-tap', 'aria-hidden': 'true' }, g.label);
    case 'mouse': { const [vb, inner] = GLYPH_SVG['mouse-' + g.part]; return svg('ucw-glyph mouse', vb, inner); }
    case 'stick': return svg('ucw-glyph stick', GLYPH_SVG.stick[0], GLYPH_SVG.stick[1]);
    case 'drag': return svg('ucw-glyph drag', GLYPH_SVG.drag[0], GLYPH_SVG.drag[1]);
  }
}

const CHECK = '<path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
const BURST_COLORS = ['#ffd100', '#2774ae', '#ffffff', '#7ee096', '#ffe873', '#8bb8e8'];

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface ChipCallbacks { onSkip(): void; }

/** The prompt chip. One instance is reused for every step. */
export class IntroChip {
  readonly root: HTMLDivElement;
  private readonly chip: HTMLDivElement; private readonly glyphs: HTMLDivElement; private readonly title: HTMLSpanElement; private readonly hint: HTMLSpanElement;
  private readonly bar: HTMLElement; private readonly pips: HTMLDivElement; private readonly live: HTMLSpanElement; private readonly skip: HTMLButtonElement;
  private reduced: boolean;
  private burst: HTMLDivElement | null = null;

  /** `skipKeyLabel`: key cap shown on the Skip button (`skipKeyName`: the same key spelled out for screen readers) for keyboard players (the mouse is captured by pointer lock while playing). */
  constructor(parent: HTMLElement, cb: ChipCallbacks, reducedMotion = prefersReducedMotion(), skipKeyLabel: string | null = null, skipKeyName = skipKeyLabel) {
    this.reduced = reducedMotion;
    this.glyphs = el('div', { class: 'ucw-intro-glyphs' });
    this.title = el('span', { class: 'ucw-intro-title' }); this.hint = el('span', { class: 'ucw-intro-hint' });
    this.skip = el('button', { type: 'button', class: 'ucw-intro-skip', 'aria-label': skipKeyName ? `Skip the intro (${skipKeyName} key)` : 'Skip the intro' }, 'Skip');
    if (skipKeyLabel) this.skip.append(el('kbd', { class: 'ucw-key', 'aria-hidden': 'true' }, skipKeyLabel));
    this.skip.addEventListener('click', (e) => { e.stopPropagation(); cb.onSkip(); });
    this.bar = el('i');
    this.chip = el('div', { class: 'ucw-intro-chip' }, this.glyphs, el('div', { class: 'ucw-intro-text', 'aria-hidden': 'true' }, this.title, this.hint), this.skip,
      el('div', { class: 'ucw-intro-bar', 'aria-hidden': 'true' }, this.bar));
    this.pips = el('div', { class: 'ucw-intro-pips', 'aria-hidden': 'true' });
    for (let i = 0; i < INTRO_STEPS.length; i++) this.pips.append(el('i'));
    // screen readers get one polite sentence per step instead of the decorative glyphs
    this.live = el('span', { class: 'ucw-sr', role: 'status', 'aria-live': 'polite' });
    this.root = el('div', { class: 'ucw-intro' + (reducedMotion ? ' ucw-reduced' : ''), role: 'region', 'aria-label': 'Getting started' }, this.pips, this.chip, this.live);
    this.root.hidden = true;
    parent.append(this.root);
  }

  setReducedMotion(on: boolean): void { this.reduced = on; this.root.classList.toggle('ucw-reduced', on); }

  show(prompt: StepPrompt, index: number, device: InputDevice, announce = true): void {
    this.root.hidden = false;
    this.root.classList.toggle('touch', device === 'touch');
    this.chip.classList.remove('done');
    this.glyphs.replaceChildren(...prompt.glyphs.map(renderGlyph));
    this.title.textContent = prompt.title; this.hint.textContent = prompt.hint;
    this.skip.hidden = false;
    this.bar.style.width = '0%';
    Array.from(this.pips.children).forEach((p, i) => { p.className = i < index ? 'done' : i === index ? 'now' : ''; });
    if (announce) this.live.textContent = `Step ${index + 1} of ${INTRO_STEPS.length}. ${prompt.aria} You can skip this at any time.`;
    // restart the entrance animation
    if (!this.reduced) { this.chip.style.animation = 'none'; void this.chip.offsetWidth; this.chip.style.animation = ''; }
  }

  setProgress(p: number): void { this.bar.style.width = `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`; }

  /** Tiny celebration: check mark + confetti-like burst (skipped with reduced motion). */
  celebrate(text = 'Nice!'): void {
    this.chip.classList.add('done');
    const check = el('span', { class: 'ucw-intro-check' }); check.append(svg('', '0 0 24 24', CHECK));
    this.glyphs.replaceChildren(check);
    this.title.textContent = text; this.hint.textContent = '';
    this.live.textContent = text;
    if (this.reduced) return;
    this.burst?.remove();
    const b = el('div', { class: 'ucw-intro-burst', 'aria-hidden': 'true' });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + (i % 2) * 0.3, r = 58 + ((i * 37) % 40), p = el('i');
      p.style.setProperty('--dx', `${Math.round(Math.cos(a) * r)}px`); p.style.setProperty('--dy', `${Math.round(Math.sin(a) * r * 0.7 - 18)}px`);
      p.style.setProperty('--rot', `${(i % 2 ? 1 : -1) * (160 + i * 23)}deg`); p.style.setProperty('--c', BURST_COLORS[i % BURST_COLORS.length]);
      p.style.animationDelay = `${(i % 3) * 25}ms`;
      b.append(p);
    }
    this.burst = b; this.root.append(b);
    setTimeout(() => { b.remove(); if (this.burst === b) this.burst = null; }, 1000);
  }

  hide(): void { this.root.hidden = true; this.burst?.remove(); this.burst = null; this.live.textContent = ''; }
  dispose(): void { this.root.remove(); }
}

// ---------------------------------------------------------------- "What next?" card

export interface IntroSuggestion {
  id: string;
  title: string;
  blurb: string;
  /** One of the built-in icons. */
  icon: 'race' | 'almanac' | 'bus' | 'star';
}

const ICONS: Record<IntroSuggestion['icon'], string> = {
  race: '<path d="M5 21V4M5 4h11l-2 4 2 4H5" stroke="#ffd100" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17.500" cy="17.500" r="3.500" stroke="#f4f6fa" stroke-width="1.800"/><path d="M17.500 16v1.800l1.200.9" stroke="#f4f6fa" stroke-width="1.500" stroke-linecap="round"/>',
  almanac: '<path d="M5 4.500h10a3 3 0 013 3V20H8a3 3 0 01-3-3z" stroke="#ffd100" stroke-width="2" stroke-linejoin="round"/><path d="M5 17a3 3 0 013-3h10" stroke="#ffd100" stroke-width="2"/><path d="M9 8.500h5M9 11h3" stroke="#f4f6fa" stroke-width="1.700" stroke-linecap="round"/>',
  bus: '<rect x="4" y="5" width="16" height="12" rx="3" stroke="#ffd100" stroke-width="2"/><path d="M4 11.500h16" stroke="#ffd100" stroke-width="2"/><circle cx="8" cy="18.500" r="1.800" fill="#f4f6fa"/><circle cx="16" cy="18.500" r="1.800" fill="#f4f6fa"/><path d="M8 8.300h8" stroke="#f4f6fa" stroke-width="1.700" stroke-linecap="round"/>',
  star: '<path d="M12 3.500l2.600 5.300 5.900.9-4.300 4.100 1 5.800L12 16.900 6.800 19.600l1-5.800L3.500 9.700l5.900-.9z" stroke="#ffd100" stroke-width="2" stroke-linejoin="round"/>',
};

export interface CardCallbacks { onChoose(id: string): void; onExplore(): void; }

export class WhatNextCard {
  /** Input is ignored for this long after the card appears. */
  static readonly GRACE_MS = 1000;
  readonly root: HTMLDivElement;
  private readonly onKey: (e: KeyboardEvent) => void;
  private open = false;

  constructor(private readonly parent: HTMLElement, private readonly cb: CardCallbacks, reducedMotion = prefersReducedMotion()) {
    this.root = el('div', { class: 'ucw-next' + (reducedMotion ? ' ucw-reduced' : ''), role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'ucw-next-title', 'aria-describedby': 'ucw-next-sub', tabindex: '-1' });
    this.onKey = (e) => {
      if (!this.open || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const n = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : e.code === 'Digit3' ? 2 : -1;
      if (n >= 0 && n < this.ids.length) { e.preventDefault(); if (this.armed()) this.cb.onChoose(this.ids[n]); }
      else if (e.code === 'Escape') { e.preventDefault(); this.cb.onExplore(); }
    };
  }
  private ids: string[] = [];
  /** The card ignores taps / number keys until this time (performance.now()): it appears under a thumb that was heading for a game button. */
  private armAt = 0;
  private armed(): boolean { return performance.now() >= this.armAt; }

  show(suggestions: readonly IntroSuggestion[], device: InputDevice): void {
    const list = el('div', { class: 'ucw-next-list' });
    this.ids = suggestions.slice(0, 3).map((s) => s.id);
    suggestions.slice(0, 3).forEach((s, i) => {
      const icon = el('span', { class: 'ucw-next-icon' }); icon.append(svg('', '0 0 24 24', ICONS[s.icon] ?? ICONS.star));
      const b = el('button', { type: 'button', class: 'ucw-next-opt', 'data-id': s.id }, icon,
        el('span', { class: 'body' }, el('strong', {}, s.title), el('span', { class: 'blurb' }, s.blurb)), el('kbd', { class: 'ucw-key', 'aria-hidden': 'true' }, String(i + 1)));
      b.addEventListener('click', () => { if (this.armed()) this.cb.onChoose(s.id); });
      list.append(b);
    });
    const explore = el('button', { type: 'button', class: 'ucw-next-explore' }, 'Just explore', el('kbd', { class: 'ucw-key', 'aria-hidden': 'true' }, 'Esc'));
    explore.addEventListener('click', () => { if (this.armed()) this.cb.onExplore(); });
    const h = el('h2', { id: 'ucw-next-title' }); h.append('What ', el('b', {}, 'next'), '?');
    this.root.replaceChildren(h, el('p', { class: 'ucw-next-sub', id: 'ucw-next-sub' }, 'You have got the moves. Three ideas, or ignore them all: the whole campus is open.'),
      list, el('div', { class: 'ucw-next-foot' }, el('small', {}, device === 'touch'
        ? 'Quests, the Almanac and more: tap Activities (under Menu). You can replay this intro from the menu.'
        : 'Quests (J), the Almanac (B) and more: Menu › Activities. You can replay this intro from the menu.'), explore));
    this.root.classList.toggle('touch', device === 'touch');
    if (!this.open) {
      this.parent.append(this.root); window.addEventListener('keydown', this.onKey);
      this.armAt = performance.now() + WhatNextCard.GRACE_MS;
      this.root.classList.add('arming');
      setTimeout(() => this.root.classList.remove('arming'), WhatNextCard.GRACE_MS);
    }
    this.open = true;
    // move focus into the card only when nothing else has it (never steal it from a text field)
    const act = document.activeElement;
    if (!act || act === document.body || act.tagName === 'CANVAS') this.root.focus({ preventScroll: true });
  }
  get isOpen(): boolean { return this.open; }
  hide(): void { if (!this.open) return; this.open = false; this.root.remove(); window.removeEventListener('keydown', this.onKey); }
  dispose(): void { this.hide(); }
}

// ---------------------------------------------------------------- tip toast

const BULB = '<path d="M9 18h6M10 21h4M12 3a6 6 0 00-3.500 10.900c.6.500 1 1.200 1 2V16h5v-.1c0-.8.400-1.500 1-2A6 6 0 0012 3z" stroke="#ffd100" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"/>';

/** Shows one tip at a time for `ms` (default 8 s). Returns a function that removes it early. */
export function showTip(parent: HTMLElement, tip: TipMessage, ms = 8000, reducedMotion = prefersReducedMotion()): () => void {
  parent.querySelector('.ucw-tip')?.remove();
  const close = el('button', { type: 'button', 'aria-label': 'Dismiss tip' }, '×');
  const text = el('span', {}); text.append(el('b', {}, 'Tip'), tip.text);
  const box = el('div', { class: 'ucw-tip' + (reducedMotion ? ' ucw-reduced' : ''), role: 'status', 'aria-live': 'polite', 'data-tip': tip.id }, svg('', '0 0 24 24', BULB), text, close);
  let timer = 0;
  const remove = (): void => { clearTimeout(timer); box.remove(); };
  close.addEventListener('click', remove);
  timer = setTimeout(remove, ms) as unknown as number;
  parent.append(box);
  return remove;
}
