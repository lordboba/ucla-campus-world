// Fact card popup: the DOM face of CardQueue. Non-blocking (the layer ignores pointer events except on the
// card itself, nothing is focused, gameplay input is never blocked), auto-dismisses, queues.

import { CardQueue, type CardItem, type CardQueueOptions } from '../cardQueue.ts';
import { factBadges, safeLink } from '../sanitize.ts';
import { FACT_CATEGORY_COLOR, FACT_CATEGORY_LABEL } from '../types.ts';
import { button, el, sourceLink } from './dom.ts';
import { injectFactsStyles } from './styles.ts';

/** Builds the card element for one item (exported so the Almanac / tests / harness can reuse the exact look). */
export function renderFactCard(item: CardItem, pending = 0, onDismiss?: () => void): HTMLDivElement {
  const { fact, place } = item;
  const { chip: chipCat, legend } = factBadges(fact);
  const card = el('div', `fx-card${legend ? ' fx-legend-card' : ''}`);
  card.setAttribute('role', 'status');

  const head = el('div', 'fx-card-head');
  const colors = FACT_CATEGORY_COLOR[fact.category] ?? ['#44556a', '#ffffff'];
  const chip = el('span', 'fx-chip', FACT_CATEGORY_LABEL[fact.category] ?? String(fact.category));
  chip.style.background = colors[0];
  chip.style.color = colors[1];
  if (chipCat) head.append(chip);
  if (legend) head.append(el('span', 'fx-legend', 'Campus legend'));
  if (pending > 0) head.append(el('span', 'fx-card-more', `+${pending} more`));
  card.append(head);
  if (onDismiss) {
    const x = button('fx-card-x', '×', (e) => { e.stopPropagation(); onDismiss(); });
    x.setAttribute('aria-label', 'Dismiss');
    card.append(x);
  }

  if (place) {
    const pos = item.count && item.count > 1 && item.position ? ` · fact ${item.position} of ${item.count}` : '';
    card.append(el('div', 'fx-card-place', `${place.name}${pos}`));
  }
  card.append(el('h3', 'fx-card-title', fact.title), el('p', 'fx-card-text', fact.text));

  const foot = el('div', 'fx-card-foot');
  const link = safeLink(fact.sourceUrl);
  if (link) foot.append(sourceLink(link));
  if (item.isNew) foot.append(el('span', 'fx-added', 'Added to your Bruin Almanac'));
  if (foot.childNodes.length) card.append(foot);
  card.append(el('div', 'fx-card-timer', el('i')));
  return card;
}

export class FactCardView {
  readonly queue: CardQueue;
  readonly layer: HTMLDivElement;
  private shown = -1;
  private card: HTMLDivElement | null = null;
  private timerFill: HTMLElement | null = null;
  private lastScale = -1;
  private readonly hold = (): void => { this.queue.held = true; };
  private readonly release = (): void => { this.queue.held = false; };

  /** @param root overlay container (game.ui.root). The layer is appended to it. */
  constructor(root: HTMLElement, opts: CardQueueOptions = {}) {
    injectFactsStyles(root.ownerDocument);
    this.queue = new CardQueue(opts);
    this.layer = el('div', 'fx-root fx-card-layer');
    this.layer.setAttribute('aria-live', 'polite');
    root.append(this.layer);
  }

  /** Queue cards for newly discovered facts. */
  push(items: readonly CardItem[]): void { this.queue.push(items); this.sync(); }
  /** Show one card immediately (the player used a plaque). */
  showNow(item: CardItem): void { this.queue.showNow(item); this.sync(); }
  dismiss(): void { this.queue.dismiss(); this.sync(); }
  get visible(): boolean { return this.queue.current !== null; }

  /** Call every frame with the frame time in seconds. Cheap when nothing is showing. */
  update(dt: number): void {
    if (!this.queue.current) return;
    this.queue.tick(dt * 1000);
    if (this.shown !== this.queue.revision) { this.sync(); return; }
    const scale = Math.round((1 - this.queue.progress) * 200) / 200;
    if (this.timerFill && scale !== this.lastScale) {
      this.lastScale = scale;
      this.timerFill.style.transform = `scaleX(${scale})`;
    }
  }

  private sync(): void {
    if (this.shown === this.queue.revision) {
      // same card, but the backlog may have grown
      const more = this.card?.querySelector('.fx-card-more');
      const n = this.queue.pendingCount;
      if (more) more.textContent = n > 0 ? `+${n} more` : '';
      else if (n > 0 && this.card) this.card.querySelector('.fx-card-head')?.append(el('span', 'fx-card-more', `+${n} more`));
      return;
    }
    this.shown = this.queue.revision;
    this.lastScale = -1;
    if (this.card) {
      this.card.removeEventListener('pointerenter', this.hold);
      this.card.removeEventListener('pointerleave', this.release);
      this.card.remove();
      this.card = null;
      this.timerFill = null;
    }
    const item = this.queue.current;
    if (!item) return;
    this.card = renderFactCard(item, this.queue.pendingCount, () => this.dismiss());
    this.card.addEventListener('pointerenter', this.hold);
    this.card.addEventListener('pointerleave', this.release);
    this.timerFill = this.card.querySelector('.fx-card-timer i');
    this.layer.append(this.card);
  }

  dispose(): void {
    this.queue.clear();
    this.layer.remove();
    this.card = null;
    this.timerFill = null;
  }
}
