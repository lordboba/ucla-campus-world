// passages feature — what world/passages.json adds on top of the openings the loader already cut (passages/apply.ts:
// the building masses beside / over each opening are what buildings.ts draws and solids.ts collides, so players walk,
// ride and drive through):
//   - a portal frame at every mouth (jambs + lintel in a darker shade of the building's colour), clearance from the data;
//   - warm soffit lights every ~5 m inside the opening (emissive, no light sources: cheap), brighter at night;
//   - for the underpass (Strathmore Place under Parking Structure 8): transverse beams under the deck as well.
// Buildings a hand-made landmark model draws (Passage.modelled) get no frame: their model is the look, only their
// collision is opened. One merged mesh + one light mesh per zone.
import * as THREE from 'three';
import type { Building, Passage, PassageFile, ZoneId } from '../../../../shared/types.ts';
import { GeomBuilder } from '../../pois/geom.ts';
import { carveGrid, passageCuts } from '../../passages/carve.ts';
import { addFloorSlab, floorsSurfaceAt, raisedFloors } from '../../passages/floor.ts';
import { buildingBaseColor } from '../../world/buildings.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { skyService } from './sky.ts';

const c = new THREE.Color();
const paint = (b: GeomBuilder, hex: string, k = 1): void => { c.set(hex); b.rgb(c.r * k, c.g * k, c.b * k); };

function inRing(x: number, z: number, ring: readonly [number, number][]): boolean {
  let s = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) s = !s;
  }
  return s;
}

/** Geometry of one passage: frames (solid builder) and lights (light builder). Exported for tests. */
export function addPassage(solid: GeomBuilder, lights: GeomBuilder, p: Passage, byId: ReadonlyMap<string, Building>, baseY: (b: Building) => number, ground: (x: number, z: number) => number): void {
  const modelled = new Set(p.modelled ?? []);
  const hw = p.width / 2;
  for (const m of p.mouths) {
    const b = byId.get(m.buildingId);
    if (!b || modelled.has(b.id)) continue;
    const y0 = p.kind === 'underpass' ? ground(m.pos[0], m.pos[1]) : baseY(b);
    const col = buildingBaseColor(b);
    paint(solid, col, 0.72);
    const ox = m.out[0], oz = m.out[1], rx = -oz, rz = ox;           // right of looking out
    const yaw = Math.atan2(ox, oz);
    const fx = m.pos[0] + ox * 0.15, fz = m.pos[1] + oz * 0.15;      // frame just proud of the wall
    for (const s of [-1, 1]) solid.box(fx + rx * (hw + 0.2) * s, y0 + p.clearance / 2, fz + rz * (hw + 0.2) * s, 0.4, p.clearance, 0.5, yaw);
    solid.box(fx, y0 + p.clearance + 0.3, fz, p.width + 0.8, 0.6, 0.5, yaw);
  }
  // lights (+ beams under a deck) along the stretch of the line under the buildings
  const rings = p.buildingIds.map((id) => byId.get(id)).filter((b): b is Building => !!b && !modelled.has(b.id)).map((b) => ({ b, ring: b.footprint as [number, number][] }));
  if (!rings.length) return;
  let acc = 2.5;
  for (let i = 1; i < p.line.length; i++) {
    const a = p.line[i - 1], q = p.line[i], l = Math.hypot(q[0] - a[0], q[1] - a[1]);
    if (l < 1e-3) continue;
    const ux = (q[0] - a[0]) / l, uz = (q[1] - a[1]) / l, yaw = Math.atan2(ux, uz);
    for (let s = acc; s < l; s += 5) {
      const x = a[0] + ux * s, z = a[1] + uz * s;
      const hit = rings.find((r) => inRing(x, z, r.ring));
      if (!hit) continue;
      const y0 = p.kind === 'underpass' ? ground(x, z) : baseY(hit.b);
      lights.rgb(1, 0.86, 0.6);
      lights.box(x, y0 + p.clearance - 0.06, z, Math.min(1.2, p.width * 0.4), 0.08, 0.5, yaw);
      if (p.kind === 'underpass') { paint(solid, '#8d877c'); solid.box(x, y0 + p.clearance + 0.25, z, p.width, 0.5, 0.6, yaw + Math.PI / 2); }
    }
    acc = Math.max(0, (acc - l) % 5);
  }
}

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const res = await fetch('./world/passages.json');
  if (!res.ok) throw new Error(`world/passages.json: HTTP ${res.status}`);
  const file = (await res.json()) as PassageFile;
  // bridge ways on an underpass deck: the POI layer must not rebuild them at street level (app/features/pois.ts)
  ctx.services.set('passages', { onStructure: file.onStructure ?? [] });
  const built = new Map<ZoneId, { passages: Passage[]; lights: THREE.MeshBasicMaterial; triangles: number }>();
  const carvers: (() => void)[] = [];
  let carveAcc = 0;
  game.addSystem((dt) => { carveAcc += dt; if (carveAcc >= 0.5) { carveAcc = 0; for (const c of carvers) c(); } });

  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (built.has(zone) || !scene) return;
    const passages = file.passages.filter((p) => p.zone === zone);
    if (!passages.length) return;
    const byId = new Map(world.zone.buildings.map((b) => [b.id, b]));
    const solid = new GeomBuilder(), lights = new GeomBuilder();
    for (const p of passages) addPassage(solid, lights, p, byId, (b) => world.buildingBaseY(b), (x, z) => world.terrainAt(x, z));
    // raised floors (passages above the sagging lidar ground inside their building): walked + drawn as a slab
    const floors = raisedFloors(passages);
    for (const f of floors) addFloorSlab(solid, f, (x, z) => world.terrainAt(x, z), [0.62, 0.6, 0.56]);
    if (floors.length) world.surfaces.push((x, z, fromY) => floorsSurfaceAt(floors, x, z, fromY));
    const group = new THREE.Group();
    group.name = 'passages';
    const frames = new THREE.Mesh(solid.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }));
    frames.castShadow = true; frames.receiveShadow = true; frames.matrixAutoUpdate = false;
    const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const lamp = new THREE.Mesh(lights.build(), lightMat);
    lamp.matrixAutoUpdate = false;
    group.add(frames, lamp);
    scene.scene.add(group);
    built.set(zone, { passages, lights: lightMat, triangles: solid.triangles + lights.triangles });
    // collision: carve the openings out of every solid added by others (landmark solids / walls, model solids, POI
    // walls) now and whenever more arrive (features push ZoneWorld.solids into the grid later: terrain.ts sync)
    const cuts = passageCuts(passages, (x, z) => world.terrainAt(x, z));
    let done = 0;
    const carve = (): void => { const n = scene.collider.polys.length; if (n > done) { carveGrid(scene.collider, cuts, done); done = scene.collider.polys.length; } };
    carve();
    carvers.push(carve);
  });

  // lamps: dim by day, bright at night (the soffit is in shade anyway)
  game.addSystem(() => {
    const z = built.get(game.state.zone), sky = skyService(ctx)?.state;
    if (!z || !sky) return;
    const k = 0.55 + 0.45 * (1 - sky.daylight);
    z.lights.color.setRGB(k, k, k);
  });

  Object.assign(ctx.testApi, {
    /** Passages of the current (or given) zone: [{ id, kind, name, buildingIds, width, clearance, mouths, modelled, approximate }]. */
    passageList: (zone?: ZoneId) => (built.get(zone ?? game.state.zone)?.passages ?? []).map((p) => ({
      id: p.id, kind: p.kind, name: p.name ?? null, buildingIds: p.buildingIds, width: p.width, clearance: p.clearance, mouths: p.mouths, line: p.line, modelled: p.modelled ?? [], approximate: !!p.approximate,
    })),
    passageStats: (zone?: ZoneId) => { const z = built.get(zone ?? game.state.zone); return z ? { passages: z.passages.length, triangles: z.triangles, meshes: 2 } : null; },
  });
}
