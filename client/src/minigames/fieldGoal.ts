// Rose Bowl Field Goal Challenge: presenter + HUD around FieldGoalGame (which wraps shared/quests/kick.ts).
// Local frame: the goal posts stand at the origin, the kicker is at +z looking toward -z, +x is the kicker's
// right. Place it with placement.position = the post base and placement.yaw = the kick direction's yaw
// (three.js yaw of the kicker: 0 = facing north); pass the same yaw as `kickYaw` so the weather wind lines up.
// Inputs: A / D, the arrow buttons or a horizontal drag aim; Space / a tap / the KICK button stops each meter.
// Actions: { name: 'aim', x } (-1..1), { name: 'press' }.
import * as THREE from 'three';
import {
  FG_OUTCOME_TEXT, FIELD_GOAL, FieldGoalGame, fieldGoalBot, windForKick, YD_TO_M,
  type FgEvent, type MiniResult,
} from '../../../shared/minigames.ts';
import { KICK } from '../../../shared/quests/kick.ts';
import type { Wind } from '../../../shared/quests/types.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { fitFov, setCameraLocal, toScreen } from './fx.ts';
import type { Meter } from './hud.ts';
import { kickCount, kickMeterModel } from './hudModels.ts';
import type { MiniInput } from './host.ts';

export interface FieldGoalOptions extends CommonOptions {
  /** Wind already in the kicker frame (x > 0 blows to the kicker's right, z > 0 is a tailwind)... */
  wind?: Wind;
  /** ...or the live weather: speed (m/s) and the direction it comes FROM (degrees clockwise from north) plus the kick yaw. */
  weather?: { windSpeedMs: number | null; windDirDeg: number | null };
  kickYaw?: number;
  yards?: readonly number[];
}

const POST_H = 10.7;

class FieldGoalMinigame extends BaseMinigame {
  private readonly game: FieldGoalGame;
  private readonly ball: THREE.Mesh;
  private readonly arrow: THREE.Mesh;
  private readonly flags: THREE.Mesh[] = [];
  private readonly power: Meter;
  private readonly bot = { planned: -1, power: 0, acc: 0, wait: 0 };
  private readonly bp: [number, number, number] = [0, 0, 0];
  private readonly camPos = new THREE.Vector3(0, 2.4, 30);
  private readonly camLook = new THREE.Vector3(0, 4, 0);
  private readonly v = new THREE.Vector3();
  private readonly screen = { x: 0, y: 0 };
  private dragId = -1; private dragX = 0; private dragAim = 0; private dragMoved = false;
  private call = '';
  private started = false;

  constructor(opts: FieldGoalOptions) {
    super('field-goal', opts);
    const wind = opts.wind ?? (opts.weather ? windForKick(opts.weather.windSpeedMs, opts.weather.windDirDeg, opts.kickYaw ?? opts.placement?.yaw ?? 0) : { x: 0, z: 0 });
    this.game = new FieldGoalGame(this.seed, wind, opts.yards);
    if (this.scenery) this.buildField();
    // posts (always; pass scenery:false and hide them if the real model's posts are used)
    const yellow = this.lambert(0xffd100);
    const w = KICK.defaultGoal.width, cb = KICK.defaultGoal.crossbarHeight;
    if (this.scenery) {
      this.mesh(this.own(new THREE.CylinderGeometry(0.12, 0.14, cb, 10)), yellow, 0, cb / 2, -1.2);
      const neck = this.mesh(this.own(new THREE.CylinderGeometry(0.1, 0.1, 1.2, 8)), yellow, 0, cb, -0.6);
      neck.rotation.x = Math.PI / 2;
      const bar = this.mesh(this.own(new THREE.CylinderGeometry(0.08, 0.08, w, 8)), yellow, 0, cb, 0);
      bar.rotation.z = Math.PI / 2;
      const up = this.own(new THREE.CylinderGeometry(0.07, 0.07, POST_H, 8));
      this.mesh(up, yellow, -w / 2, cb + POST_H / 2, 0); this.mesh(up, yellow, w / 2, cb + POST_H / 2, 0);
    }
    const flagGeo = this.own(new THREE.PlaneGeometry(0.9, 0.35));
    const flagMat = this.lambert(0xff7b3d, { side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const f = this.mesh(flagGeo, flagMat, side * w / 2, cb + POST_H + 0.1, 0);
      f.geometry.computeBoundingBox();
      this.flags.push(f);
    }
    // ball + aim arrow
    this.ball = this.mesh(this.own(new THREE.SphereGeometry(0.16, 14, 10)), this.lambert(0x8a4b2a));
    this.ball.scale.set(0.75, 1.25, 0.75);
    const shape = new THREE.Shape();
    shape.moveTo(-0.12, 0); shape.lineTo(0.12, 0); shape.lineTo(0.12, 4.2); shape.lineTo(0.42, 4.2); shape.lineTo(0, 5.4); shape.lineTo(-0.42, 4.2); shape.lineTo(-0.12, 4.2); shape.closePath();
    this.arrow = this.mesh(this.own(new THREE.ShapeGeometry(shape)), this.basic(0xffd100, { transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    this.arrow.rotation.order = 'YXZ';

    this.power = this.ui.meter('h');
    this.ui.button('◀', 'aim', null, { hold: { down: () => this.keys.add('TouchLeft'), up: () => this.keys.delete('TouchLeft') } });
    this.ui.button('KICK', 'Space / tap', () => this.press(), { primary: true });
    this.ui.button('▶', 'aim', null, { hold: { down: () => this.keys.add('TouchRight'), up: () => this.keys.delete('TouchRight') } });
    this.refreshHud();
  }

  private buildField(): void {
    const turf = this.lambert(0x3d8a48), zone = this.lambert(0x2774ae), white = this.basic(0xffffff), stand = this.lambert(0x27496f), stand2 = this.lambert(0x1f3b5a);
    const far = FIELD_GOAL.yards[FIELD_GOAL.yards.length - 1]! * YD_TO_M;
    const field = this.mesh(this.own(new THREE.PlaneGeometry(49, far + 40)), turf, 0, -0.02, (far + 40) / 2 - 16);
    field.rotation.x = -Math.PI / 2;
    const ez = this.mesh(this.own(new THREE.PlaneGeometry(49, 9.1)), zone, 0, -0.01, 4.6);
    ez.rotation.x = -Math.PI / 2;
    const lines = new THREE.InstancedMesh(this.own(new THREE.PlaneGeometry(49, 0.12)), white, 14);
    const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) { m.setPosition(0, 0.005, 9.14 + i * 4.572); lines.setMatrixAt(i, m); }
    this.group.add(lines); this.own(lines);
    // the bowl behind the posts: stepped stands
    const stepGeo = this.own(new THREE.BoxGeometry(70, 1.2, 3));
    for (let r = 0; r < 8; r++) this.mesh(stepGeo, r % 2 ? stand : stand2, 0, 0.6 + r * 1.2, -12 - r * 3);
    const sideGeo = this.own(new THREE.BoxGeometry(3, 1.2, far + 50));
    for (const side of [-1, 1]) for (let r = 0; r < 5; r++) this.mesh(sideGeo, r % 2 ? stand : stand2, side * (30 + r * 3), 0.6 + r * 1.2, (far + 20) / 2 - 10);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.game.start();
  }

  protected onInput(i: MiniInput): void {
    const g = this.game;
    if (i.type === 'action') { if (i.name === 'press') this.press(); else if (i.name === 'aim') g.setAim(i.x ?? 0); return; }
    if (i.type === 'key') { if ((i.code === 'Space' || i.code === 'Enter') && i.phase === 'down' && !i.repeat) this.press(); return; }
    if (i.phase === 'down') { this.dragId = i.id; this.dragX = i.x; this.dragAim = g.aim; this.dragMoved = false; }
    else if (i.phase === 'move' && i.id === this.dragId) {
      if (Math.abs(i.x - this.dragX) > 0.015) this.dragMoved = true;
      if (this.dragMoved) g.setAim(this.dragAim + (i.x - this.dragX) * 2.4);
    } else if (i.phase === 'up' && i.id === this.dragId) { this.dragId = -1; if (!this.dragMoved) this.press(); }
    else if (i.phase === 'cancel') this.dragId = -1;
  }

  private press(): void {
    if (!this.started || this.result) return;
    const before = this.game.phase;
    this.game.press();
    if (this.game.phase !== before) this.host.sfx('meter-tick', { pitch: before === 'aim' ? 1 : before === 'power' ? 1.2 : 1.4 });
  }

  update(dt: number): void {
    const g = this.game;
    if (this.started && !this.result) {
      if (this.botSkill !== null) fieldGoalBot(g, this.botSkill, this.botRng, this.bot, dt);
      else {
        const dir = (this.held('KeyD', 'ArrowRight', 'TouchRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft', 'TouchLeft') ? 1 : 0);
        if (dir !== 0 && g.phase === 'aim') g.setAim(g.aim + dir * dt * 0.55);
      }
      this.consume(g.update(dt));
      if (g.done) this.result = g.result(true);
    }
    this.draw(dt);
  }

  private consume(events: FgEvent[]): void {
    const ui = this.ui, host = this.host;
    for (const e of events) {
      switch (e.kind) {
        case 'setup':
          this.call = '';
          if (e.kick.pressure) { ui.banner('Pressure kick: double points', 'red', 1800); host.sfx('crowd-murmur'); }
          else ui.banner(`${e.kick.yards} yards`, 'blue', 1100);
          break;
        case 'meter': break;
        case 'kicked': host.sfx('kick-thump', { volume: 0.6 + e.attempt.power * 0.4 }); this.shaker.add(0.15 + e.attempt.power * 0.2); this.particles.burst(0, 0.1, e.attempt.kick.goal.distance, 0x6fae5a, 10, 3, 0.8, e.attempt.kick.index + 1); break;
        case 'doink': host.sfx('doink'); this.shaker.add(0.5); ui.banner('DOINK!', 'gold', 900); this.particles.burst(e.attempt.cross!.x, e.attempt.cross!.y, 0, 0xffd100, 18, 5, 0.5, 9); break;
        case 'judged': {
          const a = e.attempt;
          this.call = FG_OUTCOME_TEXT[a.outcome];
          if (a.good) {
            host.sfx('crowd-cheer', { volume: a.kick.pressure ? 1 : 0.75 }); host.sfx('whistle');
            ui.banner(this.call, 'gold'); ui.flash('#ffd100');
            toScreen(host.camera, this.group, 0, KICK.defaultGoal.crossbarHeight + 3, 0, this.screen);
            ui.pop(`+${a.points}`, this.screen.x, this.screen.y, 'gold');
            this.particles.burst(0, 6, -2, 0xffd100, 36, 9, 1, a.kick.index + 20);
            this.particles.burst(0, 6, -2, 0x2774ae, 24, 8, 1, a.kick.index + 40);
          } else { host.sfx('crowd-groan'); ui.banner(this.call, 'red'); }
          break;
        }
        case 'finished': break;
      }
    }
  }

  abandon(): MiniResult { return this.result ?? this.game.result(false); }

  private refreshHud(): void {
    const g = this.game, ui = this.ui, kick = g.kick;
    ui.left(String(g.score), 'Score');
    if (!kick) { ui.center(`${g.made} / ${g.kicks.length}`, 'Good'); this.power.show(false); return; }
    const m = kickMeterModel(kick);
    ui.center(`${kick.yards} yd`, kickCount(g.index, g.kicks.length), kick.pressure);
    ui.right(`${g.made} / ${g.kicks.length}`, 'Good');
    const arrows = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
    const arrow = m.wind === 'Calm' ? '' : `${arrows[((Math.round(m.windArrow / (Math.PI / 4)) % 8) + 8) % 8]} `;
    ui.status(g.phase === 'result' ? this.call : `Wind ${arrow}${m.wind}`, g.phase === 'result' ? (g.attempt?.good ? 'gold' : 'red') : 'plain');
    const meter = this.power;
    if (g.phase === 'aim') {
      meter.show(true); meter.zone(m.min, 1); meter.fill(0); meter.mark(m.min); meter.label('Power: stop it past the white line');
      ui.hint('Aim with A / D, the arrows or a drag, lean into the wind  ·  then KICK');
    } else if (g.phase === 'power') {
      meter.show(true); meter.zone(m.min, 1); meter.fill(g.powerMeter); meter.mark(m.min); meter.label('Power: stop it past the white line');
      ui.hint('KICK to lock the power');
    } else if (g.phase === 'accuracy') {
      meter.show(true); meter.zone(0.4, 0.6); meter.fill(0); meter.mark((g.needle + 1) / 2); meter.label('Accuracy: stop the needle in the middle');
      ui.hint('KICK again when the needle is centred');
    } else { meter.show(false); ui.hint(''); }
  }

  private draw(dt: number): void {
    const g = this.game, kick = g.kick;
    this.refreshHud();
    const D = kick ? kick.goal.distance : 20;
    const flying = (g.phase === 'flight' || g.phase === 'result') && g.attempt;
    if (flying) {
      const t = g.phase === 'flight' ? g.phaseT : Math.min(g.attempt!.flight.flightTime, (g.attempt!.cross?.t ?? g.attempt!.flight.flightTime) + 0.7 + g.phaseT);
      g.ballAt(t, this.bp);
      this.ball.position.set(this.bp[0], this.bp[1] + 0.16, D - this.bp[2]);
      this.ball.rotation.x -= dt * 14;
    } else { this.ball.position.set(0, 0.2, D); this.ball.rotation.x = 0.35; }
    this.ball.visible = !!kick;
    this.arrow.visible = !!kick && (g.phase === 'aim' || g.phase === 'power' || g.phase === 'accuracy');
    this.arrow.position.set(0, 0.03, D - 0.6);
    // local forward is -z; the arrow shape points along its +y, laid flat and turned by the aim yaw
    this.arrow.rotation.set(-Math.PI / 2, -g.aim * KICK.maxAimYaw, 0);
    // wind flags
    if (kick) {
      const w = kick.wind, sp = Math.hypot(w.x, w.z);
      const yaw = Math.atan2(w.z, w.x);           // kicker z+ = local -z
      for (const f of this.flags) { f.rotation.y = yaw; f.rotation.z = -Math.max(0, 1.1 - sp * 0.14) + Math.sin(performance.now() * 0.006 + f.position.x) * 0.06 * Math.min(1, sp); f.position.x = Math.sign(f.position.x) * KICK.defaultGoal.width / 2 + Math.cos(yaw) * 0.45; f.position.z = -Math.sin(yaw) * 0.45; }
    }
    this.particles.update(dt);
    if (!this.cameraOn) return;
    const cam = this.host.camera;
    const k = 1 - Math.exp(-dt * 4);
    if (flying && g.phase === 'flight') {
      const b = this.ball.position;
      this.camPos.lerp(this.v.set(b.x * 0.3, 2.6 + b.y * 0.25, Math.max(b.z + 9, D * 0.35 + 9, 15)), k * 0.7);
      this.camLook.lerp(this.v.set(b.x * 0.6, Math.max(3.5, b.y), b.z - 6), k * 1.5);
    } else {
      this.camPos.lerp(this.v.set(0, 2.6, D + 7.5), k);
      this.camLook.lerp(this.v.set(0, 5.6, 0), k);
    }
    fitFov(cam, 48);
    setCameraLocal(cam, this.group, this.camPos.x, this.camPos.y, this.camPos.z, this.camLook.x, this.camLook.y, this.camLook.z);
    this.shaker.apply(cam, dt);
  }

  debug(): Record<string, unknown> {
    const g = this.game;
    return { score: g.score, phase: g.phase, index: g.index, made: g.made, aim: g.aim, power: g.powerMeter, needle: g.needle, done: g.done, wind: g.kick?.wind ?? null, yards: g.kick?.yards ?? null, last: g.attempt ? g.attempt.outcome : null };
  }
}

export function createFieldGoal(opts: FieldGoalOptions): BaseMinigame { return new FieldGoalMinigame(opts); }
