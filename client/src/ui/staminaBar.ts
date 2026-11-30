// Sprint stamina bar: appears while stamina is below full (state.stamina, written by the PlayerController).

import { h } from './dom.ts';

export class StaminaBar {
  readonly el: HTMLElement;
  private fill = h('div', { class: 'gp-stamina-fill' });
  private last = -1;

  constructor(private state: { stamina: number; started: boolean }) {
    this.el = h('div', { class: 'gp-stamina hidden', id: 'stamina', title: 'Sprint stamina' }, this.fill);
  }

  update(): void {
    const v = this.state.started ? Math.max(0, Math.min(1, this.state.stamina)) : 1;
    const q = Math.round(v * 50);
    if (q === this.last) return;
    this.last = q;
    this.el.classList.toggle('hidden', v >= 0.995);
    this.el.classList.toggle('low', v < 0.25);
    this.fill.style.width = `${(v * 100).toFixed(0)}%`;
  }
}
