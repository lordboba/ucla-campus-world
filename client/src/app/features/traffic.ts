// traffic feature — traffic signals, pedestrian signals, crosswalk paint and stop / give-way signs from OSM
// (world/street-furniture.json, tools/src/traffic.ts) through client/src/traffic:
//   place.ts   where poles / heads / paint / signs stand (from the road approaches OSM gives at each junction);
//   cycle.ts   the deterministic cycle from the shared server clock (same lights on every client, no networking);
//   build.ts   merged geometry; lamps are one mesh whose vertex colours are switched when a phase changes.
// Pole colliders are thin (0.3 m squares) so players do not snag. Ambient buses keep their closed-form timetable
// (ambient/busTraffic.ts) and do NOT stop at red: that timetable is what nextArrival() answers from.
// Service 'traffic': mayCross(x, z) for pedestrian NPCs (feature/campus-life) — data only, nothing calls it here.
import * as THREE from 'three';
import type { SignalIntersection, StreetCrossing, StreetFurnitureFile, ZoneId } from '../../../../shared/types.ts';
import { addPedHead, addPole, addSign, addStripe, setLamp, type LampSlots } from '../../traffic/build.ts';
import { approachGroups, cycleTime, groupOfDir, lightAt, walkAt, type Walk } from '../../traffic/cycle.ts';
import { placePedHeads, placePoles, placeSigns, placeStripes, signalisedCrossing } from '../../traffic/place.ts';
import { GeomBuilder } from '../../pois/geom.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';

export interface TrafficService {
  /** At a signalised crossing within `radius` m of (x, z): may pedestrians cross now? null = no signalised crossing there. */
  mayCross(x: number, z: number, radius?: number, zone?: ZoneId): boolean | null;
  /** Light of approach `i` of intersection `id` now. */
  light(id: string, i: number, zone?: ZoneId): 'green' | 'yellow' | 'red' | null;
}
export const trafficService = (ctx: AppContext): TrafficService | undefined => ctx.services.get('traffic') as TrafficService | undefined;

function signTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d')!;
  // STOP octagon (left cell)
  g.fillStyle = '#ffffff'; g.beginPath();
  for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; g.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62); }
  g.fill();
  g.fillStyle = '#c8102e'; g.beginPath();
  for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56); }
  g.fill();
  g.fillStyle = '#ffffff'; g.font = 'bold 34px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('STOP', 64, 66);
  // give-way: inverted triangle (right cell), no text
  g.fillStyle = '#c8102e'; g.beginPath(); g.moveTo(132, 12); g.lineTo(252, 12); g.lineTo(192, 120); g.fill();
  g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(152, 24); g.lineTo(232, 24); g.lineTo(192, 96); g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface ZoneTraffic {
  ints: SignalIntersection[]; crossings: StreetCrossing[];
  lampAttr: THREE.BufferAttribute; slots: LampSlots;
  poleLamps: { it: SignalIntersection; group: number; slots: number[] }[];
  pedLamps: { it: SignalIntersection; group: number; slots: number[] }[];
  group: THREE.Group; stats: { poles: number; pedHeads: number; stripes: number; signs: number; triangles: number };
  last: string;
}

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const res = await fetch('./world/street-furniture.json');
  if (!res.ok) throw new Error(`world/street-furniture.json: HTTP ${res.status}`);
  const file = (await res.json()) as StreetFurnitureFile;
  const zones = new Map<ZoneId, ZoneTraffic>();
  const tex = signTexture();
  const now = (): number => game.net.serverNow() / 1000;

  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (zones.has(zone) || !scene) return;
    const phone = ctx.quality === 'phone';
    const ground = (x: number, z: number): number => world.terrainAt(x, z);
    const ints = file.intersections.filter((i) => i.zone === zone);
    const crossings = file.crossings.filter((c) => c.zone === zone);
    const solid = new GeomBuilder(), lamps = new GeomBuilder(), paint = new GeomBuilder();
    const faces = { pos: [] as number[], uv: [] as number[] };
    const slots: LampSlots = { start: [], lit: [] };
    const poleLamps: ZoneTraffic['poleLamps'] = [], pedLamps: ZoneTraffic['pedLamps'] = [];
    const stats = { poles: 0, pedHeads: 0, stripes: 0, signs: 0, triangles: 0 };
    const byId = new Map(ints.map((i) => [i.id, i]));
    const thin = (x: number, z: number): void => { const y = ground(x, z), h = 0.15; world.solids.push({ ring: [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]], bottom: y - 1, top: y + 3 }); };
    for (const it of ints) {
      const groups = approachGroups(it);
      for (const p of placePoles(it)) {
        poleLamps.push({ it, group: groups[p.approach], slots: addPole(solid, lamps, slots, p, ground, phone) });
        thin(p.pos[0], p.pos[1]); stats.poles++;
      }
    }
    for (const c of crossings) {
      for (const s of placeStripes(c)) { addStripe(paint, s, ground); stats.stripes++; }
      const it = c.intersectionId ? byId.get(c.intersectionId) : undefined;
      if (!it || phone) continue;
      for (const h of placePedHeads(c)) { pedLamps.push({ it, group: groupOfDir(it, c.roadDir), slots: addPedHead(solid, lamps, slots, h, ground) }); thin(h.pos[0], h.pos[1]); stats.pedHeads++; }
    }
    for (const s of file.signs.filter((x) => x.zone === zone)) for (const p of placeSigns(s)) { addSign(solid, faces, p, ground); stats.signs++; }

    const group = new THREE.Group(); group.name = 'traffic';
    const solidMesh = new THREE.Mesh(solid.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }));
    const lampGeo = lamps.build();
    const lampMesh = new THREE.Mesh(lampGeo, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    const paintMesh = new THREE.Mesh(paint.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    for (const m of [solidMesh, lampMesh, paintMesh]) { m.matrixAutoUpdate = false; group.add(m); }
    paintMesh.receiveShadow = true;
    if (faces.pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(faces.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(faces.uv, 2));
      g.computeVertexNormals();
      const faceMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, transparent: false, roughness: 0.5, color: tex ? 0xffffff : 0xc8102e }));
      faceMesh.matrixAutoUpdate = false;
      group.add(faceMesh);
    }
    stats.triangles = solid.triangles + lamps.triangles + paint.triangles + faces.pos.length / 9;
    scene.scene.add(group);
    zones.set(zone, { ints, crossings, lampAttr: lampGeo.getAttribute('color') as THREE.BufferAttribute, slots, poleLamps, pedLamps, group, stats, last: '' });
    terrainService(ctx)?.sync(zone);
  });

  // lamps follow the cycle; colours are rewritten only when some light changed (string key of the states)
  let acc = 0;
  game.addSystem((dt) => {
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    const z = zones.get(game.state.zone);
    if (!z) return;
    const t = now();
    const states = z.poleLamps.map((p) => lightAt(p.group, cycleTime(p.it.id, t)));
    const walks = z.pedLamps.map((p) => walkAt(p.group, cycleTime(p.it.id, t)));
    const blink = Math.floor(t * 2) % 2 === 0;
    const key = states.join() + walks.join() + (walks.includes('flash') ? blink : '');
    if (key === z.last) return;
    z.last = key;
    const col = z.lampAttr.array as Float32Array;
    z.poleLamps.forEach((p, i) => { const s = states[i]; setLamp(col, z.slots, p.slots[0], s === 'red'); setLamp(col, z.slots, p.slots[1], s === 'yellow'); setLamp(col, z.slots, p.slots[2], s === 'green'); });
    z.pedLamps.forEach((p, i) => { const w: Walk = walks[i]; setLamp(col, z.slots, p.slots[0], w === 'walk'); setLamp(col, z.slots, p.slots[1], w === 'dont' || (w === 'flash' && blink)); });
    z.lampAttr.needsUpdate = true;
  });

  const service: TrafficService = {
    mayCross(x, z, radius = 6, zone = game.state.zone) {
      const zt = zones.get(zone);
      if (!zt) return null;
      let best: StreetCrossing | null = null, bd = radius;
      for (const c of zt.crossings) { const d = Math.hypot(c.pos[0] - x, c.pos[1] - z); if (d < bd && signalisedCrossing(c) && c.intersectionId) { bd = d; best = c; } }
      if (!best) return null;
      const it = zt.ints.find((i) => i.id === best!.intersectionId);
      return it ? walkAt(groupOfDir(it, best.roadDir), cycleTime(it.id, now())) === 'walk' : null;
    },
    light(id, i, zone = game.state.zone) {
      const it = zones.get(zone)?.ints.find((x) => x.id === id);
      return it && it.approaches[i] ? lightAt(approachGroups(it)[i], cycleTime(id, now())) : null;
    },
  };
  ctx.services.set('traffic', service);
  Object.assign(ctx.testApi, {
    /** Street furniture of the current zone: counts + triangles. */
    trafficStats: (zone?: ZoneId) => zones.get(zone ?? game.state.zone)?.stats ?? null,
    /** Signalised intersections of the current zone: [{ id, center, approaches: [{ name, dir, light }] }]. */
    trafficList: () => (zones.get(game.state.zone)?.ints ?? []).map((it) => ({ id: it.id, center: it.center, approaches: it.approaches.map((a, i) => ({ name: a.name ?? a.roadId, dir: a.dir, light: service.light(it.id, i) })) })),
    mayCross: (x: number, z: number) => service.mayCross(x, z),
  });
}
