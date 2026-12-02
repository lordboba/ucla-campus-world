// Touch fallback: virtual joystick (left), drag anywhere on the canvas to look,
// buttons for jump / run / interact (right) and one large SWING button above them (traversal: press = fire,
// hold = attached, release = launch). Only created on coarse-pointer devices.

import type { Input } from '../player/input.ts';
import { h } from './dom.ts';
import { ChevronDoubleUp, Forward, HandRaised, MapIcon, LinkIcon, icon } from './kit.ts';

export function isTouchDevice(): boolean {
  return (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
}

/** A button label with its keyboard shortcut - "Floors (F)" - or without it on touch devices, which have no keys. */
export function keyHint(label: string, key: string): string {
  return isTouchDevice() ? label : `${label} (${key})`;
}

export class TouchControls {
  readonly el: HTMLElement;
  private run = false;
  private mx = 0; private my = 0;

  constructor(private input: Input, canvas: HTMLCanvasElement, onInteract: () => void) {
    const knob = h('div', { class: 'touch-knob' });
    const stick = h('div', { class: 'touch-stick', id: 'touch-stick' }, knob);
    const R = 48;
    let stickId = -1;
    const setStick = (e: PointerEvent | null): void => {
      if (!e) { this.mx = this.my = 0; knob.style.transform = ''; }
      else {
        const r = stick.getBoundingClientRect();
        let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy);
        if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.mx = dx / R; this.my = -dy / R;
      }
      this.input.setMove(this.mx, this.my, this.run || Math.hypot(this.mx, this.my) > 0.95 && this.run);
    };
    stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); setStick(e); e.preventDefault(); });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) setStick(e); });
    const end = (e: PointerEvent): void => { if (e.pointerId === stickId) { stickId = -1; setStick(null); } };
    stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);

    // look: touch-drag on the canvas
    let lookId = -1, lx = 0, ly = 0;
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && lookId < 0) { lookId = e.pointerId; lx = e.clientX; ly = e.clientY; } });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      this.input.addLook((e.clientX - lx) * 2.2, (e.clientY - ly) * 2.2); lx = e.clientX; ly = e.clientY;
    });
    const lookEnd = (e: PointerEvent): void => { if (e.pointerId === lookId) lookId = -1; };
    canvas.addEventListener('pointerup', lookEnd); canvas.addEventListener('pointercancel', lookEnd);

    const runBtn = h('button', { type: 'button', id: 'touch-run', 'aria-label': 'Run' }, icon(Forward, 24));
    runBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault(); this.run = !this.run; runBtn.classList.toggle('on', this.run);
      this.input.setMove(this.mx, this.my, this.run);
    });
    const jumpBtn = h('button', { type: 'button', id: 'touch-jump', 'aria-label': 'Jump' }, icon(ChevronDoubleUp, 26));
    // held state too: a longer press jumps higher (variable jump height), a tap is a short hop
    const hold = (btn: HTMLElement, name: 'swing' | 'jump', onDown?: () => void): void => {
      let id = -1;
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } btn.classList.add('on'); this.input.setHeld(name, true); onDown?.(); });
      const up = (e: PointerEvent): void => { if (e.pointerId !== id) return; id = -1; btn.classList.remove('on'); this.input.setHeld(name, false); };
      btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up);
    };
    hold(jumpBtn, 'jump', () => this.input.press('jump'));
    // ONE swing button: press = line to the best anchor, hold = stay on the line, release = launch
    const swingBtn = h('button', { type: 'button', id: 'touch-swing', class: 'touch-swing', 'aria-label': 'Swing: hold to grapple, release to launch' }, icon(LinkIcon, 34));
    hold(swingBtn, 'swing');
    const useBtn = h('button', { type: 'button', id: 'touch-use', 'aria-label': 'Use' }, icon(HandRaised, 24));
    // Use and Map act on click, not pointerdown: what they open (the map, a dialog) would otherwise be under the
    // finger when the browser's click follows, and that click would land on it (e.g. pick a directory row).
    useBtn.addEventListener('click', () => onInteract());
    const mapBtn = h('button', { type: 'button', id: 'touch-map', 'aria-label': 'Map' }, icon(MapIcon, 24));
    mapBtn.addEventListener('click', () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' })));

    this.el = h('div', { class: 'touch hidden' }, stick, swingBtn, h('div', { class: 'touch-buttons' }, runBtn, jumpBtn, mapBtn, useBtn));
  }

  show(): void { this.el.classList.remove('hidden'); }
}
