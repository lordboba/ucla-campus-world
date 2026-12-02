// Dynamic resolution scaling. Pure controller (no DOM / WebGL): frame times in, pixel ratio out.
//
// Frames are aggregated into evaluation windows (default 0.5 s). Once per window the pure step function
// `drsStep` compares the window's frame time with the budget and moves the pixel ratio:
//   * P term: GPU cost is ~proportional to pixel count = ratio^2, so the model step is
//     ratio *= sqrt(target / load); it is damped by `kp`.
//   * I term: persistent error on the same side accumulates and strengthens the step, so a slow
//     drift just outside the dead band is still corrected.
//   * Hysteresis: decreases (load > highLoad) are prompt (one window, two for a mild overload);
//     increases need `upHoldWindows` consecutive calm windows and aim at `targetLoad`, well below
//     highLoad, so a model step in one direction cannot by itself trigger the opposite step.
//   * Vsync: frame times come from requestAnimationFrame, which never reports less than one display
//     refresh. A 60 Hz display with a 16.6 ms budget therefore always shows load ~1.0 however idle the
//     GPU is. In that "on time" band (lowLoad..calmLoad) the controller probes one quantum upwards
//     after a longer calm period instead of using the model (probe steps grow while probes hold).
//   * Anti-oscillation back-off: if an increase is followed by a decrease shortly after (the cost model
//     was wrong, e.g. a fill-rate cliff, or a probe failed), the ratio it fell back to becomes a ceiling
//     for `ceilingWindows`, and that time doubles on every repeat (30 s, 1 min, 2 min, ... 16 min).
//   * Spikes: the slowest frame of each window is discarded and frames longer than `ignoreAboveMs`
//     (tab switch, GC pause, shader compile) are ignored unless several come in a row.
//   * Sustained failure at minimum resolution raises `suggestDowngrade` once (latched until reset).
//   * Slow displays (48 / 50 Hz panels, battery-saver refresh rates): the frame time can never go below the
//     refresh interval, so a 16.6 ms budget would pin the ratio at the minimum for nothing. When the load at
//     minimum ratio sits steadily in (highLoad, failLoad] for `relaxWindows`, the effective budget is relaxed
//     to that frame time (`budgetScale`) and the normal probing brings the ratio back up for as long as it
//     costs nothing. The relaxation is dropped as soon as frames meet the real budget again.

export interface DrsConfig {
  /** Frame-time budget in ms (16.6 for laptop/desktop, 33.3 for phone). */
  budgetMs: number;
  minRatio: number;
  maxRatio: number;
  /** Evaluation window length in ms. */
  windowMs: number;
  /** Load (= frame time / budget) the controller steers to. Must lie inside (lowLoad, highLoad). */
  targetLoad: number;
  /** Below lowLoad the headroom is measurable and the ratio rises by the cost model. */
  lowLoad: number;
  /** Up to calmLoad frames are "on time" (vsync-locked at the budget): slow one-quantum probing upwards. */
  calmLoad: number;
  /** Above highLoad the ratio drops. Between calmLoad and highLoad nothing happens (dead band). */
  highLoad: number;
  /** Probing needs upHoldWindows * probeHoldFactor calm windows. */
  probeHoldFactor: number;
  /** Load above which a single window triggers a decrease (below it two consecutive windows are needed). */
  urgentLoad: number;
  /** Proportional / integral gains (on the log-ratio model step). */
  kp: number;
  ki: number;
  /** Largest multiplicative change per window. */
  maxStepDown: number; // e.g. 0.7
  maxStepUp: number;   // e.g. 1.12
  /** Pixel ratios are quantised to this step so render targets are not reallocated for tiny changes. */
  quantum: number;
  /** Consecutive calm windows required before an increase. */
  upHoldWindows: number;
  /** An increase followed by a decrease within this many windows counts as an oscillation. */
  oscillationWindows: number;
  /** Windows the ratio below a failed increase stays the ceiling; doubles per repeat up to x maxBackoff. */
  ceilingWindows: number;
  maxBackoff: number;
  /** Windows to skip after start / reset (shader compiles, asset loading). */
  warmupWindows: number;
  /** Windows to skip after each ratio change (render-target reallocation hitch). */
  settleWindows: number;
  /** Load considered "failing" at minimum ratio, and how many such windows before suggesting a downgrade. */
  failLoad: number;
  failWindows: number;
  /** Isolated frames longer than this are ignored entirely (three or more in a row are counted). */
  ignoreAboveMs: number;
  /** Steady windows at minimum ratio with load in (highLoad, failLoad] before the budget is relaxed (0 = never). */
  relaxWindows: number;
}

export const DRS_DEFAULTS: Omit<DrsConfig, 'budgetMs' | 'minRatio' | 'maxRatio'> = {
  windowMs: 500, targetLoad: 0.84, lowLoad: 0.7, calmLoad: 1.03, highLoad: 1.08, probeHoldFactor: 3, urgentLoad: 1.25,
  kp: 0.9, ki: 0.25, maxStepDown: 0.7, maxStepUp: 1.12, quantum: 0.05,
  upHoldWindows: 4, oscillationWindows: 12, ceilingWindows: 60, maxBackoff: 32,
  warmupWindows: 2, settleWindows: 1, failLoad: 1.3, failWindows: 10, ignoreAboveMs: 250, relaxWindows: 16,
};

export function makeDrsConfig(budgetMs: number, minRatio: number, maxRatio: number, overrides: Partial<DrsConfig> = {}): DrsConfig {
  // degenerate inputs (NaN / 0 / negative from a hand-built settings object) must not poison the controller
  const fin = (v: number, fallback: number): number => (Number.isFinite(v) && v > 0 ? v : fallback);
  const hi0 = fin(maxRatio, 1), lo0 = fin(minRatio, hi0);
  const lo = Math.max(0.1, Math.min(lo0, hi0));
  const cfg: DrsConfig = { ...DRS_DEFAULTS, budgetMs: fin(budgetMs, 1000 / 60), minRatio: lo, maxRatio: Math.max(lo, hi0) };
  for (const k of Object.keys(overrides) as (keyof DrsConfig)[]) {
    const v = overrides[k];
    if (typeof v === 'number' && Number.isFinite(v)) cfg[k] = v;
  }
  cfg.budgetMs = fin(cfg.budgetMs, 1000 / 60);
  cfg.quantum = fin(cfg.quantum, DRS_DEFAULTS.quantum);
  cfg.windowMs = fin(cfg.windowMs, DRS_DEFAULTS.windowMs);
  cfg.minRatio = Math.max(0.1, fin(cfg.minRatio, lo));
  cfg.maxRatio = Math.max(cfg.minRatio, fin(cfg.maxRatio, cfg.minRatio));
  return cfg;
}

export interface DrsState {
  ratio: number;
  /** Integral of the log-load error while continuously outside the dead band on one side. */
  integral: number;
  /** Consecutive windows above highLoad / below lowLoad. */
  overWindows: number;
  calmWindows: number;
  /** Ratio before the last increase (restored when that increase fails). */
  lastGood: number;
  /** Multiplier of the ceiling time for the next failed increase (1, 2, 4, ...). */
  backoff: number;
  /** Windows since the last increase (large when none). */
  sinceIncrease: number;
  /** Temporary upper bound after a failed increase (Infinity = none) and windows until it expires. */
  ceiling: number;
  ceilingLeft: number;
  /** Probes that held since the last decrease (grows the probe step). */
  probeStreak: number;
  /** Windows still to skip (warm-up / settle). */
  skip: number;
  /** Consecutive failing windows at minimum ratio. */
  failCount: number;
  /** Latched: sustained failure at minimum resolution. */
  suggestDowngrade: boolean;
  /** Counters for diagnostics / tests. */
  increases: number;
  decreases: number;
  windows: number;
  /** Load of the last evaluated window (against the real budget). */
  lastLoad: number;
  /** Effective budget = budgetMs * budgetScale (>1 while relaxed for a slow display; see header). */
  budgetScale: number;
  /** Steady "slightly over budget at minimum ratio" windows and the load range seen in them. */
  stuckWindows: number;
  stuckMin: number;
  stuckMax: number;
}

export function initialDrsState(cfg: DrsConfig, ratio: number = cfg.maxRatio): DrsState {
  return {
    ratio: clamp(ratio, cfg.minRatio, cfg.maxRatio), integral: 0, overWindows: 0, calmWindows: 0,
    backoff: 1, lastGood: 0, sinceIncrease: 1e9, ceiling: Infinity, ceilingLeft: 0, probeStreak: 0,
    skip: cfg.warmupWindows, failCount: 0, suggestDowngrade: false, increases: 0, decreases: 0, windows: 0, lastLoad: 0,
    budgetScale: 1, stuckWindows: 0, stuckMin: Infinity, stuckMax: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }

function snap(v: number): number { return Math.round(v * 1e6) / 1e6; }

function quantizeDown(ratio: number, cfg: DrsConfig): number {
  // floor to the quantum grid (epsilon so 0.75 does not become 0.7 through float error)
  return snap(Math.floor(ratio / cfg.quantum + 1e-6) * cfg.quantum);
}

/**
 * Pure step: evaluate one window. `windowMs` is the representative frame time of the window (mean without
 * its slowest frame). Returns a NEW state; `prev` is not modified.
 */
export function drsStep(prev: DrsState, windowMs: number, cfg: DrsConfig): DrsState {
  const s: DrsState = { ...prev };
  s.windows++;
  if (!(windowMs > 0) || !Number.isFinite(windowMs)) return s;
  const realLoad = windowMs / cfg.budgetMs;
  if (!(realLoad > 0) || !Number.isFinite(realLoad)) return s;
  s.lastLoad = realLoad;
  if (s.skip > 0) { s.skip--; return s; }
  // frames meet the real budget again: drop a slow-display relaxation
  if (s.budgetScale > 1 && realLoad <= cfg.calmLoad) s.budgetScale = 1;
  const load = realLoad / s.budgetScale;
  if (s.sinceIncrease < 1e9) s.sinceIncrease++;
  if (s.ceilingLeft > 0 && --s.ceilingLeft === 0) s.ceiling = Infinity;

  const atMin = s.ratio <= cfg.minRatio + 1e-6;
  // sustained failure at minimum resolution -> suggest a lower preset (decays twice as fast as it builds)
  if (atMin && realLoad > cfg.failLoad) {
    if (++s.failCount >= cfg.failWindows) s.suggestDowngrade = true;
  } else if (s.failCount > 0) s.failCount = Math.max(0, s.failCount - 2);

  if (load > cfg.highLoad) {
    s.calmWindows = 0;
    s.overWindows++;
    s.integral = s.integral > 0 ? s.integral + Math.log(load / cfg.targetLoad) : Math.log(load / cfg.targetLoad);
    if (atMin) {
      // steadily a little over budget although resolution is at its minimum: lower resolution does not help
      // (slow display / CPU bound) -> relax the budget to what is achievable and let probing raise the ratio
      if (cfg.relaxWindows > 0 && cfg.maxRatio > cfg.minRatio + 1e-6 && realLoad <= cfg.failLoad) {
        s.stuckWindows++;
        if (realLoad < s.stuckMin) s.stuckMin = realLoad;
        if (realLoad > s.stuckMax) s.stuckMax = realLoad;
        if (s.stuckMax - s.stuckMin > 0.06) { s.stuckWindows = 1; s.stuckMin = realLoad; s.stuckMax = realLoad; }
        if (s.stuckWindows >= cfg.relaxWindows) {
          s.budgetScale = (s.stuckMin + s.stuckMax) / 2;
          s.stuckWindows = 0; s.stuckMin = Infinity; s.stuckMax = 0;
          s.integral = 0; s.overWindows = 0; s.failCount = 0;
        }
      } else { s.stuckWindows = 0; s.stuckMin = Infinity; s.stuckMax = 0; }
      return s;
    }
    if (load < cfg.urgentLoad && s.overWindows < 2) return s; // mild overload: wait for confirmation
    const err = Math.log(load / cfg.targetLoad);
    const stepLog = -0.5 * (cfg.kp * err + cfg.ki * (s.integral - err));
    const factor = clamp(Math.exp(stepLog), cfg.maxStepDown, 1);
    let next = quantizeDown(s.ratio * factor, cfg);
    if (next >= s.ratio - 1e-6) next = s.ratio - cfg.quantum; // always at least one quantum
    const failedIncrease = s.sinceIncrease <= cfg.oscillationWindows;
    // a failed increase is simply undone (the previous ratio was fine); vsync makes the measured overload
    // look far bigger than it is, so the model step would overshoot here
    if (failedIncrease && s.lastGood < s.ratio - 1e-6) next = s.lastGood;
    next = snap(clamp(next, cfg.minRatio, cfg.maxRatio));
    if (failedIncrease) {
      // the last increase did not hold: forbid going above the new ratio for a while; every repeat
      // doubles that time
      s.ceiling = next;
      s.ceilingLeft = cfg.ceilingWindows * s.backoff;
      s.backoff = Math.min(cfg.maxBackoff, s.backoff * 2);
    }
    s.sinceIncrease = 1e9;
    s.probeStreak = 0;
    s.ratio = next;
    s.decreases++;
    s.overWindows = 0;
    s.skip = cfg.settleWindows;
    return s;
  }

  s.overWindows = 0;
  if (s.stuckWindows > 0) { s.stuckWindows = 0; s.stuckMin = Infinity; s.stuckMax = 0; }
  // an increase that held resets the back-off
  if (s.sinceIncrease > cfg.oscillationWindows * 2 && s.sinceIncrease < 1e9) {
    s.backoff = 1;
    s.sinceIncrease = 1e9;
  }
  const cap = Math.min(cfg.maxRatio, s.ceiling);

  if (load < cfg.lowLoad) {
    // measured headroom (uncapped / high-refresh display, or a budget of several vsync intervals)
    s.calmWindows++;
    s.integral = s.integral < 0 ? s.integral + Math.log(load / cfg.targetLoad) : Math.log(load / cfg.targetLoad);
    if (s.ratio >= cap - 1e-6 || s.calmWindows < cfg.upHoldWindows) return s;
    const err = Math.log(load / cfg.targetLoad); // negative
    const stepLog = -0.5 * (cfg.kp * err + (cfg.ki * (s.integral - err)) / s.calmWindows);
    // never predict past the target: the model step itself is the upper bound
    const modelFactor = Math.sqrt(cfg.targetLoad / load);
    const factor = clamp(Math.exp(stepLog), 1, Math.min(cfg.maxStepUp, modelFactor));
    let next = quantizeDown(s.ratio * factor, cfg);
    if (next <= s.ratio + 1e-6) {
      // step smaller than a quantum: take one quantum only if the model says it still fits the target
      const one = s.ratio + cfg.quantum;
      if (one / s.ratio > modelFactor + 1e-6) return s;
      next = one;
    }
    return increaseTo(s, clamp(next, cfg.minRatio, cap), cfg);
  }

  if (load <= cfg.calmLoad) {
    // vsync-locked at the budget: frames are on time but the headroom is invisible (requestAnimationFrame
    // never reports less than one refresh interval). Probe one quantum up after a longer calm period; a
    // failed probe triggers the back-off above, so probing gets exponentially rarer.
    s.calmWindows++;
    s.integral = 0;
    if (s.ratio >= cap - 1e-6 || s.calmWindows < cfg.upHoldWindows * cfg.probeHoldFactor) return s;
    // each probe that held lets the next one be a quantum larger (bounded by maxStepUp)
    const stepped = Math.min(s.ratio + cfg.quantum * (1 + s.probeStreak), quantizeDown(s.ratio * cfg.maxStepUp, cfg));
    const before = s.ratio;
    increaseTo(s, clamp(Math.max(stepped, s.ratio + cfg.quantum), cfg.minRatio, cap), cfg);
    if (s.ratio !== before) s.probeStreak++;
    return s;
  }

  // dead band between "on time" and "overloaded": occasional dropped frames, leave it alone
  s.calmWindows = 0;
  s.integral = 0;
  return s;
}

function increaseTo(s: DrsState, next: number, cfg: DrsConfig): DrsState {
  next = snap(next);
  if (next <= s.ratio + 1e-6) return s;
  s.lastGood = s.ratio;
  s.ratio = next;
  s.increases++;
  s.sinceIncrease = 0;
  s.calmWindows = 0;
  s.skip = cfg.settleWindows;
  return s;
}

/** DynamicResolution.save(): the controller's state in one scene, for resume() when that scene is shown again. */
export interface DrsSnapshot { readonly cfg: DrsConfig; readonly state: Readonly<DrsState>; }

export interface DynamicResolutionCallbacks {
  /** The pixel ratio changed; apply it (renderer + composer) and re-run the resize path. */
  onRatio?: (ratio: number) => void;
  /** Sustained failure at minimum resolution. Fired once per `reset()`; integrator shows a toast. */
  onSuggestDowngrade?: () => void;
}

/** Stateful wrapper: feed it every frame's duration. No allocations except one small state object per window. */
export class DynamicResolution {
  state: DrsState;
  enabled = true;
  private cfg: DrsConfig;
  private accMs = 0;
  private accFrames = 0;
  private accMax = 0;
  private suggested = false;
  private longStreak = 0;

  constructor(cfg: DrsConfig, private callbacks: DynamicResolutionCallbacks = {}, startRatio?: number) {
    this.cfg = cfg;
    this.state = initialDrsState(cfg, startRatio);
  }

  get ratio(): number { return this.state.ratio; }
  get config(): DrsConfig { return this.cfg; }

  /** New bounds / budget (preset switch, devicePixelRatio change). Keeps the ratio when still in range. */
  configure(cfg: DrsConfig, startRatio?: number): void {
    const before = this.state.ratio;
    this.cfg = cfg;
    this.state = initialDrsState(cfg, startRatio ?? before);
    this.accMs = 0; this.accFrames = 0; this.accMax = 0; this.suggested = false; this.longStreak = 0;
    if (this.state.ratio !== before) this.callbacks.onRatio?.(this.state.ratio);
  }

  /** Forget history (scene switch, returning from a hidden tab). Re-arms the downgrade suggestion. */
  reset(): void { this.configure(this.cfg, this.state.ratio); }

  /** What the controller has learned in the scene being shown; give it to resume() when that scene comes back. */
  save(): DrsSnapshot { return { cfg: this.cfg, state: { ...this.state } }; }

  /**
   * Back to a scene shown before: the ratio it had settled on there, plus what it learned (a failed increase's
   * ceiling, the probe back-off, a slow display's relaxed budget). Like reset() it forgets the frame history,
   * warms up again and re-arms the downgrade suggestion. A snapshot taken under other bounds or another budget
   * (a preset switch since) only gives the ratio, clamped to the current bounds.
   */
  resume(snap: DrsSnapshot): void {
    this.configure(this.cfg, snap.state.ratio);
    const c = snap.cfg;
    if (c.minRatio !== this.cfg.minRatio || c.maxRatio !== this.cfg.maxRatio || c.budgetMs !== this.cfg.budgetMs) return;
    const s = snap.state;
    this.state = {
      ...this.state, lastGood: s.lastGood, backoff: s.backoff, sinceIncrease: s.sinceIncrease,
      ceiling: s.ceiling, ceilingLeft: s.ceilingLeft, probeStreak: s.probeStreak, budgetScale: s.budgetScale,
    };
  }

  /** Call once per rendered frame with its duration in ms. Returns the (possibly new) pixel ratio. */
  update(frameMs: number): number {
    if (!this.enabled || !(frameMs > 0) || !Number.isFinite(frameMs)) return this.state.ratio;
    if (frameMs > this.cfg.ignoreAboveMs) {
      // an isolated hitch (tab switch, GC, shader compile) is ignored; three in a row is the real frame rate
      if (++this.longStreak < 3) return this.state.ratio;
    } else this.longStreak = 0;
    this.accMs += frameMs;
    this.accFrames++;
    if (frameMs > this.accMax) this.accMax = frameMs;
    if (this.accMs < this.cfg.windowMs || this.accFrames < 3) return this.state.ratio;
    // mean without the slowest frame (spike rejection)
    const rep = (this.accMs - this.accMax) / (this.accFrames - 1);
    this.accMs = 0; this.accFrames = 0; this.accMax = 0;
    const before = this.state.ratio;
    this.state = drsStep(this.state, rep, this.cfg);
    if (this.state.ratio !== before) this.callbacks.onRatio?.(this.state.ratio);
    if (this.state.suggestDowngrade && !this.suggested) {
      this.suggested = true;
      this.callbacks.onSuggestDowngrade?.();
    }
    return this.state.ratio;
  }
}
