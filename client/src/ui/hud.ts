// HUD: where you are (zone / building), interaction prompt and toasts.
// Everything else (settings, controls, credits) lives behind the Menu button.

import { h } from './dom.ts';
import type { UiHost } from './host.ts';
import { isTouchDevice } from './touchControls.ts';

export class Hud {
  readonly el: HTMLElement;
  private zoneEl = h('div', { class: 'hud-info', id: 'hud-info' });
  private promptEl = h('div', { class: 'prompt hidden', id: 'prompt' });
  readonly prompts = h('div', { class: 'hud-prompts' }, this.promptEl);
  private toasts = h('div', { class: 'toasts' });
  private acc = 1;

  constructor(private host: UiHost) {
    // .hud-buttons is where the gameplay slice puts the Menu button
    const buttons = h('div', { class: 'hud-buttons' });
    this.el = h('div', { class: 'hud hidden' }, h('div', { class: 'hud-left' }, this.zoneEl, buttons), this.toasts, this.prompts);
    this.promptEl.addEventListener('click', () => host.interact());

    host.bus.on('interact:focus', ({ target }) => {
      this.promptEl.classList.toggle('hidden', !target);
      if (target) this.promptEl.replaceChildren(h('kbd', {}, isTouchDevice() ? 'Tap' : target.kind === 'robot-demo' ? '8' : 'E'), target.prompt);
    });
    host.bus.on('ui:toast', ({ text, ms }) => this.toast(text, ms));
    host.bus.on('net:error', ({ message }) => this.toast(`Server: ${message}`));
  }

  show(): void { this.el.classList.remove('hidden'); }

  toast(text: string, ms = 3200): void {
    const el = h('div', { class: 'toast' }, text);
    this.toasts.append(el);
    while (this.toasts.childElementCount > 4) this.toasts.firstElementChild!.remove();
    setTimeout(() => el.remove(), ms);
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.16) return;
    this.acc = 0;
    const s = this.host.state, zone = this.host.currentZone();
    const where = s.interior ? s.indoorLabel : s.nearBuilding;
    this.zoneEl.replaceChildren(zone?.name ?? '…', ...(where ? [' · ', h('b', {}, where)] : []));
  }
}
