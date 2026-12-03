// HUD: where you are (zone / building), interaction prompt and toasts.
// Everything else (settings, controls, credits) lives behind the Menu button.
// Toasts are a ui-sdk toast region (ui/kit.ts): in the bottom-right corner, swipe to dismiss, announced politely.

import { createToaster, type Toaster, type ToastContent } from '@ui-sdk/web';
import { h } from './dom.ts';
import type { UiHost } from './host.ts';
import { HandRaised, icon } from './kit.ts';
import { isTouchDevice } from './touchControls.ts';

export class Hud {
  readonly el: HTMLElement;
  private zoneEl = h('div', { class: 'hud-info', id: 'hud-info' });
  private promptEl = h('div', { class: 'prompt hidden', id: 'prompt' });
  readonly prompts = h('div', { class: 'hud-prompts' }, this.promptEl);
  private toaster: Toaster<ToastContent> = createToaster({ duration: 3200 });
  private toasts = h('ui-toast-region', { class: 'toasts', side: 'bottom', align: 'end', 'max-visible': 4, expanded: true, 'aria-label': 'Notifications' },
    (() => { const t = document.createElement('template'); t.content.append(h('ui-toast', { class: 'toast' }, h('ui-toast-title', {}))); return t; })());
  private acc = 1;
  private toastQueue: Array<{ text: string; ms: number }> = [];
  private toastNow: string | null = null;
  /** Last text written to the location line (Hud.infoKey); null = not written yet. */
  private infoNow: string | null = null;

  constructor(private host: UiHost) {
    this.toasts.toaster = this.toaster;
    // .hud-buttons is where the gameplay slice puts the Menu button
    const buttons = h('div', { class: 'hud-buttons' });
    this.el = h('div', { class: 'hud hidden' }, h('div', { class: 'hud-left' }, this.zoneEl, buttons), this.toasts, this.prompts);
    this.promptEl.addEventListener('click', () => host.interact());

    host.bus.on('interact:focus', ({ target }) => {
      this.promptEl.classList.toggle('hidden', !target);
      if (target) {
        const key = isTouchDevice() ? icon(HandRaised, 15) : target.kind === 'robot-demo' ? '8' : 'E';
        this.promptEl.replaceChildren(h('kbd', {}, key), h('span', { class: 'prompt-text' }, target.prompt));
      }
    });
    host.bus.on('ui:toast', ({ text, ms }) => this.toast(text, ms));
    host.bus.on('net:error', ({ message }) => { this.toaster.error(message, { duration: 4000 }); });
  }

  show(): void { this.el.classList.remove('hidden'); }

  /**
   * ONE toast at a time: the rest wait their turn (entering a building used to stack a disclaimer toast, a tip and a
   * fact card over the chip). A waiting line shortens every toast; the same text is never queued twice.
   */
  toast(text: string, ms = 3200): void {
    if (this.toastNow === text || this.toastQueue.some((t) => t.text === text)) return;
    this.toastQueue.push({ text, ms });
    while (this.toastQueue.length > 5) this.toastQueue.shift();
    if (this.toastNow === null) this.nextToast();
  }

  private nextToast(): void {
    const t = this.toastQueue.shift();
    if (!t) { this.toastNow = null; return; }
    this.toastNow = t.text;
    const ms = this.toastQueue.length ? Math.min(t.ms, 2000) : t.ms;
    this.toaster(t.text, { duration: ms });
    setTimeout(() => this.nextToast(), ms);
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.16) return;
    this.acc = 0;
    const s = this.host.state, zone = this.host.currentZone();
    const where = s.interior ? s.indoorLabel : s.nearBuilding;
    const name = zone?.name ?? '…';
    // rewritten only when it changes: replacing the children every 0.16 s cost a style recalculation of the whole
    // UI each time (7.7 ms per frame on a throttled phone profile)
    const key = Hud.infoKey(name, where);
    if (key === this.infoNow) return;
    this.infoNow = key;
    this.zoneEl.replaceChildren(name, ...(where ? [h('span', { class: 'hud-sep' }, ' · '), h('b', {}, where)] : []));
  }

  /** What the location line shows, as one comparable value (unit tested). */
  static infoKey(zoneName: string, where: string | null | undefined): string {
    return where ? `${zoneName}\n${where}` : zoneName;
  }
}
