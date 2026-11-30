// Jackie Robinson Home-Run Derby: presenter + HUD around DerbyGame (shared/minigames.ts).
// The sim's field frame (home plate at the origin, +z toward centre field, +x toward right field) is
// left-handed in three.js terms, so the group is mirrored (scale.z = -1): everything inside is authored in sim
// coordinates. Place it with placement.position = [home.x, groundY, home.z] and placement.yaw = derbyYaw(facing).
// Inputs: move the bat ring with the mouse / a touch drag / WASD-arrows; swing with a click, Space or the
// SWING button. Actions: { name: 'bat', x, y } (metres in the plate plane), { name: 'swing' }.
import * as THREE from 'three';
import {
  ballparkFromSite, DERBY, DERBY_PATH_HZ, DerbyGame, derbyBot, PITCH_LABEL, pitchPosition, pitchRead, wallDistance,
  type BallparkDims, type BallparkSite, type DerbyEvent, type MiniResult,
} from '../../../shared/minigames.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { DynamicLine, fitFov, samplePath, setCameraLocal, toScreen } from './fx.ts';
import { derbyCall, timingWord } from './hudModels.ts';
import type { MiniInput } from './host.ts';

export interface DerbyOptions extends CommonOptions {
  /** world/jrs-site.json (or anything with the same fields): gives the wall distances. */
  site?: BallparkSite | null;
  wallHeightM?: number;
  dims?: BallparkDims;
}

/**
 * Group yaw for a site whose `facing` is a three.js yaw (0 faces north = -z, as in world/jrs-site.json).
 * The group is mirrored in z, so sim +z (centre field) lands on the facing direction and sim +x on its right.
 */
export function derbyYaw(facing: number): number { return facing; }

const TRAIL = 90;
const WALL_SEGMENTS = 30;

class DerbyMinigame extends BaseMinigame {
  private readonly game: DerbyGame;
  private readonly ball: THREE.Mesh;
  private readonly batRing: THREE.Mesh;
  private readonly readRing: THREE.Mesh;
  private readonly bat: THREE.Group;
  private readonly marker: THREE.Mesh;
  private readonly trail: DynamicLine;
  private trailN = 0;
  private swingAnim = 0;
  private readonly bot = { planned: -1, swingAt: 0, ox: 0, oy: 0 };
  private readonly v = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3(0, 1.6, -3.2);
  private readonly camLook = new THREE.Vector3(0, 1.2, 18);
  private readonly screen = { x: 0, y: 0 };
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly inv = new THREE.Matrix4();
  private readonly pp: [number, number, number] = [0, 0, 0];
  private call = '';
  private started = false;

  constructor(opts: DerbyOptions) {
    super('home-run-derby', opts);
    const dims = opts.dims ?? ballparkFromSite(opts.site, opts.wallHeightM);
    this.game = new DerbyGame(this.seed, dims);
    this.group.scale.z = -1;                 // sim frame -> three.js handedness (see the header)
    if (this.scenery) this.buildPark(dims);
    // pitching machine
    const steel = this.lambert(0x4b5563), blue = this.lambert(0x2774ae);
    this.mesh(this.own(new THREE.BoxGeometry(0.7, 1.2, 0.7)), steel, 0, 0.6, DERBY.moundM + 0.5);
    const barrel = this.mesh(this.own(new THREE.CylinderGeometry(0.16, 0.2, 0.9, 12)), blue, 0, DERBY.releaseHeight - 0.1, DERBY.moundM + 0.25);
    barrel.rotation.x = Math.PI / 2;
    // strike zone frame + bat ring + read ring
    const z = DERBY.zone;
    const frame = new THREE.LineLoop(this.own(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-z.halfW, z.low, 0), new THREE.Vector3(z.halfW, z.low, 0), new THREE.Vector3(z.halfW, z.high, 0), new THREE.Vector3(-z.halfW, z.high, 0)])),
      this.own(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 })));
    this.group.add(frame);
    this.batRing = this.mesh(this.own(new THREE.RingGeometry(0.085, 0.115, 28)), this.basic(0xffd100, { side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false }), 0, 0.85, 0);
    this.batRing.renderOrder = 5;
    this.readRing = this.mesh(this.own(new THREE.RingGeometry(0.035, 0.05, 20)), this.basic(0xffffff, { side: THREE.DoubleSide, transparent: true, opacity: 0, depthTest: false }), 0, 0.85, 0.01);
    this.readRing.renderOrder = 4;
    // the bat: a pivot beside the plate with a barrel
    this.bat = new THREE.Group();
    this.bat.position.set(-0.75, 0.95, -0.25);
    const wood = this.lambert(0xd9b27c);
    const barrelBat = this.mesh(this.own(new THREE.CylinderGeometry(0.035, 0.022, 0.95, 10)), wood, 0.5, 0, 0, this.bat);
    barrelBat.rotation.z = Math.PI / 2;
    this.group.add(this.bat);
    // ball, trail, landing marker
    this.ball = this.mesh(this.own(new THREE.SphereGeometry(0.075, 14, 10)), this.lambert(0xffffff, { emissive: 0x555555 }));
    this.ball.visible = false;
    this.trail = new DynamicLine(this.disposer, TRAIL, 0xffffff, 0.8);
    this.group.add(this.trail.line);
    this.marker = this.mesh(this.own(new THREE.RingGeometry(1.2, 1.8, 28)), this.basic(0xffd100, { side: THREE.DoubleSide, transparent: true, opacity: 0.9 }), 0, 0.06, 0);
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;

    this.ui.button('SWING', 'Space / click', () => this.swing(), { primary: true });
    this.ui.hint('Put the gold ring on the ball  ·  swing as it reaches the plate');
    this.refreshHud();
  }

  private buildPark(dims: BallparkDims): void {
    const grass = this.lambert(0x3f8f4a), dirt = this.lambert(0xb07a48), white = this.basic(0xffffff), wall = this.basic(0x2c6a4e), gold = this.lambert(0xffd100);
    const turf = this.mesh(this.own(new THREE.CircleGeometry(900, 48)), grass, 0, -0.02, 40);
    turf.rotation.x = -Math.PI / 2;
    // infield skin: an arc of dirt behind the bases, plus the circle around home
    const infield = this.mesh(this.own(new THREE.RingGeometry(27, 38, 32, 1, Math.PI / 4, Math.PI / 2)), dirt, 0, 0, 0);
    infield.rotation.x = -Math.PI / 2;
    const homeDirt = this.mesh(this.own(new THREE.CircleGeometry(4.2, 24)), dirt, 0, 0.01, 0);
    homeDirt.rotation.x = -Math.PI / 2;
    const mound = this.mesh(this.own(new THREE.CircleGeometry(2.7, 20)), dirt, 0, 0.02, DERBY.moundM);
    mound.rotation.x = -Math.PI / 2;
    const plate = this.mesh(this.own(new THREE.CircleGeometry(0.3, 5)), white, 0, 0.03, 0);
    plate.rotation.x = -Math.PI / 2;
    const lineGeo = this.own(new THREE.PlaneGeometry(0.12, dims.foulLineM));
    for (const side of [-1, 1]) {
      const l = this.mesh(lineGeo, white, side * Math.SQRT1_2 * dims.foulLineM / 2, 0.03, Math.SQRT1_2 * dims.foulLineM / 2);
      l.rotation.x = -Math.PI / 2;
      l.rotation.z = -side * Math.PI / 4;
      const pole = this.mesh(this.own(new THREE.CylinderGeometry(0.12, 0.12, 12, 8)), gold, side * Math.SQRT1_2 * dims.foulLineM, 6, Math.SQRT1_2 * dims.foulLineM);
      pole.name = 'foul-pole';
    }
    // outfield wall: instanced panels along the arc, gold cap
    const panel = this.own(new THREE.BoxGeometry(1, 1, 0.4));
    const walls = new THREE.InstancedMesh(panel, wall, WALL_SEGMENTS);
    const caps = new THREE.InstancedMesh(panel, gold, WALL_SEGMENTS);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < WALL_SEGMENTS; i++) {
      const a0 = -45 + (90 * i) / WALL_SEGMENTS, a1 = -45 + (90 * (i + 1)) / WALL_SEGMENTS;
      const d0 = wallDistance(dims, a0), d1 = wallDistance(dims, a1);
      const x0 = Math.sin((a0 * Math.PI) / 180) * d0, z0 = Math.cos((a0 * Math.PI) / 180) * d0, x1 = Math.sin((a1 * Math.PI) / 180) * d1, z1 = Math.cos((a1 * Math.PI) / 180) * d1;
      const len = Math.hypot(x1 - x0, z1 - z0);
      q.setFromAxisAngle(up, -Math.atan2(z1 - z0, x1 - x0));
      p.set((x0 + x1) / 2, dims.wallHeightM / 2, (z0 + z1) / 2); s.set(len + 0.1, dims.wallHeightM, 1);
      walls.setMatrixAt(i, m.compose(p, q, s));
      p.y = dims.wallHeightM + 0.1; s.set(len + 0.1, 0.2, 1.3);
      caps.setMatrixAt(i, m.compose(p, q, s));
    }
    this.group.add(walls, caps);
    this.own(walls); this.own(caps);
    // a simple grandstand block behind home for depth when the camera swings round
    this.mesh(this.own(new THREE.BoxGeometry(40, 7, 6)), this.lambert(0x2a5c93), 0, 3.5, -16);
    // warning track + a low berm with a scoreboard behind the wall, so the outfield reads at a glance
    const track = this.mesh(this.own(new THREE.RingGeometry(dims.foulLineM - 9, dims.centerFieldM + 4, 40, 1, Math.PI / 4, Math.PI / 2)), dirt, 0, -0.01, 0);
    track.rotation.x = -Math.PI / 2;
    this.mesh(this.own(new THREE.BoxGeometry(22, 9, 1)), this.lambert(0x16324f), 0, dims.wallHeightM + 6, dims.centerFieldM + 14);
    this.mesh(this.own(new THREE.BoxGeometry(20, 1.2, 1.1)), gold, 0, dims.wallHeightM + 9.5, dims.centerFieldM + 13.9);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.game.start();
  }

  protected onInput(i: MiniInput): void {
    if (i.type === 'action') {
      if (i.name === 'swing') this.swing();
      else if (i.name === 'bat') this.game.setBat(i.x ?? 0, i.y ?? 0.85);
      return;
    }
    if (i.type === 'key') { if ((i.code === 'Space' || i.code === 'Enter') && i.phase === 'down' && !i.repeat) this.swing(); return; }
    if (i.phase === 'down' || i.phase === 'move') this.pointBat(i.x, i.y);
    if (i.phase === 'down' && !i.touch) this.swing();
  }

  /** Puts the bat ring under the pointer: intersects the pointer ray with the plate plane (local z = 0). */
  private pointBat(fx: number, fy: number): void {
    if (this.game.phase !== 'pitch' && this.game.phase !== 'windup') return;
    this.ndc.set(fx * 2 - 1, -(fy * 2 - 1));
    this.ray.setFromCamera(this.ndc, this.host.camera);
    this.inv.copy(this.group.matrixWorld).invert();
    const o = this.v.copy(this.ray.ray.origin).applyMatrix4(this.inv);
    const ox = o.x, oy = o.y, oz = o.z;
    const d = this.v.copy(this.ray.ray.direction).transformDirection(this.inv);
    if (Math.abs(d.z) < 1e-5) return;
    const t = -oz / d.z;
    if (t <= 0) return;
    this.game.setBat(ox + d.x * t, oy + d.y * t);
  }

  private swing(): void {
    if (!this.started || this.result) return;
    if (this.game.phase !== 'pitch' || this.game.swung) return;
    this.swingAnim = 1;
    this.game.swing();
  }

  update(dt: number): void {
    const g = this.game;
    if (this.started && !this.result) {
      if (this.botSkill !== null) { const before = g.swung; derbyBot(g, this.botSkill, this.botRng, this.bot); if (!before && g.swung) this.swingAnim = 1; }
      else {
        const dx = (this.held('KeyD', 'ArrowRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft') ? 1 : 0);
        const dy = (this.held('KeyW', 'ArrowUp') ? 1 : 0) - (this.held('KeyS', 'ArrowDown') ? 1 : 0);
        if (dx || dy) g.setBat(g.batX + dx * dt * 0.9, g.batY + dy * dt * 0.9);
      }
      this.consume(g.update(dt));
      if (g.done) this.result = g.result(true);
    }
    this.draw(dt);
  }

  private consume(events: DerbyEvent[]): void {
    const ui = this.ui, host = this.host;
    for (const e of events) {
      switch (e.kind) {
        case 'windup': this.marker.visible = false; this.trailN = 0; this.trail.commit(0); this.call = ''; host.sfx('meter-tick'); break;
        case 'release': host.sfx('pitch-release', { pitch: 0.8 + e.pitch.speed / 60 }); break;
        case 'swing':
          host.sfx('bat-swing');
          toScreen(host.camera, this.group, this.game.batX, this.game.batY + 0.25, 0, this.screen);
          if (e.contact) ui.pop(timingWord(e.contact.timing), this.screen.x, this.screen.y, Math.abs(e.contact.timing) < 0.03 ? 'gold' : 'plain');
          else ui.pop('Whiff', this.screen.x, this.screen.y, 'red');
          break;
        case 'hit': {
          const q = e.ball.contact.quality;
          host.sfx(q > 0.45 ? 'bat-crack' : 'bat-tick', { volume: 0.5 + q * 0.5, pitch: 0.85 + q * 0.3 });
          this.shaker.add(0.1 + q * 0.5);
          this.particles.burst(this.game.pitch?.cx ?? 0, this.game.pitch?.cy ?? 0.9, 0, 0xffffff, 6 + Math.round(q * 14), 3 + q * 4, 0.6, this.game.index + 1);
          break;
        }
        case 'take': this.call = derbyCall(this.game.swung ? 'whiff' : 'take', 0, false); break;
        case 'landed': {
          const b = e.ball;
          this.call = derbyCall(b.kind, b.distanceFt, b.moonshot);
          this.marker.position.set(b.landX, 0.06, b.landZ);
          this.marker.visible = b.kind !== 'foul';
          if (b.kind === 'home-run') {
            ui.banner(this.call, b.moonshot ? 'red' : 'gold', 1500);
            ui.flash(b.moonshot ? '#ff6b3d' : '#ffd100');
            host.sfx('crowd-cheer', { volume: b.moonshot ? 1 : 0.8 });
            if (b.moonshot) host.sfx('streak-up');
            this.particles.burst(b.landX, 3, b.landZ, b.moonshot ? 0xff6b3d : 0xffd100, 40, 14, 1.2, this.game.index + 7);
            this.shaker.add(0.25);
          } else {
            host.sfx(b.kind === 'in-play' && b.wallClearM > -Infinity ? 'wall-thud' : 'ball-land');
            if (b.kind === 'in-play') this.particles.burst(b.landX, 0.2, b.landZ, 0x9c7a4a, 10, 4, 0.8, this.game.index + 3);
          }
          if (e.points > 0) ui.pop(`+${e.points}`, 0.5, 0.42, 'gold');
          if (e.hrStreak >= 2) ui.pop(`${e.hrStreak} in a row`, 0.5, 0.52, 'blue');
          break;
        }
        case 'finished': host.sfx('whistle'); break;
      }
    }
  }

  abandon(): MiniResult { return this.result ?? this.game.result(false); }

  private refreshHud(): void {
    const g = this.game, ui = this.ui;
    ui.left(String(g.score), 'Score');
    const n = Math.min(DERBY.pitches, Math.max(1, g.index + 1));
    ui.center(`${n} / ${DERBY.pitches}`, g.pitch ? PITCH_LABEL[g.pitch.type] : 'Pitch');
    ui.right(String(g.homeRuns), g.longestFt > 0 ? `HR · best ${Math.round(g.longestFt)} ft` : 'Home runs');
    ui.status(g.phase === 'windup' ? 'Here it comes...' : this.call, g.lastKind === 'home-run' && g.phase === 'result' ? 'gold' : 'plain');
  }

  private draw(dt: number): void {
    const g = this.game, p = g.pitch;
    this.refreshHud();
    this.batRing.position.set(g.batX, g.batY, 0);
    this.batRing.visible = g.phase === 'pitch' || g.phase === 'windup';
    // bat swing: rotate the pivot through the zone
    if (this.swingAnim > 0) this.swingAnim = Math.max(0, this.swingAnim - dt * 4.5);
    this.bat.rotation.y = -1.9 + (1 - this.swingAnim) * (this.swingAnim > 0 || g.swung ? 3.4 : 0);
    this.bat.position.y = g.batY + 0.05;
    let followBall = false;
    if (g.phase === 'pitch' && p) {
      pitchPosition(p, g.phaseT, this.pp);
      this.ball.position.set(this.pp[0], this.pp[1], this.pp[2]);
      this.ball.visible = true;
      const read = pitchRead(p, g.phaseT);
      this.readRing.position.set(read.x, read.y, 0.01);
      const u = Math.min(1, g.phaseT / p.T);
      (this.readRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (u - 0.25) * 1.2);
      const k = 1 + (1 - u) * 3;
      this.readRing.scale.set(k, k, 1);
    } else {
      (this.readRing.material as THREE.MeshBasicMaterial).opacity = 0;
      if ((g.phase === 'flight' || g.phase === 'result') && g.ball) {
        const t = g.phase === 'flight' ? g.phaseT : g.ball.hangTime;
        samplePath(g.ball.path, t * DERBY_PATH_HZ, this.ball.position);
        this.ball.visible = true;
        followBall = true;
        const want = Math.min(TRAIL, Math.floor(t * DERBY_PATH_HZ) + 1, g.ball.path.length / 3);
        if (want !== this.trailN) {
          const n = g.ball.path.length / 3, from = Math.max(0, Math.min(n, Math.floor(t * DERBY_PATH_HZ) + 1) - TRAIL);
          for (let i = 0; i < want; i++) { this.trail.positions[i * 3] = g.ball.path[(from + i) * 3]!; this.trail.positions[i * 3 + 1] = g.ball.path[(from + i) * 3 + 1]!; this.trail.positions[i * 3 + 2] = g.ball.path[(from + i) * 3 + 2]!; }
          this.trailN = want; this.trail.commit(want);
        }
      } else this.ball.visible = false;
    }
    const s = followBall ? 1 + Math.min(14, this.ball.position.length() / 9) : 1;      // keep the ball visible far away
    this.ball.scale.setScalar(s);
    this.marker.rotation.z += dt;
    this.particles.update(dt);
    if (!this.cameraOn) return;
    // camera: batter's eye, then chase the ball
    const cam = this.host.camera;
    const b = this.ball.position;
    const k = 1 - Math.exp(-dt * (followBall ? 3.2 : 6));
    if (followBall && g.ball && g.ball.contact.exitSpeed > 0) {
      // broadcast view: high behind home, drifting out after the ball so the field and the wall stay in frame
      const d = Math.hypot(b.x, b.z) || 1;
      const along = Math.max(-20, d * 0.5 - 20);
      this.v.set((b.x / d) * along, 11 + d * 0.07, (b.z / d) * along);
      this.camPos.lerp(this.v, k);
      this.camLook.lerp(this.v.set(b.x, b.y * 0.62, b.z), Math.min(1, k * 2.2));
    } else {
      this.camPos.lerp(this.v.set(0, 1.62, -3.3), k);
      this.camLook.lerp(this.v.set(0, 1.15, 16), k);
    }
    fitFov(cam, 46);
    setCameraLocal(cam, this.group, this.camPos.x, this.camPos.y, this.camPos.z, this.camLook.x, this.camLook.y, this.camLook.z);
    this.shaker.apply(cam, dt);
  }

  debug(): Record<string, unknown> {
    const g = this.game;
    return { score: g.score, phase: g.phase, index: g.index, homeRuns: g.homeRuns, longestFt: g.longestFt, moonshots: g.moonshots, done: g.done, pitch: g.pitch ? { type: g.pitch.type, T: g.pitch.T, cx: g.pitch.cx, cy: g.pitch.cy } : null, pitchT: g.pitchT, bat: [g.batX, g.batY], lastKind: g.lastKind };
  }
}

export function createDerby(opts: DerbyOptions): BaseMinigame { return new DerbyMinigame(opts); }
