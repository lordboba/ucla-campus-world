// IntroDirector: the pure state machine of the first-minute "learn by doing" intro.
// It never blocks anything: the game keeps running, the director only watches events, advances on
// success (after a short celebration) or on a time-out, and can be skipped at any moment.

import { INTRO_STEPS, type IntroStepId } from './glyphs.ts';

export type IntroEvent =
  | { type: 'looked'; radians: number }        // camera turned by this much (any sign)
  | { type: 'moved'; metres: number }          // walked this far on the ground
  | { type: 'sprinted'; seconds: number }      // time spent sprinting
  | { type: 'jumped' }
  | { type: 'grappleAttached' }
  | { type: 'swingReleased' }
  | { type: 'mapOpened' }
  | { type: 'interacted' };                    // the player went off to do something (door, bus, plaque): bow out

export type IntroPhase = 'idle' | 'step' | 'celebrate' | 'card' | 'done';
export type DoneReason = 'explore' | 'suggestion' | 'skipped' | 'interrupted' | 'card-timeout';
export type StepOutcome = 'success' | 'timeout' | 'early';

export type IntroSignal =
  | { type: 'step'; step: IntroStepId; index: number; total: number }
  | { type: 'sub'; step: 'swing'; sub: 'attached' }
  | { type: 'complete'; step: IntroStepId; how: StepOutcome }
  | { type: 'card' }
  | { type: 'done'; reason: DoneReason; choice?: string };

export interface DirectorOptions {
  /** Seconds before a step advances by itself. */
  timeouts?: Partial<Record<IntroStepId, number>>;
  /** What counts as "did it". */
  goals?: { lookRadians?: number; walkMetres?: number; sprintSeconds?: number };
  /** Pause between a success and the next prompt (the celebration). */
  celebrateS?: number;
  /** The "What next?" card closes itself after this long (0 = stays until dismissed). */
  cardTimeoutS?: number;
  /** Steps that are never asked for (e.g. 'swing' when the game has no traversal): passed over like an 'early' success. */
  skipSteps?: readonly IntroStepId[];
}

/** Finite and positive, else 0. */
function amount(v: number): number { return v > 0 && v < Infinity ? v : 0; }

export const DEFAULT_TIMEOUTS: Record<IntroStepId, number> = { look: 7, walk: 8, sprint: 8, jump: 7, swing: 10, map: 8 };

export class IntroDirector {
  phase: IntroPhase = 'idle';
  /** Index into INTRO_STEPS of the current step (-1 before start, length once past the last). */
  index = -1;
  /** Seconds spent in the current step / card. */
  stepTime = 0;
  /** True while the grapple line is attached. */
  attached = false;
  readonly outcomes: Partial<Record<IntroStepId, StepOutcome>> = {};
  doneReason: DoneReason | null = null;

  private readonly timeouts: Record<IntroStepId, number>;
  private readonly lookGoal: number; private readonly walkGoal: number; private readonly sprintGoal: number;
  private readonly celebrateS: number; private readonly cardTimeoutS: number;
  private look = 0; private walk = 0; private sprint = 0; private jumped = false; private swung = false; private map = false;
  private celebrateLeft = 0;
  private readonly skipSteps: ReadonlySet<IntroStepId>;
  /** Bumped by every start(): lets a signal emitter notice that a listener restarted the intro. */
  private run = 0;
  private readonly listeners = new Set<(s: IntroSignal) => void>();

  constructor(o: DirectorOptions = {}) {
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...o.timeouts };
    this.lookGoal = o.goals?.lookRadians ?? 1.2; this.walkGoal = o.goals?.walkMetres ?? 4; this.sprintGoal = o.goals?.sprintSeconds ?? 1.2;
    this.celebrateS = o.celebrateS ?? 0.9; this.cardTimeoutS = o.cardTimeoutS ?? 45;
    this.skipSteps = new Set(o.skipSteps ?? []);
  }

  onSignal(fn: (s: IntroSignal) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit(s: IntroSignal): void { for (const l of this.listeners) l(s); }

  get step(): IntroStepId | null { return this.phase === 'step' || this.phase === 'celebrate' ? INTRO_STEPS[this.index] ?? null : null; }
  get active(): boolean { return this.phase !== 'idle' && this.phase !== 'done'; }
  /** 0..1 progress of the current step's goal. */
  get progress(): number { const s = this.step; return s ? this.progressOf(s) : 0; }
  /** 0..1 share of the current step's time-out that has elapsed. */
  get timeShare(): number { const s = this.step; return s && this.phase === 'step' ? Math.min(1, this.stepTime / this.timeouts[s]) : 0; }

  /** (Re)start from the first step. */
  start(): void {
    this.look = this.walk = this.sprint = 0; this.jumped = this.swung = this.map = false; this.attached = false;
    for (const k of INTRO_STEPS) delete this.outcomes[k];
    this.doneReason = null; this.index = -1; this.run++;
    this.phase = 'step';
    this.advance();
  }

  /** Skip the rest (any phase). No card: the player asked to be left alone. */
  skip(): void { if (this.active) this.finish('skipped'); }
  /** "Just explore" on the card. */
  closeCard(): void { if (this.phase === 'card') this.finish('explore'); }
  /** One of the suggestions on the card was picked. */
  choose(id: string): void { if (this.phase === 'card') this.finish('suggestion', id); }

  feed(ev: IntroEvent): void {
    if (this.phase !== 'step' && this.phase !== 'celebrate') return;
    switch (ev.type) {
      // amounts are sanitised: one NaN delta (first frame, tab switch) must not poison the step for good
      case 'looked': this.look += amount(Math.abs(ev.radians)); break;
      case 'moved': this.walk += amount(ev.metres); break;
      case 'sprinted': this.sprint += amount(ev.seconds); break;
      case 'jumped': this.jumped = true; break;
      case 'grappleAttached':
        this.attached = true;
        if (this.phase === 'step' && this.step === 'swing') {
          // give the player time to enjoy the arc before the time-out can fire
          this.stepTime = Math.min(this.stepTime, this.timeouts.swing - 4);
          this.emit({ type: 'sub', step: 'swing', sub: 'attached' });
        }
        break;
      case 'swingReleased':
        if (this.attached) this.swung = true;
        this.attached = false;
        break;
      case 'mapOpened': this.map = true; break;
      case 'interacted': this.finish('interrupted'); return;
    }
    if (this.phase === 'step') {
      const s = INTRO_STEPS[this.index];
      if (this.progressOf(s) >= 1) {
        this.outcomes[s] = 'success';
        this.phase = 'celebrate'; this.celebrateLeft = this.celebrateS;
        this.emit({ type: 'complete', step: s, how: 'success' });
        // a listener may have skipped / restarted from inside the signal: only advance if nothing changed
        if (this.celebrateS <= 0 && this.phase === 'celebrate' && INTRO_STEPS[this.index] === s) this.advance();
      }
    }
  }

  update(dtRaw: number): void {
    const dt = amount(dtRaw);
    if (this.phase === 'step') {
      this.stepTime += dt;
      const s = INTRO_STEPS[this.index];
      if (this.stepTime >= this.timeouts[s]) {
        this.outcomes[s] = 'timeout';
        const run = this.run;
        this.emit({ type: 'complete', step: s, how: 'timeout' });
        if (this.phase === 'step' && this.run === run && INTRO_STEPS[this.index] === s) this.advance();
      }
    } else if (this.phase === 'celebrate') {
      this.celebrateLeft -= dt;
      if (this.celebrateLeft <= 0) this.advance();
    } else if (this.phase === 'card') {
      this.stepTime += dt;
      if (this.cardTimeoutS > 0 && this.stepTime >= this.cardTimeoutS) this.finish('card-timeout');
    }
  }

  private progressOf(s: IntroStepId): number {
    switch (s) {
      case 'look': return Math.min(1, this.look / this.lookGoal);
      case 'walk': return Math.min(1, this.walk / this.walkGoal);
      case 'sprint': return Math.min(1, this.sprint / this.sprintGoal);
      case 'jump': return this.jumped ? 1 : 0;
      case 'swing': return this.swung ? 1 : this.attached ? 0.5 : 0;
      case 'map': return this.map ? 1 : 0;
    }
  }

  private advance(): void {
    this.index++;
    // things the player already did on their own are not asked for again
    while (this.index < INTRO_STEPS.length && (this.progressOf(INTRO_STEPS[this.index]) >= 1 || this.skipSteps.has(INTRO_STEPS[this.index]))) {
      const s = INTRO_STEPS[this.index];
      this.outcomes[s] = 'early';
      const run = this.run, at = this.index;
      this.emit({ type: 'complete', step: s, how: 'early' });
      if (this.run !== run || this.phase === 'done' || this.index !== at) return;   // skipped / restarted by a listener
      this.index++;
    }
    this.stepTime = 0;
    if (this.index >= INTRO_STEPS.length) { this.phase = 'card'; this.emit({ type: 'card' }); return; }
    this.phase = 'step';
    const s = INTRO_STEPS[this.index];
    this.emit({ type: 'step', step: s, index: this.index, total: INTRO_STEPS.length });
    if (s === 'swing' && this.attached && this.phase === 'step' && INTRO_STEPS[this.index] === 'swing') this.emit({ type: 'sub', step: 'swing', sub: 'attached' });
  }

  private finish(reason: DoneReason, choice?: string): void {
    this.phase = 'done'; this.doneReason = reason; this.attached = false;
    this.emit({ type: 'done', reason, choice });
  }
}
