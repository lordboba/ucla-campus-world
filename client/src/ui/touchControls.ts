// Touch fallback: virtual joystick (left), drag anywhere on the canvas to look,
// buttons for jump / run / interact (right). Only created on coarse-pointer devices.

import type { Input } from '../player/input.ts';
import { h } from './dom.ts';

export function isTouchDevice(): boolean {
  return (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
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

    const runBtn = h('button', { type: 'button', id: 'touch-run' }, 'Run');
    runBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault(); this.run = !this.run; runBtn.classList.toggle('on', this.run);
      this.input.setMove(this.mx, this.my, this.run);
    });
    const jumpBtn = h('button', { type: 'button', id: 'touch-jump' }, 'Jump');
    jumpBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); this.input.press('jump'); });
    const useBtn = h('button', { type: 'button', id: 'touch-use' }, 'Use');
    useBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); onInteract(); });
    const chatBtn = h('button', { type: 'button', id: 'touch-map' }, 'Map');
    chatBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' })); });

    this.el = h('div', { class: 'touch hidden' }, stick, h('div', { class: 'touch-buttons' }, runBtn, jumpBtn, chatBtn, useBtn));
  }

  show(): void { this.el.classList.remove('hidden'); }
}
