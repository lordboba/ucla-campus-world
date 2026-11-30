// requestAnimationFrame main loop with clamped delta time and a smoothed FPS counter.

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

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    this.frames++; this.acc += rawDt;
    if (this.acc >= 0.5) { this.fps = this.frames / this.acc; this.frames = 0; this.acc = 0; }
    // Clamp so a background tab or a hitch never produces a huge simulation step.
    const t0 = performance.now();
    // (0.25 s: down to 4 fps the simulation keeps real-time speed — movement is collision sub-stepped, see
    // player/controller.ts — instead of going into slow motion on weak GPUs / software rendering.)
    this.tick(Math.min(rawDt, 0.25), now);
    this.frameMs = performance.now() - t0;
  };
}
