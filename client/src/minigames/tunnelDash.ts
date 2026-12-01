// Tunnel Maze Dash: fog-of-war map, glow sticks, timer, splits and ghost around TunnelDash (shared/minigames.ts).
// The tunnels are the imagined network of world/tunnels.json (see its disclaimer); this draws its own top-down
// "map table" view of what the player has seen, plus a whole-network minimap in the HUD.
// Real game: standIn: false and call setPlayer(x, z, yaw) with the player's position in the tunnel level each
// frame (the 3D view is then hidden; the HUD minimap, timer and target arrow remain).
// Harness: standIn: true walks a marker through the corridors (WASD / drag), G or the button drops a glow stick.
// Actions: { name: 'move', x, y }, { name: 'glow' }.
import * as THREE from 'three';
import {
  buildTunnelGraph, compassWord, DASH, dashBot, dashCourse, generateDash, TunnelDash, validateRun,
  type DashEvent, type DashVariant, type MiniResult, type TunnelGraph,
} from '../../../shared/minigames.ts';
import { BestRunStore, formatDelta, formatRunTime, GhostRecorder, startOwnGhostRace, type GhostFrame, type GhostRace } from '../../../shared/replay.ts';
import type { TunnelFile, XZ } from '../../../shared/types.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { fitFov, setCameraLocal } from './fx.ts';
import { GhostPlayer, type AvatarFactory } from './ghostPlayer.ts';
import { MEDAL_LABEL } from './hudModels.ts';
import type { MiniInput } from './host.ts';

export interface TunnelDashOptions extends CommonOptions {
  tunnels: TunnelFile;
  variant?: DashVariant;
  /** Stamp chambers to visit before the exit (default 1). */
  stamps?: number;
  standIn?: boolean;
  avatar?: AvatarFactory;
  bestRuns?: BestRunStore;
}

class TunnelDashMinigame extends BaseMinigame {
  readonly dash: TunnelDash;
  private readonly graph: TunnelGraph;
  private readonly standIn: boolean;
  private readonly pieces: THREE.InstancedMesh;
  private readonly sticks: THREE.InstancedMesh;
  private readonly player: THREE.Mesh;
  private readonly target: THREE.Mesh;
  private readonly lamp: THREE.Mesh;
  private readonly map: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly recorder = new GhostRecorder();
  private readonly store: BestRunStore;
  private readonly race: GhostRace | null;
  private readonly ghost: GhostPlayer | null = null;
  private readonly frame: GhostFrame = { pos: [0, 0, 0], yaw: 0, anim: 'run', grapple: null };
  private readonly bot = { at: '', path: [] as XZ[], visits: new Map<string, number>() };
  private readonly dir: XZ = [0, 0];
  private readonly joy: XZ = [0, 0];
  private readonly tp: XZ = [0, 0];
  private readonly m4 = new THREE.Matrix4();
  private readonly col = new THREE.Color();
  private readonly mapBox = { minX: 0, minZ: 0, size: 1 };
  private dragId = -1; private dragX = 0; private dragY = 0;
  private mapT = 0;
  private status = '';
  private started = false;

  constructor(opts: TunnelDashOptions) {
    super('tunnel-dash', opts);
    this.graph = buildTunnelGraph(opts.tunnels);
    const variant = opts.variant ?? 'normal';
    const plan = generateDash(this.graph, this.seed, { variant, stamps: opts.stamps });
    if (!plan) throw new Error('tunnel dash: the tunnel graph has no usable route');
    this.dash = new TunnelDash(this.graph, plan);
    this.standIn = opts.standIn !== false;
    this.wantsCamera = this.standIn;
    this.store = opts.bestRuns ?? new BestRunStore(opts.host.storage ?? null);
    this.race = startOwnGhostRace(this.store, plan.courseId);
    const dark = variant === 'lights-out';

    // floor strips: one instance per tunnel piece, hidden (scale 0) until seen
    const ps = this.graph.pieces;
    this.pieces = new THREE.InstancedMesh(this.own(new THREE.BoxGeometry(1, 0.2, 1)), this.lambert(0xffffff), Math.max(1, ps.length));
    this.pieces.count = ps.length;
    this.m4.makeScale(0, 0, 0);
    for (let i = 0; i < ps.length; i++) { this.pieces.setMatrixAt(i, this.m4); this.pieces.setColorAt(i, this.col.setHex(0x6f7f95)); }
    this.pieces.frustumCulled = false;
    this.group.add(this.pieces); this.own(this.pieces);
    const under = this.mesh(this.own(new THREE.PlaneGeometry(4000, 4000)), this.basic(dark ? 0x05080d : 0x0d141e), 0, -0.3, 0);
    under.rotation.x = -Math.PI / 2;
    this.sticks = new THREE.InstancedMesh(this.own(new THREE.CylinderGeometry(0.35, 0.35, 1.4, 8)), this.basic(0x7dffb0), DASH.glowSticks);
    this.sticks.count = 0;
    this.sticks.frustumCulled = false;
    this.group.add(this.sticks); this.own(this.sticks);
    this.player = this.mesh(this.own(new THREE.ConeGeometry(0.9, 2.4, 10)), this.basic(0xffd100));
    this.player.rotation.order = 'YXZ';
    this.lamp = this.mesh(this.own(new THREE.CircleGeometry(1, 32)), this.basic(0xfff2b0, { transparent: true, opacity: dark ? 0.1 : 0.05, depthWrite: false }), 0, 0.25, 0);
    this.lamp.rotation.x = -Math.PI / 2;
    this.lamp.scale.setScalar(this.dash.revealRadius);
    this.target = this.mesh(this.own(new THREE.CylinderGeometry(DASH.reachM, DASH.reachM, 0.5, 24, 1, true)), this.basic(0x8ff0a4, { transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }), 0, 0.4, 0);
    if (this.race) { this.ghost = new GhostPlayer(this.race.ghost, { avatar: opts.avatar, route: !dark }); this.group.add(this.ghost.group); }
    if (!this.standIn) {
      // real tunnel scene: the map-table view is not drawn, but the ghost (and the particle bursts) run in the real
      // corridors. Ghost samples are 1 m above the floor (the course datum): seat the avatar back on the floor.
      for (const o of [this.pieces, under, this.sticks, this.player, this.lamp, this.target]) o.visible = false;
      if (this.ghost) this.ghost.group.position.y = -1;
    }

    // HUD minimap of everything seen so far
    this.map = this.ui.el.ownerDocument.createElement('canvas');
    this.map.className = 'mg-minimap';
    this.map.width = 220; this.map.height = 220;
    // inline, so a page-level `canvas { width: 100% }` rule cannot stretch it
    Object.assign(this.map.style, { width: 'min(34vw, 220px)', height: 'auto', right: 'auto', bottom: 'auto' });
    this.ctx = this.map.getContext('2d');
    this.ui.custom.append(this.map);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ps) { minX = Math.min(minX, p.ax, p.bx); maxX = Math.max(maxX, p.ax, p.bx); minZ = Math.min(minZ, p.az, p.bz); maxZ = Math.max(maxZ, p.az, p.bz); }
    const size = Math.max(maxX - minX, maxZ - minZ, 1) + 40;
    this.mapBox.size = size; this.mapBox.minX = (minX + maxX) / 2 - size / 2; this.mapBox.minZ = (minZ + maxZ) / 2 - size / 2;

    this.ui.button('GLOW STICK', 'G', () => this.glow(), { primary: true });
    this.ui.hint(this.standIn ? 'Run with WASD / arrows or drag  ·  the distance is a straight line, the tunnels are not' : 'Find the target; the map fills in as you explore');
    this.refreshHud();
    this.drawMap();
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.dash.start();
    this.host.sfx('go');
  }

  /** Real game: the player's position in the tunnel level. */
  setPlayer(x: number, z: number, yaw?: number): void { this.dash.setPosition(x, z, yaw); }

  protected onInput(i: MiniInput): void {
    if (i.type === 'action') {
      if (i.name === 'move') { this.joy[0] = i.x ?? 0; this.joy[1] = i.y ?? 0; }
      else if (i.name === 'glow') this.glow();
      return;
    }
    if (i.type === 'key') { if (i.code === 'KeyG' && i.phase === 'down' && !i.repeat) this.glow(); return; }
    if (!this.standIn) return;
    if (i.phase === 'down') { this.dragId = i.id; this.dragX = i.x; this.dragY = i.y; }
    else if (i.phase === 'move' && i.id === this.dragId) {
      const dx = (i.x - this.dragX) / 0.08, dy = (i.y - this.dragY) / 0.08, l = Math.hypot(dx, dy);
      this.joy[0] = l > 1 ? dx / l : dx; this.joy[1] = l > 1 ? dy / l : dy;
    } else if ((i.phase === 'up' || i.phase === 'cancel') && i.id === this.dragId) { this.dragId = -1; this.joy[0] = 0; this.joy[1] = 0; }
  }

  private glow(): void {
    if (!this.started || this.result) return;
    if (!this.dash.dropGlowStick()) this.ui.pop(this.dash.glowLeft <= 0 ? 'Out of glow sticks' : 'One is already here', 0.5, 0.62, 'plain');
  }

  update(dt: number): void {
    const d = this.dash;
    if (this.started && !this.result) {
      if (this.standIn) {
        let dx = 0, dz = 0;
        if (this.botSkill !== null) { const o = dashBot(d, this.botSkill, this.botRng, this.bot, this.dir); dx = o[0]; dz = o[1]; }
        else {
          dx = this.joy[0] + (this.held('KeyD', 'ArrowRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft') ? 1 : 0);
          dz = this.joy[1] + (this.held('KeyS', 'ArrowDown') ? 1 : 0) - (this.held('KeyW', 'ArrowUp') ? 1 : 0);
        }
        d.move(dx, dz, dt);
      }
      this.consume(d.update(dt));
      this.frame.pos[0] = d.pos[0]; this.frame.pos[1] = d.y + 1; this.frame.pos[2] = d.pos[1]; this.frame.yaw = d.yaw;
      this.recorder.push(d.ms, this.frame);
      this.ghost?.update(d.ms);
      if (d.done) this.finish();
      else if (d.ms > Math.max(d.plan.medals.bronzeMs * 4, 240_000)) this.result = d.result();
    }
    this.draw(dt);
  }

  private consume(events: DashEvent[]): void {
    const ui = this.ui, host = this.host;
    for (const e of events) {
      switch (e.kind) {
        case 'go': this.status = `${e.leg.kind === 'stamp' ? 'Find the stamp chamber' : 'Now find the exit'}: ${e.leg.label}`; ui.banner(e.leg.kind === 'stamp' ? 'Find the stamp' : 'To the exit!', 'gold', 1200); break;
        case 'reveal': this.showPieces(); if (e.pieces > 6) host.sfx('tunnel-reveal', { volume: 0.4 }); break;
        case 'glow-stick': {
          const n = this.dash.glow.length;
          this.m4.makeTranslation(e.x, 0.8, e.z);
          this.sticks.setMatrixAt(n - 1, this.m4);
          this.sticks.count = n;
          this.sticks.instanceMatrix.needsUpdate = true;
          host.sfx('glow-stick');
          this.particles.burst(e.x, 1, e.z, 0x7dffb0, 10, 3, 0.6, n);
          break;
        }
        case 'reached': {
          host.sfx(e.leg.kind === 'stamp' ? 'stamp' : 'checkpoint');
          const ref = this.race?.splits[e.index + 1];
          const delta = ref !== undefined ? e.ms - ref : null;
          ui.pop(delta !== null ? `${formatRunTime(e.ms)}  ${formatDelta(delta)}` : formatRunTime(e.ms), 0.5, 0.4, delta !== null && delta > 0 ? 'red' : 'green');
          const t = this.graph.nodes.get(e.leg.targetNode)!;
          this.particles.burst(t.pos[0], 1.5, t.pos[1], 0x8ff0a4, 30, 8, 1, e.index + 3);
          ui.flash('#8ff0a4');
          break;
        }
        case 'finished': break;
      }
    }
  }

  private finish(): void {
    const d = this.dash, ms = d.finishedMs!;
    const ghost = this.recorder.finish(ms);
    const course = dashCourse(this.graph, d.plan);
    const ok = validateRun(course, { ms, ghost }) === null;
    const r = d.result(ok ? ghost : undefined);
    const stored = this.store.submit({ courseId: d.plan.courseId, ms, splits: [0, ...d.splits], medal: r.medal ?? 'finisher', ghost: ok ? ghost : undefined, at: Date.now() });
    this.result = r;
    this.ui.banner(`${MEDAL_LABEL[r.medal ?? 'finisher']}  ${formatRunTime(ms)}`, 'gold', 1600);
    this.host.sfx(stored.improved ? 'personal-best' : 'whistle');
  }
  abandon(): MiniResult { return this.result ?? this.dash.result(); }

  /** Shows the pieces the fog has revealed (instances are created hidden). */
  private showPieces(): void {
    const ps = this.graph.pieces, seen = this.dash.fog.seen;
    for (let i = 0; i < ps.length; i++) {
      if (!seen[i] || this.shown[i]) continue;
      this.shown[i] = 1;
      const p = ps[i]!;
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
      this.m4.makeRotationY(-Math.atan2(p.bz - p.az, p.bx - p.ax));
      this.m4.scale(this.scale.set(len + p.half * 0.6, 1, p.half * 2));
      this.m4.setPosition((p.ax + p.bx) / 2, 0, (p.az + p.bz) / 2);
      this.pieces.setMatrixAt(i, this.m4);
    }
    this.pieces.instanceMatrix.needsUpdate = true;
  }
  /** Lights out: only the stretch inside the lamp stays lit in the 3D view (the minimap remembers the rest). */
  private dim(): void {
    const ps = this.graph.pieces, d = this.dash, r2 = (d.revealRadius * 1.15) ** 2;
    for (let i = 0; i < ps.length; i++) {
      if (!this.shown[i]) continue;
      const p = ps[i]!;
      const dx = (p.ax + p.bx) / 2 - d.pos[0], dz = (p.az + p.bz) / 2 - d.pos[1];
      this.pieces.setColorAt(i, this.col.setHex(dx * dx + dz * dz <= r2 ? 0x8a99ad : 0x141b26));
    }
    if (this.pieces.instanceColor) this.pieces.instanceColor.needsUpdate = true;
  }
  private shown: Uint8Array = new Uint8Array(0);
  private readonly scale = new THREE.Vector3();

  private refreshHud(): void {
    const d = this.dash, ui = this.ui, plan = d.plan;
    ui.left(formatRunTime(d.finishedMs ?? d.ms), 'Time');
    const leg = d.leg;
    if (leg) {
      d.targetPos(this.tp);
      const m = Math.hypot(this.tp[0] - d.pos[0], this.tp[1] - d.pos[1]);
      ui.center(`${Math.round(m)} m`, `${compassWord(d.pos, this.tp)}, direct`);
    } else ui.center('Out!', 'Exit reached');
    ui.right(formatRunTime(plan.parMs), `Par${plan.variant === 'lights-out' ? ' · lights out' : ''} · ${d.glowLeft} sticks`);
    ui.status(this.status, 'plain');
  }

  private drawMap(): void {
    const c = this.ctx;
    if (!c) return;
    const d = this.dash, ps = this.graph.pieces, seen = d.fog.seen, box = this.mapBox, W = this.map.width;
    const X = (x: number): number => ((x - box.minX) / box.size) * W, Z = (z: number): number => ((z - box.minZ) / box.size) * W;
    c.clearRect(0, 0, W, W);
    c.lineCap = 'round';
    c.strokeStyle = '#9fb4cf'; c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i < ps.length; i++) { if (!seen[i]) continue; const p = ps[i]!; c.moveTo(X(p.ax), Z(p.az)); c.lineTo(X(p.bx), Z(p.bz)); }
    c.stroke();
    c.fillStyle = '#7dffb0';
    for (const s of d.glow) { c.beginPath(); c.arc(X(s[0]), Z(s[1]), 2.5, 0, Math.PI * 2); c.fill(); }
    const leg = d.leg;
    if (leg) {
      // the target is marked from the start (you know where it is, not how to get there)
      d.targetPos(this.tp);
      c.strokeStyle = '#8ff0a4'; c.lineWidth = 2;
      c.beginPath(); c.arc(X(this.tp[0]), Z(this.tp[1]), 5, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = '#ffd100';
    c.beginPath(); c.arc(X(d.pos[0]), Z(d.pos[1]), 3.5, 0, Math.PI * 2); c.fill();
  }

  private draw(dt: number): void {
    const d = this.dash;
    if (this.shown.length !== this.graph.pieces.length) { this.shown = new Uint8Array(this.graph.pieces.length); this.showPieces(); }
    this.refreshHud();
    this.mapT -= dt;
    if (this.mapT <= 0) { this.mapT = 0.25; this.drawMap(); if (d.plan.variant === 'lights-out') this.dim(); }
    this.particles.update(dt);
    if (!this.standIn) return;
    this.player.position.set(d.pos[0], 1.4, d.pos[1]);
    this.player.rotation.set(-Math.PI / 2, d.yaw, 0);
    this.lamp.position.set(d.pos[0], 0.25, d.pos[1]);
    const leg = d.leg;
    if (leg) { d.targetPos(this.tp); this.target.position.set(this.tp[0], 0.4, this.tp[1]); this.target.rotation.y += dt * 1.5; }
    // the target ring is only drawn once its tunnel has been seen
    this.target.visible = !!leg && Math.hypot(this.tp[0] - d.pos[0], this.tp[1] - d.pos[1]) < d.revealRadius * 1.6;
    if (!this.cameraOn) return;
    const cam = this.host.camera;
    const h = d.plan.variant === 'lights-out' ? 48 : 82;
    fitFov(cam, 50);
    setCameraLocal(cam, this.group, d.pos[0], h, d.pos[1] + h * 0.42, d.pos[0], 0, d.pos[1] - 2);
    this.shaker.apply(cam, dt);
  }

  debug(): Record<string, unknown> {
    const d = this.dash;
    return { ms: Math.round(d.ms), leg: d.legIndex, legs: d.plan.legs.map((l) => ({ kind: l.kind, label: l.label, pathM: Math.round(l.pathM) })), totalM: Math.round(d.plan.totalM), parMs: d.plan.parMs, variant: d.plan.variant, pos: [...d.pos], explored: d.fog.fraction, glowLeft: d.glowLeft, done: this.result !== null, hasGhost: !!this.race };
  }

  override dispose(): void { this.ghost?.dispose(); super.dispose(); }
}

export interface TunnelDashApi { setPlayer(x: number, z: number, yaw?: number): void; readonly dash: TunnelDash }
export function createTunnelDash(opts: TunnelDashOptions): BaseMinigame & TunnelDashApi { return new TunnelDashMinigame(opts); }
