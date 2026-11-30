// Class Rush banner: only visible while the player has joined the mode.
// Shows the target (building + room), floor / capacity, the countdown and the score.

import type { RushView } from '../game/rushMode.ts';
import { formatCountdown } from '../game/rush.ts';
import { h, setText } from './dom.ts';

export class RushBanner {
  readonly el: HTMLElement;
  private tag = h('span', { class: 'gp-rush-tag' });
  private target = h('span', { class: 'gp-rush-target', id: 'rush-target' });
  private sub = h('span', { class: 'gp-rush-sub' });
  private clock = h('span', { class: 'gp-rush-clock', id: 'rush-clock' });
  private score = h('span', { class: 'gp-rush-score', id: 'rush-score' });
  private acc = 1;
  private shown = false;

  constructor(private view: () => RushView) {
    this.el = h('div', { class: 'gp-rush hidden', id: 'rush-banner' },
      h('div', { class: 'gp-rush-main' }, this.tag, this.target, this.clock, this.score),
      this.sub);
  }

  get visible(): boolean { return this.shown; }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    const v = this.view();
    const show = v.joined;
    if (show !== this.shown) { this.shown = show; this.el.classList.toggle('hidden', !show); }
    if (!show) return;
    setText(this.tag, `CLASS RUSH${v.round ? ` · R${v.round}` : ''}${v.online ? '' : ' · solo'}`);
    setText(this.score, `${v.myScore} pts`);
    if (!v.targetId) {
      setText(this.target, 'Waiting for the next round…'); setText(this.sub, ''); setText(this.clock, '');
      this.el.classList.remove('urgent', 'done');
      return;
    }
    setText(this.clock, formatCountdown(v.remainingMs));
    if (v.phase === 'intermission') {
      setText(this.target, v.claimed ? `You made it to ${v.targetTitle}!` : `${v.lastWinner ?? 'Somebody'} won — ${v.targetTitle}`);
      setText(this.sub, v.claimed ? 'Next round starts when the clock runs out' : 'Still worth late points until the next round starts');
    } else {
      setText(this.target, v.targetTitle);
      setText(this.sub, v.inTarget && !v.claimed ? 'You are in the room — claiming…' : v.targetSub);
    }
    this.el.classList.toggle('urgent', v.phase === 'active' && v.remainingMs < 20000);
    this.el.classList.toggle('done', v.claimed);
  }
}
