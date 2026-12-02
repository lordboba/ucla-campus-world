// Radial menu ("wheel"): hold a key or long-press a touch button, steer towards a segment, release to pick.
// Used for emotes and for quick-chat phrases. The selection maths is pure (wheelPick / wheelItemOffset / wheelNavigate).
// Keyboard: while open, arrows move the highlight, Enter or Space picks, Escape closes (RadialWheel.handleKey).
import { el, ensureSocialStyles } from './styles.ts';

export interface WheelItem { id: string; label: string; glyph?: string; disabled?: boolean }

/**
 * Segment under a pointer offset (dx right, dy down) from the wheel centre for n items laid out clockwise from
 * the top; -1 inside the dead zone (or when n is 0).
 */
export function wheelPick(dx: number, dy: number, n: number, deadzone = 26): number {
  if (n <= 0 || !(Math.hypot(dx, dy) >= deadzone)) return -1;   // also NaN
  const step = (Math.PI * 2) / n;
  const a = Math.atan2(dx, -dy);                       // 0 = up, clockwise
  return ((Math.round(a / step) % n) + n) % n;
}
/** Offset of item i's centre from the wheel centre. */
export function wheelItemOffset(i: number, n: number, radius: number): { x: number; y: number } {
  const a = (i / Math.max(1, n)) * Math.PI * 2;
  return { x: Math.sin(a) * radius, y: -Math.cos(a) * radius };
}
/** Keep a wheel of the given outer radius fully on screen. */
export function clampWheelCentre(cx: number, cy: number, outer: number, vw: number, vh: number): { x: number; y: number } {
  return { x: Math.max(outer, Math.min(vw - outer, cx)), y: Math.max(outer, Math.min(vh - outer, cy)) };
}

export type WheelNavKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
const DIRS: Record<WheelNavKey, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * Keyboard navigation of a wheel of n items laid out clockwise from the top (`disabled[i]` items are skipped).
 * With nothing highlighted any arrow picks the item furthest that way (Up = the top item). Otherwise Left / Right
 * step one slot round the ring (anticlockwise / clockwise) and Up / Down jump to the nearest slot above / below the
 * current one, keeping to its column where the ring allows (top <-> bottom), staying put at the edge. Returns the new index (-1 only when every item is disabled).
 */
export function wheelNavigate(current: number, key: WheelNavKey, n: number, disabled: (i: number) => boolean = () => false): number {
  const ok = (i: number): boolean => i >= 0 && i < n && !disabled(i);
  if (n <= 0 || !Array.from({ length: n }, (_, i) => i).some(ok)) return -1;
  const [dx, dy] = DIRS[key];
  const pos = (i: number): { x: number; y: number } => wheelItemOffset(i, n, 1);
  if (!ok(current)) {
    let best = -1, bestDot = -Infinity;
    for (let i = 0; i < n; i++) { if (!ok(i)) continue; const o = pos(i), d = o.x * dx + o.y * dy; if (d > bestDot + 1e-9) { best = i; bestDot = d; } }
    return best;
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const step = key === 'ArrowRight' ? 1 : -1;
    for (let k = 1; k < n; k++) { const i = (((current + step * k) % n) + n) % n; if (ok(i)) return i; }
    return current;
  }
  const c = pos(current);
  let best = current, bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    if (i === current || !ok(i)) continue;
    const o = pos(i), vx = o.x - c.x, vy = o.y - c.y, along = vx * dx + vy * dy;
    if (along < 1e-6) continue;                                   // not in that direction
    const score = 0.5 * along + 3 * Math.abs(vx * dy - vy * dx);  // the same column first: top <-> bottom, mirror slots
    if (score < bestScore - 1e-9) { best = i; bestScore = score; }
  }
  return best;
}

export interface WheelOptions {
  items: WheelItem[];
  title?: string;
  radius?: number;
  onPick: (id: string) => void;
  onCancel?: () => void;
}

export class RadialWheel {
  readonly root: HTMLDivElement;
  private disc: HTMLDivElement; private hub: HTMLDivElement; private hubLabel: HTMLElement; private hubSub: HTMLElement;
  private buttons: HTMLButtonElement[] = [];
  private items: WheelItem[] = [];
  private radius: number;
  private cx = 0; private cy = 0; private ax = 0; private ay = 0;
  private selected = -1;
  private opened = false; private sticky = false;
  /** performance.now() when Escape closed the wheel (the Esc menu must not open on the same key press). */
  private escapedAt = -Infinity;
  private onKey = (e: KeyboardEvent): void => { if (this.opened && this.handleKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };

  constructor(parent: HTMLElement, private opts: WheelOptions) {
    ensureSocialStyles();
    this.radius = opts.radius ?? 104;
    this.root = el('div', 'so-root so-wheel');
    this.disc = el('div', 'so-wheel-disc');
    const size = (this.radius + 44) * 2;
    this.disc.style.width = this.disc.style.height = `${size}px`;
    this.hub = el('div', 'so-wheel-hub');
    this.hubLabel = el('div'); this.hubSub = el('small');
    this.hub.append(this.hubLabel, this.hubSub);
    this.root.append(this.disc, this.hub);
    this.root.addEventListener('pointerdown', (e) => {
      if (!this.sticky) return;
      const t = (e.target as HTMLElement).closest('button.so-wheel-item') as HTMLButtonElement | null;
      e.preventDefault(); e.stopPropagation();
      if (t) { this.selected = this.buttons.indexOf(t); this.close(true); } else this.close(false);
    });
    this.setItems(opts.items);
    parent.appendChild(this.root);
    // capture phase: while the wheel is open its keys never reach the game (player input listens in the bubble phase)
    window.addEventListener('keydown', this.onKey, true);
  }

  get isOpen(): boolean { return this.opened; }
  get outerRadius(): number { return this.radius + 44; }
  get selectedId(): string | null { return this.selected >= 0 ? this.items[this.selected].id : null; }

  setItems(items: WheelItem[]): void {
    this.items = items;
    for (const b of this.buttons) b.remove();
    this.buttons = items.map((it, i) => {
      const b = el('button', 'so-wheel-item');
      b.type = 'button'; b.disabled = !!it.disabled; b.title = it.label;
      b.append(el('b', undefined, it.glyph ?? it.label.slice(0, 3)), el('span', undefined, it.label));
      const o = wheelItemOffset(i, items.length, this.radius);
      b.style.left = `${o.x}px`; b.style.top = `${o.y}px`;
      this.root.appendChild(b);
      return b;
    });
    this.highlight(-1);
  }

  /**
   * Open centred at (cx, cy) in client pixels (default: viewport centre). `sticky` = tap mode: the wheel stays
   * open and an item is picked by tapping it (tap elsewhere cancels).
   */
  open(cx: number = window.innerWidth / 2, cy: number = window.innerHeight / 2, sticky = false): void {
    const c = clampWheelCentre(cx, cy, this.outerRadius, window.innerWidth, window.innerHeight);
    this.cx = c.x; this.cy = c.y; this.ax = 0; this.ay = 0;
    this.root.style.transform = `translate(${c.x}px, ${c.y}px)`;
    this.opened = true; this.sticky = sticky;
    this.root.classList.add('so-open');
    this.root.classList.toggle('so-sticky', sticky);
    this.highlight(-1);
    if (sticky) window.setTimeout(() => { if (this.opened && this.sticky) document.addEventListener('pointerdown', this.onOutside, true); }, 0);
  }

  private onOutside = (e: PointerEvent): void => {
    if (!this.root.contains(e.target as Node)) this.close(false);
  };

  /** Absolute pointer position (mouse / touch). */
  pointerAt(clientX: number, clientY: number): void {
    if (!this.opened) return;
    this.ax = clientX - this.cx; this.ay = clientY - this.cy;
    this.highlight(wheelPick(this.ax, this.ay, this.items.length));
  }
  /** Relative motion (pointer lock): accumulates, limited to the wheel radius. */
  pointerBy(dx: number, dy: number): void {
    if (!this.opened) return;
    this.ax += dx; this.ay += dy;
    const d = Math.hypot(this.ax, this.ay), max = this.radius * 1.2;
    if (d > max) { this.ax *= max / d; this.ay *= max / d; }
    this.highlight(wheelPick(this.ax, this.ay, this.items.length));
  }

  /** Escape closed this wheel within the last `ms` (lets the Esc menu ignore that press). */
  escapedWithin(ms = 400): boolean { return performance.now() - this.escapedAt < ms; }

  /**
   * Keyboard while open: arrows move the highlight (wheelNavigate), Enter or Space picks it, Escape closes.
   * Returns true when the key was used (the caller swallows it). Other keys (the hold key, WASD) pass through.
   */
  handleKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'repeat'>): boolean {
    if (!this.opened) return false;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const i = wheelNavigate(this.selected, e.key, this.items.length, (k) => !!this.items[k]?.disabled);
      this.highlight(i, true);
      if (i >= 0) { const o = wheelItemOffset(i, this.items.length, this.radius); this.ax = o.x; this.ay = o.y; }   // the mouse carries on from here
      return true;
    }
    if (e.key === 'Enter' || e.code === 'Space') { if (!e.repeat) this.close(true); return true; }
    if (e.key === 'Escape') { this.escapedAt = performance.now(); this.close(false); return true; }
    return false;
  }

  private highlight(i: number, byKey = false): void {
    if (i >= 0 && this.items[i]?.disabled) i = -1;
    this.selected = i;
    for (let k = 0; k < this.buttons.length; k++) this.buttons[k].classList.toggle('so-on', k === i);
    this.hubLabel.textContent = i >= 0 ? this.items[i].label : this.opts.title ?? '';
    this.hubSub.textContent = i >= 0 ? (byKey ? 'Enter to choose' : this.sticky ? '' : 'release to choose') : this.sticky ? 'tap one' : 'move to choose';
  }

  /** Close; with commit = true the highlighted item (if any) is picked. Returns the picked id. */
  close(commit: boolean): string | null {
    if (!this.opened) return null;
    this.opened = false;
    document.removeEventListener('pointerdown', this.onOutside, true);
    this.root.classList.remove('so-open', 'so-sticky');
    const id = commit ? this.selectedId : null;
    if (id) this.opts.onPick(id); else this.opts.onCancel?.();
    return id;
  }

  dispose(): void { document.removeEventListener('pointerdown', this.onOutside, true); window.removeEventListener('keydown', this.onKey, true); this.root.remove(); this.buttons.length = 0; }
}

/**
 * Keyboard binding: hold `code` (default KeyT) to open the wheel at the viewport centre, move the mouse towards a
 * segment, release to pick. `isBlocked` lets the game veto (typing in chat, a modal is open). Returns unbind().
 */
export function bindWheelHoldKey(wheel: RadialWheel, opts: { code?: string; isBlocked?: () => boolean; target?: Window } = {}): () => void {
  const code = opts.code ?? 'KeyT', target = opts.target ?? window;
  const typing = (e: Event): boolean => { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
  const down = (e: KeyboardEvent): void => {
    if (e.code !== code || e.repeat || wheel.isOpen || typing(e) || opts.isBlocked?.()) return;
    wheel.open();
  };
  const up = (e: KeyboardEvent): void => { if (e.code === code && wheel.isOpen) wheel.close(true); };
  const move = (e: MouseEvent): void => {
    if (!wheel.isOpen) return;
    if (document.pointerLockElement) wheel.pointerBy(e.movementX, e.movementY); else wheel.pointerAt(e.clientX, e.clientY);
  };
  const blur = (): void => { if (wheel.isOpen) wheel.close(false); };
  target.addEventListener('keydown', down); target.addEventListener('keyup', up);
  target.addEventListener('mousemove', move); target.addEventListener('blur', blur);
  return () => {
    target.removeEventListener('keydown', down); target.removeEventListener('keyup', up);
    target.removeEventListener('mousemove', move); target.removeEventListener('blur', blur);
  };
}

/**
 * Touch / mouse binding for a button: long-press (or press and drag) opens the wheel around the button and the
 * release picks; a short tap opens it in sticky "tap an item" mode. Returns unbind().
 */
export function bindWheelPress(button: HTMLElement, wheel: RadialWheel, opts: { longPressMs?: number; isBlocked?: () => boolean } = {}): () => void {
  let timer = 0, pid = -1, sx = 0, sy = 0, held = false;
  const centre = (): { x: number; y: number } => { const r = button.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 - wheel.outerRadius * 0.55 }; };
  const openHeld = (): void => { if (held || pid < 0) return; held = true; const c = centre(); wheel.open(c.x, c.y, false); };
  const down = (e: PointerEvent): void => {
    if (opts.isBlocked?.() || pid >= 0) return;
    if (wheel.isOpen) { wheel.close(false); return; }
    pid = e.pointerId; sx = e.clientX; sy = e.clientY; held = false;
    try { button.setPointerCapture(pid); } catch { /* synthetic events */ }
    timer = window.setTimeout(openHeld, opts.longPressMs ?? 260);
    e.preventDefault();
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== pid) return;
    if (!held && Math.hypot(e.clientX - sx, e.clientY - sy) > 14) { window.clearTimeout(timer); openHeld(); }
    if (held) wheel.pointerAt(e.clientX, e.clientY);
  };
  const up = (e: PointerEvent): void => {
    if (e.pointerId !== pid) return;
    window.clearTimeout(timer); pid = -1;
    if (held) { wheel.close(true); held = false; return; }
    const c = centre(); wheel.open(c.x, c.y, true);                 // short tap: sticky wheel
  };
  const cancel = (e: PointerEvent): void => { if (e.pointerId !== pid) return; window.clearTimeout(timer); pid = -1; if (held) wheel.close(false); held = false; };
  button.addEventListener('pointerdown', down); button.addEventListener('pointermove', move);
  button.addEventListener('pointerup', up); button.addEventListener('pointercancel', cancel);
  return () => {
    window.clearTimeout(timer);
    button.removeEventListener('pointerdown', down); button.removeEventListener('pointermove', move);
    button.removeEventListener('pointerup', up); button.removeEventListener('pointercancel', cancel);
  };
}
