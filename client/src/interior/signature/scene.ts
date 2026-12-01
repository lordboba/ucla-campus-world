// SignatureScene: a hand-authored interior as a GameScene ("interior:<Building.id>",
// the same id as the generic interior, so multiplayer / guidance are unchanged).
// Every storey is built at once (the player walks the stairs); collision, ground
// height and the HUD space name come from the authored layout (nav.ts).
//
// It exposes the same surface InteriorSystem uses on InteriorScene: plan,
// floorPlan, floor, setFloor(), spots — plus space / guidance helpers.

import * as THREE from 'three';
import type { GameBus, Waypoint } from '../../core/events.ts';
import type { GameScene, SceneBounds } from '../../core/sceneManager.ts';
import type { LocalState } from '../../core/state.ts';
import type { InteractionSystem } from '../../player/interaction.ts';
import { TONE_MAPPING } from '../../world/grading.ts';
import type { FloorSpot, PortalDoor } from '../floorBuild.ts';
import type { InteriorSpotData } from '../interiorScene.ts';
import { interiorSceneId } from '../interiorScene.ts';
import { floorOf, type FloorPlan, type InteriorPlan } from '../plan.ts';
import { disposeTree, faceYaw, signMesh, signTexture } from '../signs.ts';
import { centroidOf, inwardNormal, nearestEdge, type Vec2 } from './geom.ts';
import type { SignatureWorld } from './nav.ts';
import { Batch, boxGeo } from './render/batch.ts';
import { LightRig } from './render/lighting.ts';
import { MaterialKit } from './render/materials.ts';
import { buildPart } from './render/parts.ts';
import { buildOpenings, buildSpace, buildStair, type ShellCtx, type SigQuality } from './render/shell.ts';
import type { SignatureLayout, SpaceRec } from './types.ts';

/**
 * Quality from the game's graphics settings (perf/settings.ts QualitySettings, InteriorHost.perf): preset
 * phone -> low, laptop -> medium, desktop -> high; shadows off (also ?shadows=0) caps it at medium. No settings
 * (unit tests) = high.
 */
export function signatureQuality(settings?: { preset?: string; shadows?: number } | null): SigQuality {
  let level: SigQuality['level'] = settings?.preset === 'phone' ? 'low' : settings?.preset === 'laptop' ? 'medium' : 'high';
  if (settings && !settings.shadows && level === 'high') level = 'medium';
  return { level, lights: level === 'low' ? 2 : level === 'medium' ? 4 : 6, shafts: level !== 'low' };
}

/** A FloorSpot with the floor height it belongs to (interactables are 2D: only spots near the player's level are registered). */
export type SigSpot = FloorSpot & { y: number };

/** Title of the fact that marks a space built without a plan or photo of the real room. */
export const APPROX_FACT = /^Approximate\b/;
/** True when a space is an approximation (carries an "Approximate …" fact). */
export const approximateSpace = (s: { facts: readonly { title: string }[] }): boolean => s.facts.some((f) => APPROX_FACT.test(f.title));

export interface SpaceInfo { id: string; name: string; floor: number; y: number; center: Vec2; facts: number }

export class SignatureScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly toneMapping = TONE_MAPPING;
  readonly bounds: SceneBounds;
  readonly spots: SigSpot[] = [];
  floorPlan: FloorPlan;
  /** Space the player stands in (null in a stairwell gap). */
  space: SpaceRec | null = null;
  /** Test / screenshot camera: first person at eye height, yaw (0 = north) and pitch (rad, + = up). */
  viewOverride: { yaw: number; pitch: number } | null = null;
  private root = new THREE.Group();
  private kit = new MaterialKit();
  private rig: LightRig;
  private highlights = new Map<string, THREE.Mesh>();
  private active = false;
  private band = '';
  private bandTimer = 0;
  private pulse = 0;
  private offWaypoint: (() => void) | null = null;
  private seenFacts = new Set<string>();
  private byId: Map<string, SpaceRec>;
  private guideCache: { key: string; dist: Int32Array } | null = null;
  private portalStands = new Map<string, { x: number; y: number; z: number; yaw: number }>();
  /** Triangle / draw statistics of the build (tests). */
  readonly stats: { meshes: number; triangles: number; seats: number; lights: number; buildMs: number };

  constructor(readonly layout: SignatureLayout, readonly plan: InteriorPlan, readonly world: SignatureWorld, private bus: GameBus, private state: LocalState, private interactions: InteractionSystem, readonly quality: SigQuality = signatureQuality(), private portals: readonly PortalDoor[] = []) {
    const t0 = performance.now();
    this.id = interiorSceneId(plan.buildingId);
    this.scene.name = this.id;
    this.scene.background = new THREE.Color('#14110e');
    this.byId = new Map(layout.spaces.map((s) => [s.id, s]));
    this.floorPlan = floorOf(plan, plan.entryFloor) ?? plan.floors[0];

    // ---- geometry ----
    const batch = new Batch(this.kit);
    const lowestY = Math.min(...layout.spaces.map((s) => s.y));
    const ctx: ShellCtx = { batch, kit: this.kit, L: layout, q: quality, lowestY, lights: [], root: this.root };
    for (const s of layout.spaces) buildSpace(ctx, s);
    for (const st of layout.stairs) buildStair(ctx, st, this.byId.get(st.from)?.floor ?? 1);
    buildOpenings(ctx);
    for (const p of layout.parts) { const s = this.byId.get(p.space); if (s) buildPart(ctx, s, p.spec); }
    this.buildDoors(ctx);
    batch.build(this.root);

    // ---- lights ----
    const cand = [...layout.lights, ...ctx.lights];
    this.rig = new LightRig(cand, quality.lights);
    this.scene.add(this.rig.group, this.root);
    this.root.traverse((o) => {
      o.matrixAutoUpdate = false; o.updateMatrix();
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (m && m.isMeshBasicMaterial && m.map && !m.vertexColors) m.toneMapped = false; // signs stay readable
    });

    // ---- spots ----
    this.buildSpots();
    const b = world.nav;
    this.bounds = { minX: b.minX - 1, maxX: b.minX + b.nx * b.cell + 1, minZ: b.minZ - 1, maxZ: b.minZ + b.nz * b.cell + 1 };
    let tris = 0, meshes = 0, seats = 0;
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const g = m.geometry, n = (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
      tris += n * inst; if (o.name === 'seats') seats += inst;
    });
    this.stats = { meshes, triangles: Math.round(tris), seats, lights: cand.length, buildMs: Math.round(performance.now() - t0) };
  }

  get collider(): SignatureWorld['collider'] { return this.world.collider; }
  get floor(): number { return this.floorPlan.floor; }

  /** Ground under (x, z) for the player's current feet height (stairs, tiers, galleries). */
  groundAt(x: number, z: number): number {
    const y = this.state.pos[1];
    return this.world.surfaces.ground(x, z, y)?.h ?? y;
  }

  /** Only changes which storey counts as "current" (all storeys exist); InteriorSystem moves the player. */
  setFloor(floor: number): boolean {
    const fp = floorOf(this.plan, floor);
    if (!fp) return false;
    this.floorPlan = fp;
    return true;
  }

  /** Recompute the current space / storey from a position. Returns true when the space changed. */
  locatePlayer(x: number, y: number, z: number): boolean {
    const g = this.world.surfaces.ground(x, z, y + 0.05);
    const id = g ? g.surface.spaceAt(x, z) : null;
    const s = id ? this.byId.get(id) ?? null : null;
    if (s === this.space) return false;
    this.space = s;
    if (s) {
      const fp = floorOf(this.plan, s.floor);
      if (fp) this.floorPlan = fp;
      this.collider.ceilY = s.ceiling.kind === 'none' ? Infinity : s.y + s.height + (s.ceiling.kind === 'dome' || s.ceiling.kind === 'barrel' || s.ceiling.kind === 'groin' || s.ceiling.kind === 'rib' ? 3 : 0);
      // "Approximate layout/space" notes are not toasted (nearly every secondary room has one and they cover
      // the view); the HUD label marks those spaces "(approx.)" instead (approximateSpace()).
      if (this.active) for (const f of s.facts) {
        if (APPROX_FACT.test(f.title)) continue;
        const key = `${s.id}|${f.title}`;
        if (this.seenFacts.has(key)) continue;
        this.seenFacts.add(key);
        this.bus.emit('ui:toast', { text: `${f.title} — ${f.text}`, ms: 6500 });
      }
    }
    return true;
  }

  // ------------------------------------------------------------------ building pieces
  private buildDoors(ctx: ShellCtx): void {
    const frameGeo = new THREE.BoxGeometry(1.5, 2.5, 0.1);
    const frameMat = new THREE.MeshBasicMaterial({ color: '#ffd100', transparent: true, opacity: 0.85, toneMapped: false });
    const pm = ctx.kit.plain();
    for (const d of this.layout.doors) {
      const s = this.byId.get(d.space)!, n = d.normal, face: Vec2 = [d.at[0] + n[0] * s.wallT, d.at[1] + n[1] * s.wallT];
      const yaw = Math.atan2(n[0], n[1]), base = new THREE.Matrix4().makeRotationY(yaw).setPosition(face[0], d.y, face[1]);
      ctx.batch.group = `f${s.floor}`;
      const M = (x: number, y: number, z: number): THREE.Matrix4 => base.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
      ctx.batch.add(pm, boxGeo(1.36, 2.36, 0.08), { m: M(0, 1.18, 0.03), color: '#3b2a1c', ao: null });
      ctx.batch.add(pm, boxGeo(1.12, 2.2, 0.06), { m: M(0, 1.1, 0.06), color: '#7a5230', ao: null });
      ctx.batch.add(pm, boxGeo(0.28, 0.55, 0.02), { m: M(-0.22, 1.55, 0.1), color: '#bfd9ea', ao: null });
      ctx.batch.add(pm, boxGeo(0.07, 0.15, 0.06), { m: M(0.42, 1.05, 0.11), color: '#d9b45a', ao: null });
      const c = d.classroom;
      const tex = signTexture([
        { text: c.room, size: 72, weight: 800, color: '#12304d', wrap: false, align: 'center' },
        { text: [c.capacity ? `${c.capacity} seats` : '', c.type ?? 'Classroom'].filter(Boolean).join(' · '), size: 26, weight: 600, color: '#3a3f47', wrap: false, align: 'center', gap: 2 },
      ], { width: 384, height: 176, background: '#f7f4ea', border: '#2774ae', vcenter: true });
      const sg = signMesh(tex, 0.95, 0.44);
      const p = new THREE.Vector3(-1.05, 1.7, 0.04).applyMatrix4(base);
      sg.position.copy(p); sg.rotation.y = faceYaw(n[0], n[1]); this.root.add(sg);
      const hl = new THREE.Mesh(frameGeo, frameMat);
      hl.position.copy(new THREE.Vector3(0, 1.25, 0.04).applyMatrix4(base)); hl.rotation.y = yaw;
      hl.visible = false; hl.name = `highlight:${c.id}`;
      this.root.add(hl); this.highlights.set(c.id, hl);
    }
  }

  private buildSpots(): void {
    for (const fp of this.plan.floors) for (const d of fp.doors) {
      const o = d.out!;
      this.spots.push({ kind: 'door', x: o.x, z: o.z, y: o.y, radius: 1.3, prompt: `Enter room ${d.label} (${d.sub})`, door: d });
    }
    this.layout.entrances.forEach((e, i) => {
      const exit = this.plan.exits[i];
      this.spots.push({ kind: 'exit', x: e.at[0] + e.inward[0] * 1.0, z: e.at[1] + e.inward[1] * 1.0, y: e.y, radius: 1.5, prompt: e.label, exit });
    });
    if (this.plan.floors.length > 1) for (const l of this.layout.lifts) {
      this.spots.push({ kind: 'elevator', x: l.at[0], z: l.at[1], y: l.y, radius: 1.3, prompt: 'Elevator — choose a floor' });
      // doors on the nearest wall (when there is one within 2.5 m), sign above them
      const s = this.byId.get(l.space)!, e = nearestEdge(s.pts, l.at[0], l.at[1]);
      if (e.d > 2.5) continue;
      const a = s.pts[e.index], c = s.pts[(e.index + 1) % s.pts.length], t = e.s / (e.len || 1), n = inwardNormal(a, c);
      const fx = a[0] + (c[0] - a[0]) * t + n[0] * s.wallT, fz = a[1] + (c[1] - a[1]) * t + n[1] * s.wallT, yaw = Math.atan2(n[0], n[1]);
      const door = new THREE.Group();
      const steel = new THREE.MeshLambertMaterial({ color: '#a9b0b8' }), dark = new THREE.MeshLambertMaterial({ color: '#2a2f36' });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.3, 0.06), dark); frame.position.set(0, 1.15, 0.03);
      const l1 = new THREE.Mesh(new THREE.BoxGeometry(0.86, 2.1, 0.04), steel); l1.position.set(-0.44, 1.05, 0.07);
      const l2 = l1.clone(); l2.position.x = 0.44;
      const tex = signTexture([{ text: 'Elevator', size: 44, weight: 800, color: '#ffffff', wrap: false, align: 'center' }], { width: 256, height: 80, background: '#2a2f36', vcenter: true });
      const m = signMesh(tex, 1.1, 0.34);
      (m.material as THREE.MeshBasicMaterial).toneMapped = false;
      m.position.set(0, 2.55, 0.04);
      door.add(frame, l1, l2, m);
      door.position.set(fx, s.y, fz); door.rotation.y = yaw;
      door.traverse((o) => o.updateMatrix());
      this.root.add(door);
    }
    for (const p of this.layout.plaques) this.spots.push({ kind: 'plaque', x: p.at[0], z: p.at[1], y: p.y, radius: 1.4, prompt: `Read: ${p.fact.title}`, fact: p.fact });
    this.buildPortals();
  }

  /**
   * Doors that lead out of the building into something else (InteriorSystem.addPortal: the utility tunnels'
   * basement door). The authored plan has no place for them, so each becomes a floor hatch with a sign on a quiet
   * walkable spot of its storey, near the storey's anchor (lift / stair landing) and clear of every other spot.
   */
  private buildPortals(): void {
    for (const p of this.portals) {
      const fp = floorOf(this.plan, p.floor) ?? this.plan.floors[0];
      const at = this.quietSpot(fp.elevator.x, fp.y, fp.elevator.z);
      if (!at) continue;
      const g = new THREE.Group();
      g.name = `portal:${p.id}`;
      const dark = new THREE.MeshLambertMaterial({ color: '#2a2f36' }), stripe = new THREE.MeshBasicMaterial({ color: '#ffd100', toneMapped: false });
      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 1.1), dark); plate.position.y = 0.025;
      g.add(plate);
      for (const [dx, dz, w, d] of [[0, -0.6, 1.3, 0.1], [0, 0.6, 1.3, 0.1], [-0.6, 0, 0.1, 1.3], [0.6, 0, 0.1, 1.3]] as const) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), stripe); b.position.set(dx, 0.03, dz); g.add(b);
      }
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.5, 0.08), dark); post.position.set(-0.75, 0.75, -0.75);
      const tex = signTexture([
        { text: p.label, size: 46, weight: 800, color: '#ffffff', wrap: false, align: 'center' },
        ...(p.lines ?? []).slice(0, 2).map((text) => ({ text, size: 22, weight: 600, color: '#e8e2d0', wrap: true, align: 'center' as const, gap: 2 })),
      ], { width: 448, height: 150, background: '#2a2f36', border: '#ffd100', vcenter: true });
      const sign = signMesh(tex, 1.2, 0.4, true);
      (sign.material as THREE.MeshBasicMaterial).toneMapped = false;
      sign.position.set(-0.75, 1.65, -0.75); sign.rotation.y = at.yaw + Math.PI; // faces the player standing at the hatch
      g.add(post, sign);
      g.position.set(at.x, at.y, at.z);
      g.traverse((o) => o.updateMatrix());
      this.root.add(g);
      this.spots.push({ kind: 'portal', x: at.x, z: at.z, y: at.y, radius: 1.3, prompt: p.prompt, portal: p });
      this.portalStands.set(p.id, at);
    }
  }

  /** Where the player stands at a portal hatch (InteriorSystem.placeAtPortal); null when the scene has no such portal. */
  portalStand(portalId: string): { x: number; y: number; z: number; yaw: number } | null { return this.portalStands.get(portalId) ?? null; }

  /**
   * A walkable point on the level of (x, y, z) with ~0.7 m of free floor around it, at least `clear` metres from
   * every spot registered so far, reachable from an exit; the one nearest to (x, z). yaw faces back to (x, z).
   */
  quietSpot(x: number, y: number, z: number, clear = 2.6): { x: number; y: number; z: number; yaw: number } | null {
    const info = this.plan.infoSpot;
    return quietSpot(this.world, info ? [...this.spots, { kind: 'plaque', ...info }] : this.spots, x, y, z, clear);
  }

  /** Register the spots of the player's level band (interactables are 2D). */
  private registerBand(y: number, force = false): void {
    const near = this.spots.filter((s) => Math.abs(s.y - y) < 1.8);
    const key = near.map((s) => this.spots.indexOf(s)).join(',');
    if (!force && key === this.band) return;
    this.band = key;
    this.interactions.removeByOwner(this.id);
    for (const spot of near) {
      const i = this.spots.indexOf(spot);
      const kind = spot.kind === 'door' ? 'int:door' : spot.kind === 'exit' ? 'int:exit' : spot.kind === 'elevator' ? 'int:elevator' : spot.kind === 'portal' ? 'int:portal' : 'int:plaque';
      const fl = this.byIdFloor(spot);
      const data: InteriorSpotData = { buildingId: this.plan.buildingId, floor: fl, spot };
      this.interactions.add({ id: `${this.id}:${fl}:${spot.door?.key ?? spot.portal?.id ?? `${spot.kind}${i}`}`, kind, owner: this.id, x: spot.x, z: spot.z, radius: spot.radius, prompt: spot.prompt, data });
    }
  }
  private byIdFloor(spot: SigSpot): number { return spot.door?.floor ?? this.floorPlan.floor; }

  // ------------------------------------------------------------------ GameScene
  enter(): void {
    this.active = true;
    this.band = '';
    const p = this.state.pos;
    this.locatePlayer(p[0], p[1], p[2]);
    this.registerBand(p[1], true);
    this.rig.update(0, p[0], p[1], p[2], true);
    this.offWaypoint = this.bus.on('waypoint:changed', ({ waypoint }) => this.showWaypoint(waypoint));
    this.showWaypoint(this.state.waypoint);
  }

  exit(): void {
    this.active = false;
    this.interactions.removeByOwner(this.id);
    this.offWaypoint?.(); this.offWaypoint = null;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, px: number, pz: number): void {
    const py = this.state.pos[1];
    if (this.viewOverride) { camera.position.set(px, py + 1.6, pz); camera.rotation.set(this.viewOverride.pitch, this.viewOverride.yaw, 0, 'YXZ'); }
    this.locatePlayer(px, py, pz);
    this.rig.update(dt, px, py, pz);
    this.bandTimer -= dt;
    if (this.bandTimer <= 0) { this.bandTimer = 0.25; this.registerBand(py); }
    this.pulse += dt;
    const first = this.highlights.values().next().value as THREE.Mesh | undefined;
    if (first) (first.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.sin(this.pulse * 5);
  }

  private showWaypoint(w: Waypoint | null): void {
    for (const h of this.highlights.values()) h.visible = false;
    const h = w?.classroomId ? this.highlights.get(w.classroomId) : undefined;
    if (h) { h.visible = true; h.updateMatrix(); }
  }

  // ------------------------------------------------------------------ queries (InteriorSystem / tests)
  spaces(): SpaceInfo[] {
    return this.layout.spaces.map((s) => ({ id: s.id, name: s.name, floor: s.floor, y: s.y, center: centroidOf(s.pts), facts: s.facts.length }));
  }

  /** A walkable standing point inside a space (nearest free nav node to its centre). */
  standIn(spaceId: string): { x: number; y: number; z: number } | null {
    const s = this.byId.get(spaceId);
    if (!s) return null;
    const nav = this.world.nav, c = centroidOf(s.pts);
    let best = -1, bestD = Infinity;
    for (let k = 0; k < nav.nodeCount; k++) {
      if (!nav.free[k]) continue;
      const [kind, i] = nav.surfaceOf(k);
      if (kind !== 'space' || this.layout.spaces[i] !== s) continue;
      const p = nav.pos(k), d = Math.hypot(p.x - c[0], p.z - c[1]);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best >= 0 ? this.world.nav.pos(best) : null;
  }

  /**
   * Next point on the walking route from the player to a classroom door (key = Classroom.id) or the
   * nearest exit (key = 'exit'): ~`ahead` metres along a shortest path; null when unreachable.
   */
  routeTo(key: string, x: number, y: number, z: number, ahead = 7): { x: number; y: number; z: number; remaining: number } | null {
    const nav = this.world.nav;
    if (!this.guideCache || this.guideCache.key !== key) {
      const targets: number[] = [];
      if (key === 'exit') for (const s of this.spots) { if (s.kind === 'exit') targets.push(nav.freeNodeNear(s.x, s.z, s.y, 1)); }
      else { const s = this.spots.find((p) => p.door?.key === key); if (s) targets.push(nav.freeNodeNear(s.x, s.z, s.y, 1)); }
      this.guideCache = { key, dist: nav.bfs(targets.filter((t) => t >= 0), true) };
    }
    const from = nav.freeNodeNear(x, z, y, 1.2);
    if (from < 0) return null;
    const dist = this.guideCache.dist;
    if (dist[from] < 0) return null;
    const to = nav.descend(dist, from, Math.round(ahead / nav.cell));
    const p = nav.pos(to);
    return { ...p, remaining: dist[from] * nav.cell };
  }

  dispose(): void {
    this.interactions.removeByOwner(this.id);
    this.offWaypoint?.(); this.offWaypoint = null;
    this.scene.remove(this.root, this.rig.group);
    disposeTree(this.root);
    this.kit.dispose();
  }
}

/** See SignatureScene.quietSpot (pure: compat.ts uses it for the plan's info-plaque spot). */
export function quietSpot(world: SignatureWorld, spots: readonly { kind: string; x: number; z: number; y?: number }[], x: number, y: number, z: number, clear = 2.6): { x: number; y: number; z: number; yaw: number } | null {
  const nav = world.nav;
  const exits: number[] = [];
  for (const s of spots) if (s.kind === 'exit') { const k = nav.freeNodeNear(s.x, s.z, s.y ?? y, 1); if (k >= 0) exits.push(k); }
  const dist = exits.length ? nav.bfs(exits, true) : null;
  const freeAt = (px: number, pz: number, h: number): boolean => { const k = nav.nodeAt(px, pz, h + 0.05); return k >= 0 && !!nav.free[k] && Math.abs(nav.h[k] - h) < 0.06; };
  const R = 0.7;
  let best: { x: number; y: number; z: number } | null = null, bestD = Infinity;
  for (let k = 0; k < nav.nodeCount; k++) {
    if (!nav.free[k] || Math.abs(nav.h[k] - y) > 0.06 || nav.surfaceOf(k)[0] !== 'space' || (dist && dist[k] < 0)) continue;
    const p = nav.pos(k), d = Math.hypot(p.x - x, p.z - z);
    if (d >= bestD || d < 1.2) continue;
    if (spots.some((s) => Math.abs((s.y ?? y) - y) < 1.8 && Math.hypot(s.x - p.x, s.z - p.z) < clear)) continue;
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) ok = freeAt(p.x + Math.cos((a * Math.PI) / 4) * R, p.z + Math.sin((a * Math.PI) / 4) * R, p.y);
    if (!ok) continue;
    best = p; bestD = d;
  }
  return best ? { ...best, yaw: Math.atan2(-(x - best.x), -(z - best.z)) } : null;
}
