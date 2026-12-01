// Pauley Free-Throw Shootout: three.js presenter + HUD around FreeThrowGame (shared/minigames.ts).
// Local frame = the sim's court frame: hoop centre above the origin, shooter at +z, floor at y = 0.
// Inputs: drag down and release (slingshot: pull back = power, sideways = aim), or hold Space / the SHOOT
// button to run the power meter and release; A / D (or arrows) trim the aim. Action: { name: 'shoot', x: power, y: aim }.
import * as THREE from 'three';
import {
  FREE_THROW, FREE_THROW_PHASE_LABEL, FreeThrowGame, freeThrowBot, HEAT_LABEL, HOOP, previewFraction, SHOT_PATH_HZ, shotPreview,
  type FreeThrowEvent, type MiniResult, type ShotSim,
} from '../../../shared/minigames.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { DynamicLine, fitFov, samplePath, setCameraLocal, toScreen } from './fx.ts';
import type { Meter } from './hud.ts';
import { formatClock, heatBanner } from './hudModels.ts';
import type { MiniInput } from './host.ts';

const BALLS = 5;
const ARC_POINTS = 28;
const METER_PERIOD = 1.5;
const tri = (p: number): number => { const f = p - Math.floor(p); return f < 0.5 ? f * 2 : 2 - f * 2; };

export type FreeThrowOptions = CommonOptions;

class FreeThrowMinigame extends BaseMinigame {
  private readonly game: FreeThrowGame;
  private readonly balls: { mesh: THREE.Mesh; sim: ShotSim | null; age: number; id: number }[] = [];
  private readonly arc: DynamicLine;
  private readonly spotRing: THREE.Mesh;
  private readonly net: THREE.Mesh;
  private readonly hand: THREE.Mesh;
  private readonly ballMat: THREE.MeshLambertMaterial;
  private readonly meter: Meter;
  private netKick = 0;
  // input state
  private dragging = false;
  private dragId = -1;
  private dragX = 0; private dragY = 0;
  private charging = false;
  private chargeT = 0;
  private power = 0;
  private aim = 0;
  private aimTrim = 0;
  private readonly bot = { wait: 0.8 };
  private camX = 0; private camZ = 7;
  private readonly screen = { x: 0, y: 0 };
  private started = false;

  constructor(opts: FreeThrowOptions) {
    super('free-throw', opts);
    this.game = new FreeThrowGame(this.seed);
    const g = this.group;
    if (this.scenery) this.buildCourt();
    // hoop (always: it is the target)
    const rimMat = this.lambert(0xe2572b);
    const rim = this.mesh(this.own(new THREE.TorusGeometry(HOOP.rimRadius, 0.018, 8, 28)), rimMat, 0, HOOP.rimY, 0);
    rim.rotation.x = Math.PI / 2;
    this.net = this.mesh(this.own(new THREE.CylinderGeometry(HOOP.rimRadius, HOOP.rimRadius * 0.62, 0.42, 14, 3, true)), this.basic(0xffffff, { wireframe: true, transparent: true, opacity: 0.85 }), 0, HOOP.rimY - 0.21, 0);
    this.mesh(this.own(new THREE.BoxGeometry(HOOP.boardHalfW * 2, HOOP.boardTop - HOOP.boardBottom, 0.04)), this.basic(0xeef2f7), 0, (HOOP.boardTop + HOOP.boardBottom) / 2, HOOP.boardZ - 0.02);
    const sq = this.basic(0xe2572b);
    const bar = this.own(new THREE.BoxGeometry(0.6, 0.03, 0.01)), post = this.own(new THREE.BoxGeometry(0.03, 0.45, 0.01));
    this.mesh(bar, sq, 0, HOOP.rimY + 0.47, HOOP.boardZ + 0.004); this.mesh(bar, sq, 0, HOOP.rimY + 0.02, HOOP.boardZ + 0.004);
    this.mesh(post, sq, -0.3, HOOP.rimY + 0.245, HOOP.boardZ + 0.004); this.mesh(post, sq, 0.3, HOOP.rimY + 0.245, HOOP.boardZ + 0.004);
    this.mesh(this.own(new THREE.BoxGeometry(0.12, 0.05, 0.2)), rimMat, 0, HOOP.rimY - 0.02, HOOP.boardZ + 0.08);
    const steel = this.lambert(0x39424f);
    this.mesh(this.own(new THREE.BoxGeometry(0.22, 3.6, 0.22)), steel, 0, 1.8, HOOP.boardZ - 1.3);
    const arm = this.mesh(this.own(new THREE.BoxGeometry(0.16, 0.16, 1.4)), steel, 0, 3.45, HOOP.boardZ - 0.68);
    arm.rotation.x = 0.12;

    // balls
    const ballGeo = this.own(new THREE.SphereGeometry(HOOP.ballRadius, 16, 12));
    this.ballMat = this.lambert(0xe07a2f, { emissive: 0x000000 });
    for (let i = 0; i < BALLS; i++) {
      const m = this.mesh(ballGeo, this.ballMat);
      m.visible = false;
      this.balls.push({ mesh: m, sim: null, age: 0, id: 0 });
    }
    this.hand = this.mesh(ballGeo, this.ballMat);
    // where to stand
    this.spotRing = this.mesh(this.own(new THREE.RingGeometry(0.34, 0.44, 28)), this.basic(0xffd100, { transparent: true, opacity: 0.9, side: THREE.DoubleSide }), 0, 0.015, 4.19);
    this.spotRing.rotation.x = -Math.PI / 2;
    this.arc = new DynamicLine(this.disposer, ARC_POINTS, 0xffe45c, 0.95);
    g.add(this.arc.line);

    this.meter = this.ui.meter('v');
    this.meter.zone(0.47, 0.59);
    this.meter.label('Power');
    this.ui.button('SHOOT', 'hold + release', null, { primary: true, hold: { down: () => this.chargeStart(), up: () => this.chargeEnd() } });
    this.ui.button('◀', 'aim', null, { hold: { down: () => this.keys.add('TouchLeft'), up: () => this.keys.delete('TouchLeft') } });
    this.ui.button('▶', 'aim', null, { hold: { down: () => this.keys.add('TouchRight'), up: () => this.keys.delete('TouchRight') } });
    this.ui.hint('Drag down and let go to shoot  ·  or hold Space, release in the green');
    this.refreshHud();
  }

  private buildCourt(): void {
    const wood = this.lambert(0xc9955a), paint = this.lambert(0x2774ae), line = this.basic(0xffffff), wall = this.lambert(0x1c3a5c), gold = this.lambert(0xffd100);
    const floor = this.mesh(this.own(new THREE.PlaneGeometry(22, 17)), wood, 0, 0, 3.5);
    floor.rotation.x = -Math.PI / 2;
    const key = this.mesh(this.own(new THREE.PlaneGeometry(4.9, 5.8)), paint, 0, 0.004, 1.7);
    key.rotation.x = -Math.PI / 2;
    const ft = this.mesh(this.own(new THREE.PlaneGeometry(4.9, 0.06)), line, 0, 0.008, 4.6);
    ft.rotation.x = -Math.PI / 2;
    const circle = this.mesh(this.own(new THREE.RingGeometry(1.74, 1.8, 40)), line, 0, 0.008, 4.6);
    circle.rotation.x = -Math.PI / 2;
    const arc3 = this.mesh(this.own(new THREE.RingGeometry(6.69, 6.76, 48, 1, Math.PI * 1.08, Math.PI * 0.84)), line, 0, 0.008, 0);
    arc3.rotation.x = -Math.PI / 2;
    const base = this.mesh(this.own(new THREE.PlaneGeometry(15, 0.06)), line, 0, 0.008, -1.2);
    base.rotation.x = -Math.PI / 2;
    // arena shell: back wall, a banner stripe and two blocks of stands
    this.mesh(this.own(new THREE.BoxGeometry(24, 9, 0.4)), wall, 0, 4.5, -5.2);
    this.mesh(this.own(new THREE.BoxGeometry(24, 0.5, 0.1)), gold, 0, 6.2, -4.95);
    const standGeo = this.own(new THREE.BoxGeometry(6.5, 0.7, 1.1));
    const seatA = this.lambert(0x2f5f96), seatB = this.lambert(0x244a78);
    for (let side = -1; side <= 1; side += 2) for (let r = 0; r < 5; r++) {
      const s = this.mesh(standGeo, r % 2 ? seatA : seatB, side * 9.2 - side * r * 0.1, 0.35 + r * 0.7, -1.5 + 0);
      s.rotation.y = side * Math.PI / 2;
      s.position.x = side * (8.6 + r * 1.05);
      s.position.z = 2.5;
    }
    // ball rack beside the line
    const steel = this.lambert(0x6b7684), ball = this.lambert(0xe07a2f);
    this.mesh(this.own(new THREE.BoxGeometry(1.5, 0.06, 0.34)), steel, 6.6, 0.95, 2.6);
    this.mesh(this.own(new THREE.BoxGeometry(0.05, 0.95, 0.05)), steel, 5.9, 0.47, 2.6);
    this.mesh(this.own(new THREE.BoxGeometry(0.05, 0.95, 0.05)), steel, 7.3, 0.47, 2.6);
    const rackBall = this.own(new THREE.SphereGeometry(HOOP.ballRadius, 12, 8));
    for (let i = 0; i < 5; i++) this.mesh(rackBall, ball, 6.08 + i * 0.26, 1.1, 2.6);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.game.start();
  }

  // ---------------------------------------------------------------- input
  protected onInput(i: MiniInput): void {
    if (i.type === 'action') { if (i.name === 'shoot') this.fire(i.x ?? 0.5, i.y ?? 0); return; }
    if (i.type === 'key') {
      if (i.code === 'Space' || i.code === 'Enter') { if (i.phase === 'down' && !i.repeat) this.chargeStart(); else if (i.phase === 'up') this.chargeEnd(); }
      return;
    }
    if (i.phase === 'down' && !this.dragging) { this.dragging = true; this.dragId = i.id; this.dragX = i.x; this.dragY = i.y; this.power = 0; this.aim = this.aimTrim; }
    else if (i.phase === 'move' && this.dragging && i.id === this.dragId) {
      this.power = Math.max(0, Math.min(1, (i.y - this.dragY) / 0.32));
      this.aim = Math.max(-1, Math.min(1, this.aimTrim + (this.dragX - i.x) / 0.16));
    } else if ((i.phase === 'up' || i.phase === 'cancel') && this.dragging && i.id === this.dragId) {
      this.dragging = false;
      if (i.phase === 'up' && this.power > 0.1) this.fire(this.power, this.aim);
      this.power = 0;
    }
  }
  private chargeStart(): void { if (!this.charging && this.botSkill === null) { this.charging = true; this.chargeT = 0; } }
  private chargeEnd(): void {
    if (!this.charging) return;
    this.charging = false;
    if (this.chargeT > 0.08) this.fire(tri(this.chargeT / METER_PERIOD), this.aimTrim);
    this.power = 0;
  }

  private fire(power: number, aim: number): void {
    const sim = this.game.shoot(power, aim);
    if (!sim) return;
    this.host.sfx('ball-release', { pitch: 0.9 + power * 0.3 });
    this.aimTrim = 0;
  }

  // ---------------------------------------------------------------- frame
  update(dt: number): void {
    const game = this.game;
    if (this.started && !this.result) {
      if (this.botSkill !== null) { const s = freeThrowBot(game, this.botSkill, this.botRng, this.bot, dt); if (s) this.fire(s.power, s.aim); }
      else {
        const dir = (this.held('KeyD', 'ArrowRight', 'TouchRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft', 'TouchLeft') ? 1 : 0);
        if (dir !== 0) this.aimTrim = Math.max(-1, Math.min(1, this.aimTrim + dir * dt * 1.1));
        if (this.charging) { this.chargeT += dt; this.power = tri(this.chargeT / METER_PERIOD); this.aim = this.aimTrim; }
        else if (!this.dragging) this.aim = this.aimTrim;
      }
      this.consume(game.update(dt));
      if (game.done) this.finish();
    }
    this.draw(dt);
  }

  private consume(events: FreeThrowEvent[]): void {
    const ui = this.ui, sfx = this.host.sfx.bind(this.host);
    for (const e of events) {
      switch (e.kind) {
        case 'phase': ui.banner(FREE_THROW_PHASE_LABEL[e.phase], 'blue', 1600); sfx('whistle'); break;
        case 'shot': {
          let b = this.balls.find((x) => !x.sim) ?? this.balls[0]!;
          for (const x of this.balls) if (x.sim && b.sim && x.age > b.age) b = x;      // recycle the oldest when all are flying
          b.sim = e.sim; b.age = 0; b.id = e.id; b.mesh.visible = true;
          break;
        }
        case 'bounce':
          if (e.what === 'rim') { sfx('rim', { volume: Math.min(1, e.hard / 5) }); this.shaker.add(Math.min(0.18, e.hard * 0.03)); }
          else if (e.what === 'board') sfx('backboard', { volume: Math.min(1, e.hard / 5) });
          else sfx('ball-bounce', { volume: Math.min(1, e.hard / 8) });
          break;
        case 'made': {
          sfx(e.swish ? 'swish' : 'score-pop');
          this.netKick = 1;
          this.particles.burst(0, HOOP.rimY - 0.3, 0, e.swish ? 0xffd100 : 0xffffff, e.swish ? 22 : 12, 2.4, 0.6, e.id);
          toScreen(this.host.camera, this.group, 0, HOOP.rimY + 0.5, 0, this.screen);
          ui.pop(`+${e.points}${e.swish ? '  swish' : ''}`, this.screen.x, this.screen.y, e.swish ? 'gold' : 'plain');
          if (e.heatChanged && e.heat > 0) { ui.banner(`${HEAT_LABEL[e.heat]}!`, e.heat === 2 ? 'red' : 'gold'); ui.flash(e.heat === 2 ? '#ff6b3d' : '#ffd100'); sfx('streak-up', { pitch: 1 + e.heat * 0.2 }); sfx('crowd-cheer'); }
          break;
        }
        case 'miss': if (e.streakLost >= FREE_THROW.heatAt) { sfx('streak-lost'); ui.banner('Cooled off', 'blue', 900); } break;
        case 'countdown': sfx('countdown', { pitch: 1 + (5 - e.secondsLeft) * 0.05 }); break;
        case 'buzzer': sfx('buzzer'); ui.banner('Time!', 'red'); this.shaker.add(0.3); break;
      }
    }
  }

  private finish(): void {
    this.result = this.game.result(true);
    this.dragging = false; this.charging = false;
  }
  abandon(): MiniResult { return this.result ?? this.game.result(false); }

  private refreshHud(): void {
    const g = this.game, ui = this.ui;
    ui.left(String(g.score), 'Score');
    ui.center(formatClock(g.timeLeft), FREE_THROW_PHASE_LABEL[g.phase], g.started && g.timeLeft <= 5);
    ui.right(`${g.made}/${g.shots}`, g.streak > 1 ? `${g.streak} in a row` : 'Made');
    ui.status(heatBanner(g.heat, g.streak), g.heat === 2 ? 'red' : 'gold');
  }

  private draw(dt: number): void {
    const g = this.game, spot = g.spot;
    this.refreshHud();
    // balls in the air
    for (const b of this.balls) {
      if (!b.sim) continue;
      b.age += dt;
      samplePath(b.sim.path, b.age * SHOT_PATH_HZ, b.mesh.position);
      b.mesh.rotation.x -= dt * 9;
      if (g.heat === 2 && b.age < b.sim.resolveT) this.particles.burst(b.mesh.position.x, b.mesh.position.y, b.mesh.position.z, 0xff6b3d, 1, 0.6, 0.2, (b.id * 131 + Math.floor(b.age * 60)) | 0);
      if (b.age >= b.sim.duration) { b.sim = null; b.mesh.visible = false; }
    }
    this.ballMat.emissive.setHex(g.heat === 2 ? 0x8a2a00 : g.heat === 1 ? 0x3a1c00 : 0x000000);
    this.spotRing.position.set(spot.x, 0.015, spot.z);
    // the next ball, in the shooter's hands (it dips as the shot is loaded)
    const hd = Math.hypot(spot.x, spot.z) || 1;
    this.hand.visible = g.canShoot || !g.started;
    this.hand.position.set(spot.x - (spot.x / hd) * 0.35, 1.72 - this.power * 0.28, spot.z - (spot.z / hd) * 0.35);
    this.spotRing.rotation.z += dt * 0.8;
    // net wobble
    if (this.netKick > 0) { this.netKick = Math.max(0, this.netKick - dt * 3); const k = Math.sin(this.netKick * Math.PI * 3) * this.netKick; this.net.scale.set(1 - k * 0.15, 1 + k * 0.35, 1 - k * 0.15); }
    // aim arc: only while aiming, shorter as the streak grows
    const aiming = (this.dragging || this.charging) && this.power > 0.02 && !this.result;
    if (aiming) {
      const n = shotPreview(spot, this.power, this.aim, this.arc.positions, previewFraction(g.streak));
      this.arc.commit(n);
      this.arc.opacity = 0.35 + 0.6 * previewFraction(g.streak);
    } else this.arc.commit(0);
    this.meter.fill(aiming ? this.power : 0);
    this.meter.mark(aiming ? this.power : null);
    this.particles.update(dt);
    // camera: behind the shooter, looking at the rim
    const d = Math.hypot(spot.x, spot.z) || 1;
    const tx = spot.x + (spot.x / d) * 2.5, tz = spot.z + (spot.z / d) * 2.5;
    const k = 1 - Math.exp(-dt * 5);
    this.camX += (tx - this.camX) * k; this.camZ += (tz - this.camZ) * k;
    const cam = this.host.camera;
    if (this.cameraOn) {
      fitFov(cam, 52);
      setCameraLocal(cam, this.group, this.camX, 2.5, this.camZ, 0, 2.55, 0);
      this.shaker.apply(cam, dt);
    }
  }

  debug(): Record<string, unknown> {
    const g = this.game;
    return { score: g.score, shots: g.shots, made: g.made, streak: g.streak, bestStreak: g.bestStreak, timeLeft: g.timeLeft, phase: g.phase, heat: g.heat, done: g.done, spot: { x: g.spot.x, z: g.spot.z } };
  }
}

export function createFreeThrow(opts: FreeThrowOptions): BaseMinigame { return new FreeThrowMinigame(opts); }
