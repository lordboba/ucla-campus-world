// Pop-up that shows a building / dorm info plaque (DOM version) with an optional "read a fact" action.
// Non-blocking: gameplay input stays live; it closes itself after a while, on demand, or when replaced.

import type { InfoPlaqueModel } from '../infoPlaque.ts';
import { button, el } from './dom.ts';
import { renderInfoPlaque } from './infoPlaqueView.ts';
import { injectFactsStyles } from './styles.ts';

export interface PlaquePopAction { label: string; run: () => void; }

export class PlaquePop {
  readonly layer: HTMLDivElement;
  private left = 0;
  /** What is showing (an id chosen by the caller), or null. */
  current: string | null = null;

  constructor(root: HTMLElement, private readonly holdMs = 14000) {
    injectFactsStyles(root.ownerDocument);
    this.layer = el('div', 'fx-root fx-plaque-pop fx-hidden');
    this.layer.setAttribute('aria-live', 'polite');
    root.append(this.layer);
  }

  get visible(): boolean { return this.current !== null; }

  show(id: string, model: InfoPlaqueModel, action?: PlaquePopAction | null, note?: string): void {
    const plaque = renderInfoPlaque(model);
    const row = el('div', 'fx-plaque-actions');
    if (action) row.append(button('fx-primary', action.label, () => { this.hide(); action.run(); }));
    row.append(button('', 'Close', () => this.hide()));
    this.layer.replaceChildren(plaque);
    if (note) this.layer.append(el('div', 'fx-plaque-pop-note', note));
    this.layer.append(row);
    this.layer.classList.remove('fx-hidden');
    this.current = id;
    this.left = this.holdMs;
  }

  hide(): void {
    if (this.current === null) return;
    this.current = null;
    this.layer.classList.add('fx-hidden');
    this.layer.replaceChildren();
  }

  /** Per frame (seconds). */
  update(dt: number): void {
    if (this.current === null) return;
    this.left -= dt * 1000;
    if (this.left <= 0) this.hide();
  }

  dispose(): void { this.hide(); this.layer.remove(); }
}
