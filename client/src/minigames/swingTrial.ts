// Swing Time Trials: rings, splits, medals and ghosts on top of shared/replay.ts.
// Two ways to drive it:
//   * real game: construct with standIn: false and call feed({ pos, yaw, anim, grapple }) every frame with
//     the player's traversal state (absolute zone coordinates); the minigame never touches the camera.
//   * harness / fallback: standIn: true (default) flies a simple glider (A/D or drag to steer, W/S to climb,
//     Space / BOOST to boost). Actions: { name: 'steer', x, y }, { name: 'boost', x: 0|1 }.
// Positions are absolute course coordinates, so do NOT pass a placement for a real course.
import * as THREE from 'three';
import { validateRun, type MiniResult, type TrialCourse } from '../../../shared/minigames.ts';
import {
  BestRunStore, formatDelta, formatRunTime, GhostRecorder, medalFor, RunTimer, startOwnGhostRace, startSharedGhostRace,
  type GhostFrame, type GhostRace, type SplitInfo, type Vec3,
} from '../../../shared/replay.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { fitFov, setCameraLocal } from './fx.ts';
import { GhostPlayer, type AvatarFactory } from './ghostPlayer.ts';
import { Glider, gliderBot } from './glider.ts';
import { MEDAL_LABEL } from './hudModels.ts';
import type { MiniInput } from './host.ts';

export interface SwingTrialOptions extends CommonOptions {
  course: TrialCourse;
  /** 'own-best' races your stored ghost (if any); 'shared' races `sharedGhost`; 'none' is a plain run. */
  race?: 'none' | 'own-best' | 'shared';
  sharedGhost?: { encoded: string; label: string; ms?: number };
  /** Builds the avatar used for the ghost (default: a capsule figure). */
  avatar?: AvatarFactory;
  standIn?: boolean;
  /** Personal bests + ghosts (default: a store on host.storage). */
  bestRuns?: BestRunStore;
}

class SwingTrialMinigame extends BaseMinigame {
  readonly course: TrialCourse;
  private readonly timer: RunTimer;
  private readonly recorder = new GhostRecorder();
  private readonly store: BestRunStore;
  private readonly race: GhostRace | null;
  private readonly ghost: GhostPlayer | null = null;
  private readonly rings: THREE.Mesh[] = [];
  private readonly ringMats: { next: THREE.Material; todo: THREE.Material; done: THREE.Material };
  private readonly standIn: boolean;
  private readonly glider = new Glider();
  private readonly runner: THREE.Group | null = null;
  private readonly frame: GhostFrame = { pos: [0, 0, 0], yaw: 0, anim: 'swing', grapple: null };
  private readonly bot = { jx: 0, jy: 0, jz: 0, index: -1 };
  private readonly botOut: [number, number, number] = [0, 0, 0];
  private clock = 0;
  private steer = 0; private climb = 0; private boost = false;
  private dragId = -1; private dragX = 0; private dragY = 0;
  private lastSplit = '';
  private splitTone: 'gold' | 'green' | 'red' | 'plain' = 'plain';
  private ghostPassed = false;
  private started = false;
  private readonly camPos = new THREE.Vector3();
  /** Real game: a tall light beam through the NEXT ring, so the start (and every next ring) reads from far away. */
  private readonly beam: THREE.Mesh | null = null;
  private beamAt = -2;

  constructor(opts: SwingTrialOptions) {
    super('swing-trial', opts);
    this.course = opts.course;
    this.standIn = opts.standIn !== false;
    this.wantsCamera = this.standIn;
    this.store = opts.bestRuns ?? new BestRunStore(opts.host.storage ?? null);
    const mode = opts.race ?? 'own-best';
    this.race = mode === 'shared' && opts.sharedGhost ? startSharedGhostRace(opts.sharedGhost.encoded, opts.sharedGhost.label, this.course.checkpoints, opts.sharedGhost.ms)
      : mode === 'own-best' ? startOwnGhostRace(this.store, this.course.id) : null;
    const best = this.store.get(this.course.id);
    this.timer = new RunTimer(this.course.checkpoints, this.race?.splits ?? best?.splits ?? null);

    const torus = this.own(new THREE.TorusGeometry(1, 0.06, 8, 36));
    this.ringMats = {
      next: this.basic(0xffd100), todo: this.basic(0x6fb6ee, { transparent: true, opacity: 0.55 }), done: this.basic(0x6fe08a, { transparent: true, opacity: 0.3 }),
    };
    const cps = this.course.checkpoints;
    for (let i = 0; i < cps.length; i++) {
      const c = cps[i]!;
      const ring = this.mesh(torus, this.ringMats.todo, c.pos[0], c.pos[1], c.pos[2]);
      ring.scale.setScalar(c.radius);
      // face along the course
      const a = cps[Math.max(0, i - 1)]!.pos, b = cps[Math.min(cps.length - 1, i + 1)]!.pos;
      ring.rotation.y = Math.atan2(b[0] - a[0], b[2] - a[2]);
      this.rings.push(ring);
    }
    if (this.race) {
      this.ghost = new GhostPlayer(this.race.ghost, { avatar: opts.avatar, color: this.race.source === 'shared' ? 0xffb86b : 0x8fd0ff });
      this.group.add(this.ghost.group);
    }
    if (this.standIn) {
      if (this.scenery) this.buildSkyline();
      this.glider.placeAtStart(this.course);
      this.runner = new THREE.Group();
      const body = this.mesh(this.own(new THREE.ConeGeometry(0.5, 1.8, 10)), this.lambert(0xffd100), 0, 0, 0, this.runner);
      body.rotation.x = -Math.PI / 2;
      const wing = this.mesh(this.own(new THREE.BoxGeometry(2.6, 0.06, 0.7)), this.lambert(0x2774ae), 0, 0, 0.3, this.runner);
      wing.name = 'wing';
      this.group.add(this.runner);
      this.ui.button('BOOST', 'Space', null, { primary: true, hold: { down: () => { this.boost = true; }, up: () => { this.boost = false; } } });
      this.ui.hint('Steer with A / D or a drag  ·  W / S climb and dive  ·  fly through every ring');
    } else {
      const geo = this.own(new THREE.CylinderGeometry(1.1, 1.1, 180, 10, 1, true));
      this.beam = this.mesh(geo, this.basic(0xffd100, { transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      this.beam.name = 'trial-next-beam';
      this.ui.hint('Swing through every ring in order — the gold beam marks the next one  ·  G restarts at ring 1');
    }
    this.refreshHud();
  }

  /** Stand-in scenery: a ground slab and plain roof blocks under and beside the rings (not the real campus). */
  private buildSkyline(): void {
    const cps = this.course.checkpoints;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, floor = Infinity;
    for (const c of cps) { minX = Math.min(minX, c.pos[0]); maxX = Math.max(maxX, c.pos[0]); minZ = Math.min(minZ, c.pos[2]); maxZ = Math.max(maxZ, c.pos[2]); floor = Math.min(floor, c.pos[1]); }
    const base = Math.min(0, floor - 12);
    const ground = this.mesh(this.own(new THREE.PlaneGeometry(maxX - minX + 900, maxZ - minZ + 900)), this.lambert(0x7fae78), (minX + maxX) / 2, base, (minZ + maxZ) / 2);
    ground.rotation.x = -Math.PI / 2;
    const per = 5;
    const blocks = new THREE.InstancedMesh(this.own(new THREE.BoxGeometry(1, 1, 1)), this.lambert(0xffffff), cps.length * per);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    const tones = [0xc9b8a3, 0xb7a58f, 0xd6c7b2, 0xa9b4c2, 0xbfa890];
    let seed = (this.seed ^ 0x51a7) >>> 0;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < cps.length; i++) for (let k = 0; k < per; k++) {
      const c = cps[i]!;
      // k = 0 sits under the ring (its roof 6 m below it), the others stand to the sides
      const side = k === 0 ? 0 : (k % 2 ? 1 : -1) * (28 + rnd() * 50);
      const along = k === 0 ? 0 : (rnd() - 0.5) * 70;
      const top = k === 0 ? c.pos[1] - c.radius - 3 : c.pos[1] - 8 - rnd() * 14;
      const h = Math.max(3, top - base);
      p.set(c.pos[0] + side, base + h / 2, c.pos[2] + along);
      s.set(18 + rnd() * 22, h, 18 + rnd() * 22);
      blocks.setMatrixAt(i * per + k, m.compose(p, q, s));
      blocks.setColorAt(i * per + k, col.setHex(tones[(i + k) % tones.length]!));
    }
    this.group.add(blocks);
    this.own(blocks);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.host.sfx('go');
  }

  /** Real game: the player's state this frame (absolute coordinates). */
  feed(state: GhostFrame): void {
    this.frame.pos[0] = state.pos[0]; this.frame.pos[1] = state.pos[1]; this.frame.pos[2] = state.pos[2];
    this.frame.yaw = state.yaw; this.frame.anim = state.anim; this.frame.grapple = state.grapple ?? null;
  }

  protected onInput(i: MiniInput): void {
    if (!this.standIn) return;
    if (i.type === 'action') {
      if (i.name === 'steer') { this.steer = i.x ?? 0; this.climb = i.y ?? 0; }
      else if (i.name === 'boost') this.boost = (i.x ?? 1) > 0;
      return;
    }
    if (i.type === 'key') { if (i.code === 'Space') this.boost = i.phase === 'down'; return; }
    if (i.phase === 'down') { this.dragId = i.id; this.dragX = i.x; this.dragY = i.y; }
    else if (i.phase === 'move' && i.id === this.dragId) { this.steer = Math.max(-1, Math.min(1, (i.x - this.dragX) / 0.12)); this.climb = Math.max(-1, Math.min(1, (this.dragY - i.y) / 0.12)); }
    else if ((i.phase === 'up' || i.phase === 'cancel') && i.id === this.dragId) { this.dragId = -1; this.steer = 0; this.climb = 0; }
  }

  update(dt: number): void {
    if (this.started && !this.result) {
      this.clock += Math.min(dt, 0.25) * 1000;
      if (this.standIn) {
        let steer = this.steer, climb = this.climb, boost = this.boost;
        if (this.botSkill !== null) {
          const o = gliderBot(this.glider, this.course.checkpoints[this.timer.next]?.pos ?? null, this.botSkill, this.botRng, this.bot, this.timer.next, this.botOut);
          steer = o[0]; climb = o[1]; boost = o[2] > 0;
        } else if (this.dragId < 0) {
          steer = (this.held('KeyD', 'ArrowRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft') ? 1 : 0);
          climb = (this.held('KeyW', 'ArrowUp') ? 1 : 0) - (this.held('KeyS', 'ArrowDown') ? 1 : 0);
        }
        this.glider.step(dt, steer, climb, boost);
        const g = this.glider;
        this.frame.pos[0] = g.pos[0]; this.frame.pos[1] = g.pos[1]; this.frame.pos[2] = g.pos[2];
        this.frame.yaw = g.yaw; this.frame.anim = boost ? 'swing' : 'fall'; this.frame.grapple = null;
      }
      const splits = this.timer.update(this.frame.pos as Vec3, this.clock);
      const elapsed = this.timer.elapsed(this.clock);
      if (this.timer.started) this.recorder.push(elapsed, this.frame);
      for (const s of splits) this.onSplit(s);
      if (this.ghost && this.race) {
        this.ghost.update(this.timer.started ? elapsed + this.race.offsetMs : this.race.offsetMs);
        if (!this.ghostPassed && this.timer.started && this.ghost.current.done && !this.timer.finished) { this.ghostPassed = true; this.host.sfx('ghost-pass'); this.ui.banner(`${this.race.label} finished`, 'blue', 1100); }
      }
      if (this.timer.finished) this.finish();
      else if (elapsed > Math.max(this.course.medals.bronzeMs * 4, 120_000)) this.result = this.makeResult(false);
    }
    this.draw(dt);
  }

  private onSplit(s: SplitInfo): void {
    const last = s.index === this.course.checkpoints.length - 1;
    this.host.sfx('checkpoint', { pitch: 1 + s.index * 0.04 });
    const c = this.course.checkpoints[s.index]!;
    this.particles.burst(c.pos[0], c.pos[1], c.pos[2], 0xffd100, 18, 7, 0.4, s.index + 1);
    if (s.index === 0) { this.lastSplit = 'Go!'; this.splitTone = 'gold'; this.ui.banner('Go!', 'gold', 800); return; }
    if (s.delta !== null) {
      const ahead = s.delta <= 0;
      this.lastSplit = `${formatDelta(s.delta)} vs ${this.race?.label ?? 'your best'}`;
      this.splitTone = ahead ? 'green' : 'red';
      this.host.sfx(ahead ? 'split-ahead' : 'split-behind');
      if (!last) this.ui.banner(formatDelta(s.delta), ahead ? 'green' : 'red', 1000);
    } else { this.lastSplit = `Ring ${s.index + 1}: ${formatRunTime(s.ms)}`; this.splitTone = 'plain'; }
  }

  private makeResult(completed: boolean): MiniResult {
    const ms = this.timer.finishedMs ?? Math.round(this.timer.elapsed(this.clock));
    const medal = completed ? medalFor(ms, this.course.medals) : null;
    const r: MiniResult = {
      activityId: 'swing-trial', boardId: `swing-trial:${this.course.id}`, scoreKind: 'time', score: ms, completed, medal, seed: this.seed,
      stats: [
        { label: 'Rings', value: `${this.timer.splits.length} / ${this.course.checkpoints.length}` },
        { label: 'Course', value: `${Math.round(this.course.lengthM)} m` },
        { label: 'Gold time', value: formatRunTime(this.course.medals.goldMs) },
      ],
    };
    if (completed) {
      const ghost = this.recorder.finish(ms);
      // only keep / submit a ghost that passes the same checks the server runs
      if (validateRun(this.course, { ms, ghost }) === null) r.ghost = ghost;
      if (this.race && this.race.ms > 0) r.stats.push({ label: `vs ${this.race.label}`, value: formatDelta(ms - this.race.ms) });
    }
    return r;
  }

  private finish(): void {
    const r = this.makeResult(true);
    const ms = r.score;
    const stored = this.store.submit({ courseId: this.course.id, ms, splits: this.timer.splits.slice(), medal: r.medal ?? 'finisher', ghost: r.ghost, at: Date.now() });
    this.result = r;
    const beatGhost = this.race ? ms < this.race.ms : false;
    this.ui.banner(beatGhost ? `Beat ${this.race!.label}!` : `${MEDAL_LABEL[r.medal ?? 'finisher']}  ${formatRunTime(ms)}`, 'gold', 1600);
    this.host.sfx(stored.improved ? 'personal-best' : 'whistle');
  }
  abandon(): MiniResult { return this.result ?? this.makeResult(false); }

  private refreshHud(): void {
    const ui = this.ui, t = this.timer;
    ui.left(formatRunTime(t.elapsed(this.clock)), 'Time');
    const nx = this.course.checkpoints[Math.min(t.next, this.course.checkpoints.length - 1)]!;
    const far = this.standIn ? '' : ` · ${Math.round(Math.hypot(nx.pos[0] - this.frame.pos[0], nx.pos[1] - this.frame.pos[1], nx.pos[2] - this.frame.pos[2]))} m`;
    ui.center(`${Math.min(t.next + 1, this.course.checkpoints.length)} / ${this.course.checkpoints.length}`, (t.started ? 'Next ring' : this.standIn ? 'Fly through the start ring' : 'Start ring') + far);
    const best = this.race ? this.race.ms : this.store.get(this.course.id)?.ms ?? null;
    ui.right(best !== null ? formatRunTime(best) : formatRunTime(this.course.medals.goldMs), this.race ? this.race.label : best !== null ? 'Your best' : 'Gold time');
    ui.status(this.lastSplit, this.splitTone);
  }

  private draw(dt: number): void {
    this.refreshHud();
    const next = this.timer.next;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i]!;
      const mat = i < next ? this.ringMats.done : i === next ? this.ringMats.next : this.ringMats.todo;
      if (r.material !== mat) r.material = mat;
      if (i === next) { const s = this.course.checkpoints[i]!.radius * (1 + Math.sin(this.clock * 0.006) * 0.04); r.scale.setScalar(s); }
    }
    this.particles.update(dt);
    if (this.beam && this.beamAt !== next) {
      this.beamAt = next;
      const c = this.course.checkpoints[next];
      this.beam.visible = !!c && !this.timer.finished;
      if (c) this.beam.position.set(c.pos[0], c.pos[1] + 50, c.pos[2]);
    }
    if (!this.standIn || !this.runner) return;
    const g = this.glider;
    this.runner.position.set(g.pos[0], g.pos[1], g.pos[2]);
    this.runner.rotation.set(g.pitch, g.yaw, -this.steer * 0.5, 'YXZ');
    if (!this.started) { this.camPos.set(g.pos[0] + Math.sin(g.yaw) * 9, g.pos[1] + 3.5, g.pos[2] + Math.cos(g.yaw) * 9); }
    if (!this.cameraOn) return;
    const cam = this.host.camera;
    const k = 1 - Math.exp(-dt * 6);
    const tx = g.pos[0] + Math.sin(g.yaw) * 9, tz = g.pos[2] + Math.cos(g.yaw) * 9;
    this.camPos.x += (tx - this.camPos.x) * k; this.camPos.y += (g.pos[1] + 3.2 - this.camPos.y) * k; this.camPos.z += (tz - this.camPos.z) * k;
    fitFov(cam, g.boosting ? 66 : 60);
    setCameraLocal(cam, this.group, this.camPos.x, this.camPos.y, this.camPos.z, g.pos[0] - Math.sin(g.yaw) * 8, g.pos[1] + 0.5, g.pos[2] - Math.cos(g.yaw) * 8);
    this.shaker.apply(cam, dt);
  }

  debug(): Record<string, unknown> {
    const t = this.timer;
    return { beam: this.beam ? { visible: this.beam.visible, at: this.beam.position.toArray() } : null, next: t.next, started: t.started, finished: t.finished, elapsed: Math.round(t.elapsed(this.clock)), splits: t.splits.slice(), race: this.race ? { source: this.race.source, label: this.race.label, ms: this.race.ms } : null, pos: [...this.frame.pos], ghostSamples: this.recorder.count, done: this.result !== null };
  }

  override dispose(): void { this.ghost?.dispose(); super.dispose(); }
}

export interface SwingTrialMinigameApi { feed(state: GhostFrame): void; readonly course: TrialCourse }
export function createSwingTrial(opts: SwingTrialOptions): BaseMinigame & SwingTrialMinigameApi { return new SwingTrialMinigame(opts); }
