// Shared plumbing of the presenters: group + placement, HUD, resource tracking, particles, shake, held keys,
// bot switch, result hand-off. Each minigame extends this and implements start / update / onInput.
import * as THREE from 'three';
import { mulberry32, type ActivityId, type MiniResult, type Rng } from '../../../shared/minigames.ts';
import { Disposer, Particles, Shaker } from './fx.ts';
import { MiniHud } from './hud.ts';
import type { Minigame, MinigameHost, MiniInput, Placement } from './host.ts';

export interface CommonOptions {
  host: MinigameHost;
  /** Seed of the round (default: derived from the clock). Same seed = same pitches / spots / hunt. */
  seed?: number;
  /** Where the minigame's local origin sits in the scene. */
  placement?: Placement;
  /** Build the stand-in scenery (court, ballpark, posts...). Pass false when the real landmark model is already there. */
  scenery?: boolean;
  /** Called by the HUD's Leave button (default: host.onExit with the abandoned result). */
  onLeave?: () => void;
}

export abstract class BaseMinigame implements Minigame {
  readonly id: ActivityId;
  readonly group = new THREE.Group();
  readonly ui: MiniHud;
  readonly hud: HTMLElement;
  readonly seed: number;
  result: MiniResult | null = null;
  protected readonly host: MinigameHost;
  protected readonly disposer = new Disposer();
  protected readonly particles: Particles;
  protected readonly shaker = new Shaker();
  protected readonly keys = new Set<string>();
  protected botSkill: number | null = null;
  protected botRng: Rng;
  protected readonly scenery: boolean;
  /** False for presenters that are driven by the real player (they never take the camera). */
  protected wantsCamera = true;
  private cameraHeld = false;
  private disposed = false;

  constructor(id: ActivityId, opts: CommonOptions) {
    this.id = id;
    this.host = opts.host;
    this.seed = (opts.seed ?? (Date.now() ^ 0x5bd1e995)) >>> 0;
    this.scenery = opts.scenery !== false;
    this.botRng = mulberry32(this.seed ^ 0xb07);
    this.group.name = `minigame:${id}`;
    const p = opts.placement;
    if (p?.position) this.group.position.set(p.position[0], p.position[1], p.position[2]);
    if (p?.yaw !== undefined) this.group.rotation.y = p.yaw;
    this.ui = new MiniHud(opts.host.hudRoot, opts.onLeave ?? (() => opts.host.onExit(this.abandon())));
    this.hud = this.ui.el;
    this.particles = new Particles(this.disposer, opts.host.quality === 'phone' ? 96 : 200);
    this.group.add(this.particles.points);
  }

  abstract start(): void;
  abstract update(dt: number): void;
  abstract abandon(): MiniResult;
  abstract debug(): Record<string, unknown>;
  protected abstract onInput(input: MiniInput): void;

  handleInput(input: MiniInput): void {
    if (input.type === 'key') {
      if (input.phase === 'down') this.keys.add(input.code); else this.keys.delete(input.code);
    }
    if (this.botSkill !== null && input.type !== 'action') return;      // the bot is playing: ignore the human
    this.onInput(input);
  }

  autoplay(skill: number | null): void {
    this.botSkill = skill === null ? null : Math.max(0, Math.min(1, skill));
    this.botRng = mulberry32(this.seed ^ 0xb07 ^ Math.round((skill ?? 0) * 1000));
  }

  /** Frames the scene (takes the camera) without starting the clock: called by the runner before the countdown. */
  prepare(): void { this.takeCamera(); }
  protected takeCamera(): void { if (this.wantsCamera && !this.cameraHeld) { this.cameraHeld = true; this.host.acquireCamera?.(); } }
  protected get cameraOn(): boolean { return this.cameraHeld; }
  protected held(...codes: string[]): boolean { for (const c of codes) if (this.keys.has(c)) return true; return false; }
  protected mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.group): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  /** Geometry / material owned by this minigame (disposed with it). */
  protected own<T extends { dispose(): void }>(x: T): T { return this.disposer.add(x); }
  protected lambert(color: number, extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial { return this.own(new THREE.MeshLambertMaterial({ color, ...extra })); }
  protected basic(color: number, extra: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial { return this.own(new THREE.MeshBasicMaterial({ color, ...extra })); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ui.dispose();
    this.group.removeFromParent();
    this.disposer.dispose();
    this.keys.clear();
    if (this.cameraHeld) { this.cameraHeld = false; this.host.releaseCamera?.(); }
  }
}
