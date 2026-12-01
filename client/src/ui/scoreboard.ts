// Scoreboard: hold Tab (or open it from the menu, where it stays until closed).
// Lists every connected player with their Class Rush score and where they are.

import type { RushView } from '../game/rushMode.ts';
import { formatCountdown, type ScoreRow } from '../game/rush.ts';
import { h } from './dom.ts';

export interface ScoreboardSource { view(): RushView; scores(): ScoreRow[]; }

export class Scoreboard {
  readonly el: HTMLElement;
  private head = h('div', { class: 'gp-score-head' });
  private body = h('div', { class: 'gp-score-body', id: 'score-rows' });
  private foot = h('div', { class: 'gp-score-foot' });
  private closeBtn: HTMLButtonElement;
  private held = false;
  private sticky = false;
  private acc = 1;

  constructor(private src: ScoreboardSource, private onSticky: (open: boolean) => void = () => {}) {
    this.closeBtn = h('button', { type: 'button', class: 'gp-btn hidden', id: 'score-close', onclick: () => this.setSticky(false) }, 'Close');
    this.el = h('div', { class: 'gp-score hidden', id: 'scoreboard' },
      h('div', { class: 'gp-score-card' }, h('h2', {}, 'Scoreboard', this.closeBtn), this.head, this.body, this.foot));
  }

  get open(): boolean { return this.held || this.sticky; }
  get isSticky(): boolean { return this.sticky; }

  /** Tab held / released. */
  setHeld(v: boolean): void { if (v !== this.held) { this.held = v; this.sync(); } }

  /** Opened from the menu / a touch button: stays until closed. */
  setSticky(v: boolean): void {
    if (v === this.sticky) return;
    this.sticky = v; this.closeBtn.classList.toggle('hidden', !v); this.el.classList.toggle('sticky', v);
    this.sync(); this.onSticky(v);
  }

  private sync(): void {
    this.el.classList.toggle('hidden', !this.open);
    if (this.open) { this.acc = 1; this.update(0); }
  }

  update(dt: number): void {
    if (!this.open) return;
    this.acc += dt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    const v = this.src.view(), rows = this.src.scores();
    this.head.textContent = !v.joined ? 'Free roam — join Class Rush from the menu (Esc) or press R to score.'
      : v.targetId ? `Class Rush round ${v.round} · target ${v.targetTitle} · ${formatCountdown(v.remainingMs)}${v.online ? '' : ' · solo (offline)'}`
        : 'Class Rush — waiting for the next round';
    this.body.replaceChildren(...rows.map((r) => {
      const dot = h('span', { class: 'gp-score-dot' });
      dot.style.background = r.color;
      return h('div', { class: `gp-score-row${r.me ? ' me' : ''}`, 'data-id': r.id },
        h('span', { class: 'gp-score-rank' }, String(r.rank)), dot,
        h('span', { class: 'gp-score-name' }, r.me && r.name !== 'You' ? `${r.name} (you)` : r.name),
        h('span', { class: 'gp-score-where' }, r.where),
        h('span', { class: 'gp-score-pts' }, String(r.score)));
    }));
    this.foot.textContent = `${rows.length} player${rows.length === 1 ? '' : 's'} · first to the target classroom wins 100, later arrivals 25`;
  }
}
