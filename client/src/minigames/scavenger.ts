// Fun-Fact Scavenger Hunt: clue card, hot/cold meter, hint ladder and plaque card around ScavengerHunt.
// Every word of clue / plaque text comes from world/facts.json (masked by buildClue); nothing is invented.
// Real game: standIn: false, then call setPlayer(x, z) every frame (or a few times a second) and
// readPlaque(placeId) when the player uses a fact marker / plaque. The READ PLAQUE button also solves the clue
// when the player stands within HUNT.readRadiusM of the place, so the hunt works even before markers are wired.
// Harness: standIn: true draws a bare map of unlabelled plinths and a walker (WASD / drag to move).
// Actions: { name: 'move', x, y } (direction; y = south), { name: 'hint' }, { name: 'read' }, { name: 'next' }.
import * as THREE from 'three';
import {
  generateDailyHunt, generateHunt, HUNT, huntBot, huntPlaces, PROXIMITY_TEXT, ScavengerHunt, UCLA_BOUNDS,
  type HuntEvent, type HuntPlan, type HuntStop, type MiniResult, type ZoneBounds,
} from '../../../shared/minigames.ts';
import type { FactFile, XZ } from '../../../shared/types.ts';
import { BaseMinigame, type CommonOptions } from './base.ts';
import { fitFov, setCameraLocal } from './fx.ts';
import { heatColor, proximityText } from './hudModels.ts';
import type { MiniInput } from './host.ts';

export interface ScavengerOptions extends CommonOptions {
  facts: FactFile;
  /** 5, 10 or 20 stops (default 5). */
  length?: number;
  /** 'YYYY-MM-DD' in Los Angeles (laDateString(Date.now())): everyone gets the same hunt that day. Overrides seed. */
  daily?: string;
  /** A ready-made plan (overrides facts / seed / daily). */
  plan?: HuntPlan;
  bounds?: ZoneBounds;
  standIn?: boolean;
  /** Where the player is when the hunt starts (stand-in walker start; default the zone origin). */
  startPos?: XZ;
  /** Stand-in walking speed, m/s. */
  walkSpeed?: number;
}

const PLAQUE_SECONDS = 9;

class ScavengerMinigame extends BaseMinigame {
  readonly hunt: ScavengerHunt;
  private readonly standIn: boolean;
  private readonly pos: XZ;
  private readonly speed: number;
  private readonly bounds: ZoneBounds;
  private readonly clue: HTMLDivElement;
  private readonly heatBar: HTMLElement;
  private readonly heatText: HTMLElement;
  private readonly readBtn: HTMLButtonElement;
  private readonly hintBtn: HTMLButtonElement;
  private readonly walker: THREE.Group | null = null;
  private readonly plinths: THREE.InstancedMesh | null = null;
  private readonly plinthIndex = new Map<string, number>();
  private readonly beacon: THREE.Mesh | null = null;
  private readonly bot = { stop: -1, knowsAt: 0, hints: 0, wander: 0, dir: [0, -1] as XZ };
  private readonly dir: XZ = [0, 0];
  private readonly joy: XZ = [0, 0];
  private dragId = -1; private dragX = 0; private dragY = 0;
  private plaqueT = 0;
  private hintLine = '';
  private lastHeatKey = '';
  private started = false;
  private readonly color = new THREE.Color();

  constructor(opts: ScavengerOptions) {
    super('scavenger-hunt', opts);
    const plan = opts.plan ?? (opts.daily ? generateDailyHunt(opts.facts, opts.daily, { length: opts.length, bounds: opts.bounds }) : generateHunt(opts.facts, this.seed, { length: opts.length, bounds: opts.bounds }));
    if (!plan) throw new Error('scavenger hunt: no usable places in the fact file');
    this.bounds = opts.bounds ?? UCLA_BOUNDS;
    this.hunt = new ScavengerHunt(plan, this.bounds);
    this.standIn = opts.standIn !== false;
    this.wantsCamera = this.standIn;
    this.pos = opts.startPos ? [opts.startPos[0], opts.startPos[1]] : [0, 0];
    this.speed = opts.walkSpeed ?? 15;

    const doc = this.ui.el.ownerDocument;
    this.clue = doc.createElement('div');
    this.clue.className = 'mg-clue';
    const heat = doc.createElement('div');
    heat.className = 'mg-heat';
    const bar = doc.createElement('div');
    bar.className = 'mg-bar';
    this.heatBar = doc.createElement('i');
    bar.append(this.heatBar);
    this.heatText = doc.createElement('span');
    heat.append(bar, this.heatText);
    this.ui.custom.append(this.clue, heat);
    this.hintBtn = this.ui.button('HINT', '', () => this.askHint());
    this.readBtn = this.ui.button('READ PLAQUE', 'E / Enter', () => this.read(), { primary: true });

    if (this.standIn) {
      const b = this.bounds;
      const ground = this.mesh(this.own(new THREE.PlaneGeometry(b.maxX - b.minX + 200, b.maxZ - b.minZ + 200)), this.lambert(0x7fae78), (b.minX + b.maxX) / 2, -0.05, (b.minZ + b.maxZ) / 2);
      ground.rotation.x = -Math.PI / 2;
      // every place a hunt could use gets the same anonymous plinth: the map gives nothing away
      const places = huntPlaces(opts.facts, plan.zone);
      const mat = this.lambert(0xffffff);
      this.plinths = new THREE.InstancedMesh(this.own(new THREE.BoxGeometry(5, 7, 5)), mat, Math.max(1, places.length));
      const m = new THREE.Matrix4();
      places.forEach((p, i) => { m.makeTranslation(p.pos[0], 3.5, p.pos[1]); this.plinths!.setMatrixAt(i, m); this.plinths!.setColorAt(i, this.color.setHex(0xd8dee8)); this.plinthIndex.set(p.id, i); });
      this.plinths.count = places.length;
      this.group.add(this.plinths);
      this.own(this.plinths);
      this.walker = new THREE.Group();
      this.mesh(this.own(new THREE.CapsuleGeometry(1.1, 2.6, 4, 10)), this.lambert(0x2774ae), 0, 2.4, 0, this.walker);
      this.mesh(this.own(new THREE.SphereGeometry(0.9, 12, 8)), this.lambert(0xffd100), 0, 5, 0, this.walker);
      this.group.add(this.walker);
      this.beacon = this.mesh(this.own(new THREE.CylinderGeometry(1.2, 1.2, 60, 10, 1, true)), this.basic(0x8ff0a4, { transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }), 0, 30, 0);
      this.beacon.visible = false;
      this.ui.hint('Walk with WASD / arrows or drag  ·  E reads the plaque when you are there  ·  H for a hint');
    } else this.ui.hint('Find the place, then read its plaque');
    this.renderClue(null);
    this.refreshHud();
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.takeCamera();
    this.hunt.start();
  }

  /** Real game: where the player is (zone coordinates). */
  setPlayer(x: number, z: number): void { if (Number.isFinite(x) && Number.isFinite(z)) { this.pos[0] = x; this.pos[1] = z; } }
  /** Real game: the player read the plaque / used the fact marker of this place. Returns true when it solved the clue. */
  readPlaque(placeId: string): boolean { return this.started && !this.result && this.plaqueT <= 0 && this.hunt.readPlaque(placeId).ok; }

  protected onInput(i: MiniInput): void {
    if (i.type === 'action') {
      if (i.name === 'move') { this.joy[0] = i.x ?? 0; this.joy[1] = i.y ?? 0; }
      else if (i.name === 'hint') this.askHint();
      else if (i.name === 'read') this.read();
      else if (i.name === 'next') this.plaqueT = Math.min(this.plaqueT, 0.01);
      return;
    }
    if (i.type === 'key') {
      if (i.phase !== 'down' || i.repeat) return;
      if (i.code === 'KeyE' || i.code === 'Enter') { if (this.plaqueT > 0) this.plaqueT = 0.01; else this.read(); }
      else if (i.code === 'KeyH') this.askHint();
      return;
    }
    if (!this.standIn) return;
    if (i.phase === 'down') { this.dragId = i.id; this.dragX = i.x; this.dragY = i.y; }
    else if (i.phase === 'move' && i.id === this.dragId) {
      const dx = (i.x - this.dragX) / 0.08, dy = (i.y - this.dragY) / 0.08, l = Math.hypot(dx, dy);
      this.joy[0] = l > 1 ? dx / l : dx; this.joy[1] = l > 1 ? dy / l : dy;
    } else if ((i.phase === 'up' || i.phase === 'cancel') && i.id === this.dragId) { this.dragId = -1; this.joy[0] = 0; this.joy[1] = 0; }
  }

  private askHint(): void {
    if (!this.started || this.result || this.plaqueT > 0) return;
    const h = this.hunt.hint(this.pos);
    if (!h) { this.ui.pop('No more hints', 0.5, 0.6, 'plain'); return; }
  }
  private read(): void {
    if (!this.started || this.result) return;
    if (this.plaqueT > 0) { this.plaqueT = 0.01; return; }
    const s = this.hunt.stop;
    if (s && this.hunt.canRead(this.pos)) this.hunt.readPlaque(s.placeId);
    else { this.ui.pop('Nothing to read here yet', 0.5, 0.62, 'plain'); this.host.sfx('ui-tap'); }
  }

  update(dt: number): void {
    const hunt = this.hunt;
    if (this.started && !this.result) {
      if (this.plaqueT > 0) {
        this.plaqueT -= dt;
        if (this.plaqueT <= 0) { if (hunt.done) this.result = hunt.result(true); else this.renderClue(hunt.stop); }
      } else {
        let dx = 0, dz = 0;
        if (this.botSkill !== null) { const d = huntBot(hunt, this.pos, this.botSkill, this.botRng, this.bot, dt, this.dir); dx = d[0]; dz = d[1]; }
        else if (this.standIn) {
          dx = this.joy[0] + (this.held('KeyD', 'ArrowRight') ? 1 : 0) - (this.held('KeyA', 'ArrowLeft') ? 1 : 0);
          dz = this.joy[1] + (this.held('KeyS', 'ArrowDown') ? 1 : 0) - (this.held('KeyW', 'ArrowUp') ? 1 : 0);
        }
        if (this.standIn && (dx || dz)) {
          const l = Math.max(1, Math.hypot(dx, dz));
          const b = this.bounds;
          this.pos[0] = Math.max(b.minX, Math.min(b.maxX, this.pos[0] + (dx / l) * this.speed * dt));
          this.pos[1] = Math.max(b.minZ, Math.min(b.maxZ, this.pos[1] + (dz / l) * this.speed * dt));
          if (this.walker) this.walker.rotation.y = Math.atan2(-dx, -dz);
        }
        this.consume(hunt.update(dt, this.pos));
      }
    }
    this.draw(dt);
  }

  private consume(events: HuntEvent[]): void {
    const ui = this.ui, host = this.host;
    for (const e of events) {
      switch (e.kind) {
        case 'clue': if (this.plaqueT <= 0) { this.renderClue(e.stop); host.sfx('clue-open'); } break;
        case 'proximity': {
          const warmer = ['cold', 'cool', 'warm', 'hot', 'burning'].indexOf(e.level) > ['cold', 'cool', 'warm', 'hot', 'burning'].indexOf(e.previous);
          host.sfx(warmer ? 'warmer' : 'colder');
          if (warmer && (e.level === 'hot' || e.level === 'burning')) ui.banner(PROXIMITY_TEXT[e.level], e.level === 'burning' ? 'red' : 'gold', 900);
          break;
        }
        case 'hint': this.hintLine = `Hint ${e.hint.level}: ${e.hint.text}  (-${e.hint.cost})`; this.renderClue(this.hunt.stop); host.sfx('hint'); break;
        case 'wrong-plaque': ui.pop('Not this one', 0.5, 0.6, 'plain'); break;
        case 'solved': this.showPlaque(e.stop, e.points); break;
        case 'finished': break;
      }
    }
  }

  private showPlaque(stop: HuntStop, points: number): void {
    const doc = this.clue.ownerDocument;
    this.plaqueT = this.botSkill !== null ? 0.6 : PLAQUE_SECONDS;
    this.hintLine = '';
    this.clue.className = 'mg-clue mg-plaque';
    this.clue.textContent = '';
    const h = doc.createElement('h4'); h.textContent = `Found it: ${stop.name}  ·  +${points}`;
    const b = doc.createElement('b'); b.textContent = stop.fact.title;
    const p = doc.createElement('p'); p.textContent = stop.fact.text;
    const src = doc.createElement('div'); src.className = 'mg-src';
    let host = '';
    try { host = new URL(stop.fact.sourceUrl).hostname; } catch { host = ''; }
    src.textContent = `${host ? `Source: ${host}  ·  ` : ''}tap READ PLAQUE to continue`;
    this.clue.append(h, b, p, src);
    this.host.sfx('plaque-read'); this.host.sfx('score-pop');
    this.ui.flash('#8ff0a4');
    this.ui.pop(`+${points}`, 0.5, 0.5, 'green');
    const idx = this.plinthIndex.get(stop.placeId);
    if (this.plinths && idx !== undefined) { this.plinths.setColorAt(idx, this.color.setHex(0xffd100)); this.plinths.instanceColor!.needsUpdate = true; }
    this.particles.burst(stop.pos[0], 8, stop.pos[1], 0xffd100, 40, 16, 1, stop.index + 1);
  }

  private renderClue(stop: HuntStop | null): void {
    const doc = this.clue.ownerDocument;
    this.clue.className = 'mg-clue';
    this.clue.textContent = '';
    if (!stop) { const p = doc.createElement('p'); p.textContent = 'The first clue appears when the hunt starts.'; this.clue.append(p); return; }
    const h = doc.createElement('h4'); h.textContent = `Clue ${stop.index + 1} of ${this.hunt.plan.stops.length}${this.hunt.plan.daily ? `  ·  daily hunt ${this.hunt.plan.daily}` : ''}`;
    const b = doc.createElement('b'); b.textContent = stop.clue.title;
    const p = doc.createElement('p'); p.textContent = stop.clue.text;
    this.clue.append(h, b, p);
    if (this.hintLine) { const hl = doc.createElement('div'); hl.className = 'mg-hintline'; hl.textContent = this.hintLine; this.clue.append(hl); }
  }

  abandon(): MiniResult { return this.result ?? this.hunt.result(false); }

  private refreshHud(): void {
    const hunt = this.hunt, ui = this.ui;
    ui.left(String(hunt.score), 'Score');
    ui.center(`${Math.min(hunt.index + 1, hunt.plan.stops.length)} / ${hunt.plan.stops.length}`, hunt.done ? 'All found' : `Worth ${hunt.stopValue}`);
    ui.right(`${Math.floor(hunt.t / 60)}:${String(Math.floor(hunt.t % 60)).padStart(2, '0')}`, 'Time');
    const pr = hunt.proximity;
    const key = `${pr.level}|${pr.trend}|${Math.round(pr.heat * 50)}`;
    if (key !== this.lastHeatKey) {
      this.lastHeatKey = key;
      this.heatBar.style.width = `${Math.round(Math.max(0.04, pr.heat) * 100)}%`;
      this.heatBar.style.backgroundColor = heatColor(pr.heat);
      this.heatText.textContent = proximityText(pr);
    }
    const can = this.plaqueT > 0 || hunt.canRead(this.pos);
    if (this.readBtn.disabled === can) this.readBtn.disabled = !can;
    const noHints = hunt.hintLevel >= 3 || this.plaqueT > 0;
    if (this.hintBtn.disabled !== noHints) this.hintBtn.disabled = noHints;
    const cost = HUNT.hintCost[Math.min(3, hunt.hintLevel + 1)]!;
    const sub = this.hintBtn.querySelector('small');
    const label = noHints ? 'none left' : `-${cost} pts`;
    if (sub && sub.textContent !== label) sub.textContent = label;
    else if (!sub) { const s = this.hintBtn.ownerDocument.createElement('small'); s.textContent = label; this.hintBtn.append(s); }
  }

  private draw(dt: number): void {
    this.refreshHud();
    this.particles.update(dt);
    if (!this.standIn || !this.walker) return;
    this.walker.position.set(this.pos[0], 0, this.pos[1]);
    const s = this.hunt.stop;
    if (this.beacon) {
      // the beacon only appears once the last hint has named the place
      this.beacon.visible = !!s && this.hunt.hintLevel >= 3;
      if (s) this.beacon.position.set(s.pos[0], 30, s.pos[1]);
    }
    if (!this.cameraOn) return;
    const cam = this.host.camera;
    fitFov(cam, 50);
    setCameraLocal(cam, this.group, this.pos[0], 95, this.pos[1] + 90, this.pos[0], 0, this.pos[1] - 12);
  }

  debug(): Record<string, unknown> {
    const h = this.hunt, s = h.stop;
    return { index: h.index, total: h.plan.stops.length, score: h.score, hintLevel: h.hintLevel, pos: [...this.pos], meters: h.proximity.meters, level: h.proximity.level, clue: s ? { title: s.clue.title, text: s.clue.text, fallback: s.clue.fallback } : null, target: s ? { placeId: s.placeId, pos: s.pos } : null, plaque: this.plaqueT > 0, done: this.result !== null, daily: h.plan.daily ?? null };
  }
}

export interface ScavengerApi { setPlayer(x: number, z: number): void; readPlaque(placeId: string): boolean; readonly hunt: ScavengerHunt }
export function createScavengerHunt(opts: ScavengerOptions): BaseMinigame & ScavengerApi { return new ScavengerMinigame(opts); }
