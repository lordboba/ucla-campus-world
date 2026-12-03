// requestAnimationFrame main loop with clamped delta time and a smoothed FPS counter.

/** Largest simulation step (s). */
export const MAX_DT = 0.5;

export class MainLoop {
  fps = 0;
  /** Milliseconds spent in the last tick (update + render). */
  frameMs = 0;
  private running = false;
  private last = 0;
  private frames = 0;
  private acc = 0;
  private raf = 0;

  constructor(private tick: (dt: number, now: number) => void) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void { this.running = false; cancelAnimationFrame(this.raf); }

  private simNow = 0;
  /**
   * Film mode (debug/film.ts): stop the rAF loop and advance the game by exactly `dt` seconds, so a slow
   * capture still plays back at real speed. start() resumes real time.
   */
  step(dt: number): void {
    if (this.running) this.stop();
    if (this.simNow === 0) this.simNow = performance.now();
    this.simNow += dt * 1000;
    const t0 = performance.now();
    this.tick(dt, this.simNow);
    this.frameMs = performance.now() - t0;
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    this.frames++; this.acc += rawDt;
    if (this.acc >= 0.5) { this.fps = this.frames / this.acc; this.frames = 0; this.acc = 0; }
    // Clamp so a background tab or a hitch never produces a huge simulation step.
    const t0 = performance.now();
    // (0.5 s: down to 2 fps the simulation keeps real-time speed instead of going into slow motion on weak
    // GPUs / software rendering; movement is collision sub-stepped and gravity is integrated in 50 ms slices,
    // see player/controller.ts.)
    this.tick(Math.min(rawDt, MAX_DT), now);
    this.frameMs = performance.now() - t0;
  };
}

/**
 * Caps how often a frame is drawn while the simulation still ticks every animation frame (the start screen's backdrop
 * while the features register: drawing it at full rate slowed loading by about a quarter on weak GPUs). `due` answers
 * whether this tick draws, and with what dt: the time since the last drawn frame, so time-based passes stay in step.
 */
export class FrameThrottle {
  private last = -Infinity;
  private pending = 0;

  constructor(readonly minIntervalMs: number) {}

  /** This tick's (dt s, now ms): the dt to draw with (all the ticks since the last drawn frame), or null to skip it. */
  due(dt: number, now: number): number | null {
    this.pending += dt;
    // (2 ms slack: rAF timestamps jitter, and a frame due a hair early should not wait a whole extra tick)
    if (now - this.last < this.minIntervalMs - 2) return null;
    this.last = now;
    const out = this.pending;
    this.pending = 0;
    return out;
  }

  /** Forget the last drawn frame: the next tick draws. */
  reset(): void { this.last = -Infinity; this.pending = 0; }
}
