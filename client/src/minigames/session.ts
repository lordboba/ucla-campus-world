// MinigameSession: the common flow around any minigame - rules card -> 3-2-1 -> play -> results screen
// (score, medal, personal best, leaderboard snippet, retry / leave) - plus personal bests, cosmetic rewards
// and the optional online board. One session = one activity; "Play again" builds a fresh round.
import type * as THREE from 'three';
import { getActivity, type ActivityId, type Medal, type MedalTimes, type MiniBoardEntry, type MiniResult } from '../../../shared/minigames.ts';
import type { BaseMinigame } from './base.ts';
import { resultsModel, type ResultsModel } from './hudModels.ts';
import type { MinigameHost, MiniInput } from './host.ts';
import { MiniProgress } from './storage.ts';

export type SessionState = 'intro' | 'countdown' | 'playing' | 'results' | 'closed';

export interface SessionOptions {
  host: MinigameHost;
  /** Scene (or any Object3D) the minigame's group is added to. */
  scene: THREE.Object3D;
  activity: ActivityId;
  /** Builds one round. `onLeave` must be passed through to the minigame's options. */
  create(seed: number, onLeave: () => void): BaseMinigame;
  seed?: number;
  /** 'new' (default) reseeds every round; 'same' keeps the seed (daily hunts, shared dash courses). */
  reseed?: 'new' | 'same';
  /** Skip the rules card / the countdown (scripts, quick restarts). */
  skipIntro?: boolean;
  countdown?: boolean;
  /** Extra line on the rules card (e.g. the course name). */
  meta?: string;
  /** For time games: the medal times of the course this round is on. */
  medalTimes?(game: BaseMinigame): MedalTimes | undefined;
  /** For point games whose thresholds depend on the round (the hunt). */
  medalPoints?(game: BaseMinigame): { gold: number; silver: number; bronze: number } | undefined;
  progress?: MiniProgress;
}

const COUNT_STEP = 0.7;

export class MinigameSession {
  state: SessionState = 'intro';
  game: BaseMinigame;
  /** Result of the last finished round. */
  lastResult: MiniResult | null = null;
  /** What the results screen is showing (for tests / scripts). */
  lastModel: ResultsModel | null = null;
  readonly progress: MiniProgress;
  private readonly o: SessionOptions;
  private seed: number;
  private countT = 0;
  private countN = 0;
  private resultDelay = 0;
  private botSkill: number | null = null;
  private round = 0;

  constructor(o: SessionOptions) {
    this.o = o;
    this.seed = (o.seed ?? (Date.now() ^ 0x9e3779b1)) >>> 0;
    this.progress = o.progress ?? new MiniProgress(o.host.storage ?? null);
    this.game = this.build();
    if (o.skipIntro) this.begin(); else this.showIntro();
  }

  private build(): BaseMinigame {
    const game = this.o.create(this.seed, () => this.leave());
    this.o.scene.add(game.group);
    if (this.botSkill !== null) game.autoplay(this.botSkill);
    return game;
  }

  private showIntro(): void {
    const info = getActivity(this.o.activity);
    const best = this.progress.bestMedal(info.id);
    const meta = [this.o.meta, `About ${info.estMinutes[0]}-${info.estMinutes[1]} min`, info.players === 'solo' ? 'Solo' : 'Solo, with ghosts', best ? `Best medal: ${best}` : 'Cosmetic rewards only'].filter(Boolean).join('  ·  ');
    this.state = 'intro';
    this.o.host.sfx('ui-open');
    this.game.ui.showIntro({ kicker: info.where.label, title: info.title, blurb: info.blurb, rules: info.rules, meta, onStart: () => this.begin(), onLeave: () => this.leave() });
  }

  /** Leaves the rules card: countdown, then play. */
  begin(): void {
    if (this.state !== 'intro') return;
    this.game.prepare();
    if (this.o.countdown === false) { this.state = 'playing'; this.game.start(); return; }
    this.state = 'countdown'; this.countT = 0; this.countN = 3;
    this.game.ui.count('3');
    this.o.host.sfx('countdown');
  }

  update(dt: number): void {
    if (this.state === 'closed') return;
    if (this.state === 'countdown') {
      this.countT += dt;
      if (this.countT >= COUNT_STEP) {
        this.countT -= COUNT_STEP; this.countN--;
        if (this.countN > 0) { this.game.ui.count(String(this.countN)); this.o.host.sfx('countdown', { pitch: 1 + (3 - this.countN) * 0.1 }); }
        else { this.game.ui.count(''); this.o.host.sfx('go'); this.state = 'playing'; this.game.start(); }
      }
    }
    this.game.update(dt);
    if (this.state === 'playing' && this.game.result) {
      // let the last banner / confetti breathe before the card comes up
      if (this.resultDelay === 0) this.resultDelay = this.botSkill !== null ? 0.3 : 1.4;
      this.resultDelay -= dt;
      if (this.resultDelay <= 0) { this.resultDelay = 0; this.finish(this.game.result); }
    }
  }

  private finish(result: MiniResult): void {
    const host = this.o.host, info = getActivity(result.activityId);
    this.state = 'results';
    this.lastResult = result;
    this.round++;
    let previous: number | null = this.progress.bestScore(result.boardId);
    let rewards: string[] = [];
    if (result.completed) {
      previous = this.progress.record(result.boardId, result.scoreKind, result.score).previous;
      rewards = this.progress.earn(info.id, result.medal, info.rewards);
      for (const id of rewards) host.reward(id);
      const medal: Medal | null = result.medal;
      if (medal === 'gold') host.sfx('medal-gold'); else if (medal === 'silver') host.sfx('medal-silver'); else if (medal === 'bronze') host.sfx('medal-bronze');
    }
    const base = { result, previousBest: previous, me: host.playerName ?? 'You', newRewards: rewards, medalTimes: this.o.medalTimes?.(this.game), medalPoints: this.o.medalPoints?.(this.game) };
    const model = resultsModel(base);
    if (model.newBest && previous !== null) host.sfx('personal-best');
    this.lastModel = model;
    const game = this.game, round = this.round;
    game.ui.showResults(model, () => this.retry(), () => this.leave());
    // online board: submit, then show the top of the board when it arrives (the card is already usable)
    const lb = host.leaderboard;
    if (lb) {
      const refresh = (): void => {
        void lb.top(result.boardId, 10).then((entries: MiniBoardEntry[]) => {
          if (this.state !== 'results' || this.game !== game || this.round !== round) return;
          this.lastModel = resultsModel({ ...base, board: entries });
          game.ui.fillBoard(this.lastModel);
        }).catch(() => { /* offline: the card simply has no board */ });
      };
      // a round without a single point is not sent (and so never shown with a rank)
      const sent = result.completed && (result.scoreKind === 'time' || result.score > 0) ? lb.submit(result) : undefined;
      if (sent) void sent.then(refresh, refresh); else refresh();
    }
  }

  /** "Play again": a fresh round (new seed unless reseed is 'same'). */
  retry(): void {
    if (this.state === 'closed') return;
    this.game.dispose();
    if (this.o.reseed !== 'same') this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    this.game = this.build();
    this.state = 'intro';
    this.begin();
  }

  /** Leave at any time. The host gets the finished result, or the abandoned one (completed = false). */
  leave(): void {
    if (this.state === 'closed') return;
    const result = this.state === 'results' ? this.lastResult : this.state === 'playing' ? this.game.abandon() : null;
    this.o.host.sfx('ui-close');
    this.dispose();
    this.o.host.onExit(result);
  }

  handleInput(input: MiniInput): void {
    if (this.state === 'closed') return;
    if (input.type === 'key' && input.phase === 'down' && !input.repeat) {
      if (input.code === 'Escape') { this.leave(); return; }
      if ((this.state === 'intro' || this.state === 'results') && (input.code === 'Enter' || input.code === 'Space')) { this.game.ui.pressCard('primary'); return; }
    }
    if (this.state === 'playing') this.game.handleInput(input);
  }

  /** Lets the built-in bot play this and the following rounds (null = hand control back). */
  autoplay(skill: number | null): void { this.botSkill = skill; this.game.autoplay(skill); }

  debug(): Record<string, unknown> {
    return { activity: this.o.activity, state: this.state, seed: this.seed, ...this.game.debug(), result: this.game.result, lastResult: this.lastResult };
  }

  dispose(): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.game.dispose();
  }
}
