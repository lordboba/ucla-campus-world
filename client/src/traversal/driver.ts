// Fixed-timestep driver around stepTraversal: accumulates frame time, latches button presses that fall
// between ticks and exposes an interpolated render transform. Pure (no three.js / DOM).
import { stepTraversalInto } from './step.ts';
import { copyState, createInput, createState } from './types.ts';
import type { TraversalInput, TraversalState, TraversalWorld } from './types.ts';

export class TraversalDriver {
  /** Latest simulated state (read-only for callers; use teleport() to move). */
  readonly state: TraversalState;
  /** Interpolated transform for rendering this frame. */
  readonly render = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Simulation ticks run by the last update(). */
  ticks = 0;
  private prev: TraversalState;
  private acc = 0;
  private latched = createInput();
  /** Called before every simulation tick with the state and the input about to be used (bots, scripted traces: per tick, so frame-rate independent). */
  inputHook: ((state: TraversalState, input: TraversalInput) => void) | null = null;
  /** The input record of the last tick (after the hook). */
  get lastInput(): TraversalInput { return this.latched; }
  private jumpLatch = false;
  private grappleTap = false;

  constructor(public world: TraversalWorld, readonly fixedDt = 1 / 60, readonly maxTicksPerFrame = 6) {
    this.state = createState();
    this.prev = createState();
  }

  teleport(x: number, y: number, z: number, yaw = this.state.yaw): void {
    const anchorless = createState(x, y, z, yaw);
    anchorless.time = this.state.time;
    anchorless.attachSeq = this.state.attachSeq; anchorless.releaseSeq = this.state.releaseSeq; anchorless.landSeq = this.state.landSeq;
    anchorless.jumpSeq = this.state.jumpSeq; anchorless.impactSeq = this.state.impactSeq;
    copyState(this.state, anchorless); copyState(this.prev, anchorless);
    this.acc = 0; this.syncRender(1);
  }

  /** Shift the player without resetting the motion (an outside system nudged the position: soft zone edge, a push). */
  shift(dx: number, dy: number, dz: number): void {
    const s = this.state, p = this.prev;
    s.x += dx; s.y += dy; s.z += dz; p.x += dx; p.y += dy; p.z += dz;
    this.render.x += dx; this.render.y += dy; this.render.z += dz;
  }

  /** Teleport keeps the event counters; this also keeps them when the whole state is replaced (tests / tools). */
  setYaw(yaw: number): void { this.state.yaw = yaw; this.prev.yaw = yaw; this.render.yaw = yaw; }

  /** Advance by a frame; returns the number of simulation ticks that ran. */
  update(frameDt: number, input: TraversalInput): number {
    if (!(frameDt > 0)) { this.ticks = 0; return 0; }
    this.acc += Math.min(frameDt, this.fixedDt * this.maxTicksPerFrame);
    if (input.jump) this.jumpLatch = true;
    if (input.grapple) this.grappleTap = true;
    let n = 0;
    const l = this.latched;
    while (this.acc >= this.fixedDt) {
      this.acc -= this.fixedDt;
      l.moveX = input.moveX; l.moveY = input.moveY; l.camYaw = input.camYaw; l.camPitch = input.camPitch;
      l.run = input.run; l.reel = input.reel; l.aimX = input.aimX; l.aimY = input.aimY; l.aimZ = input.aimZ;
      // a press that happened between ticks still counts for the first tick
      l.jump = input.jump || (n === 0 && this.jumpLatch);
      l.grapple = input.grapple || (n === 0 && this.grappleTap);
      copyState(this.prev, this.state);
      if (this.inputHook) this.inputHook(this.state, l);
      stepTraversalInto(this.state, this.state, l, this.world, this.fixedDt);
      this.jumpLatch = false; this.grappleTap = false;
      n++;
    }
    this.ticks = n;
    this.syncRender(this.acc / this.fixedDt);
    return n;
  }

  private syncRender(a: number): void {
    const p = this.prev, s = this.state, r = this.render;
    r.x = p.x + (s.x - p.x) * a; r.y = p.y + (s.y - p.y) * a; r.z = p.z + (s.z - p.z) * a;
    let d = (s.yaw - p.yaw + Math.PI) % (Math.PI * 2);
    if (d <= 0) d += Math.PI * 2;
    r.yaw = p.yaw + (d - Math.PI) * a;
  }
}
