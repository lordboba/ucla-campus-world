// courtyards feature — the ground treatment and access of every courtyard in world/courtyards.json (built by
// tools/src/courtyards.ts; the loader has already cut the courts OSM lacks into their buildings and appended the
// court doors, courtyards/apply.ts):
//   - one merged mesh per zone (courtyards/ground.ts): paving / lawn slabs from the OSM features inside (in zones with
//     the aerial ground photo only what OSM maps, + the cut courts whose photo shows roof: no guessed ground), planters,
//     fountains, and the campus-plants DB trees of courts the lidar tree pass cannot see (holes / cuts);
//     trunks, planters and basins -> ZoneWorld.solids;
//   - OSM building passages into a court (tunnel=building_passage) -> a pair of "Walk through" interactables at the
//     two ends (the building's collision prism has no gap for them), so a mapped passage is a way in and out.
import type { Courtyard, CourtyardFile, ZoneId } from '../../../../shared/types.ts';
import * as THREE from 'three';
import { addCourtyard } from '../../courtyards/ground.ts';
import { GeomBuilder } from '../../pois/geom.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';

const OWNER = 'courtyards';
/** Where the interactable of a passage end stands: 3.5 m beyond `end`, away from the other end (OSM often has an entrance node AT the mouth, and doors get a head start). */
export const passageSpot = (end: [number, number], other: [number, number]): [number, number] => {
  const dx = end[0] - other[0], dz = end[1] - other[1], l = Math.hypot(dx, dz) || 1;
  return [end[0] + (dx / l) * 3.5, end[1] + (dz / l) * 3.5];
};

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const res = await fetch('./world/courtyards.json');
  if (!res.ok) throw new Error(`world/courtyards.json: HTTP ${res.status}`);
  const file = (await res.json()) as CourtyardFile;
  const built = new Map<ZoneId, { mesh: THREE.Mesh; triangles: number; courts: Courtyard[] }>();

  // ---- passages: "walk through" at both ends while the zone's exterior is the active scene
  const sync = (): void => {
    game.interactions.removeByOwner(OWNER);
    const ext = game.exterior();
    if (!ext || game.scenes.current !== ext) return;
    for (const c of built.get(game.state.zone)?.courts ?? []) {
      for (const p of c.passages) {
        const name = c.name ?? 'the courtyard';
        // out from each mouth: a building door at the mouth (doors get a head start) must not win the prompt there
        const [ox, oz] = passageSpot(p.outer, p.inner), [ix, iz] = passageSpot(p.inner, p.outer);
        game.interactions.add({ id: `courtyard:${p.osmId}:out`, kind: 'courtyard:passage', owner: OWNER, x: ox, z: oz, radius: 2.2, prompt: `Walk through the passage to ${name}`, data: { to: p.inner, from: p.outer } });
        game.interactions.add({ id: `courtyard:${p.osmId}:in`, kind: 'courtyard:passage', owner: OWNER, x: ix, z: iz, radius: 2.2, prompt: 'Walk out through the passage', data: { to: p.outer, from: p.inner } });
      }
    }
  };
  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (built.has(zone) || !scene) return;
    const courts = file.courtyards.filter((c) => c.zone === zone);
    const b = new GeomBuilder();
    const ground = (x: number, z: number): number => world.terrainAt(x, z);
    for (const c of courts) {
      const r = addCourtyard(b, c, ground, { plants: c.kind !== 'enclosed', lawn: !scene.terrain.ground, defaultGround: !scene.terrain.ground || c.kind === 'cut' });
      for (const t of r.trunks) {
        const n = 6, ring: [number, number][] = [];
        for (let k = 0; k < n; k++) ring.push([t.x + Math.cos((k / n) * Math.PI * 2) * t.r, t.z + Math.sin((k / n) * Math.PI * 2) * t.r]);
        const y = ground(t.x, t.z);
        world.solids.push({ ring, bottom: y - 1, top: y + 2.5 });
      }
    }
    const mesh = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
    mesh.name = 'courtyards'; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    scene.scene.add(mesh);
    built.set(zone, { mesh, triangles: b.triangles, courts });
    terrainService(ctx)?.sync(zone);
    sync();
  });

  game.bus.on('scene:changed', sync);
  game.bus.on('interact', (ev) => {
    if (ev.target.kind !== 'courtyard:passage') return;
    const { to, from } = ev.target.data as { to: [number, number]; from: [number, number] };
    // step out 4.5 m beyond the far end (past its own interactable's centre, so E does not bounce straight back)
    const dx = to[0] - from[0], dz = to[1] - from[1], l = Math.hypot(dx, dz) || 1;
    // the first spot beyond the mouth that is not inside a building (a passage can end against another wing)
    const col = game.exterior()?.collider;
    const d = [4.5, 3, 2, 1.2, 0.6].find((k) => !col || col.polyAt(to[0] + (dx / l) * k, to[1] + (dz / l) * k) < 0) ?? 0.6;
    // an explicit teleport for the server (net.markTeleport inside game.teleport): the walk-through is a jump of 10-30 m
    game.teleport(to[0] + (dx / l) * d, to[1] + (dz / l) * d);
    ev.handled = true;
  });

  Object.assign(ctx.testApi, {
    /** Courtyards of the current (or given) zone with their access: [{ id, name, kind, area, ground, passages, openPaths, doors, centroid }]. */
    courtyardList: (zone?: ZoneId) => (built.get(zone ?? game.state.zone)?.courts ?? []).map((c) => {
      let x = 0, z = 0;
      for (const p of c.ring) { x += p[0]; z += p[1]; }
      return { id: c.id, name: c.name ?? null, kind: c.kind, area: c.area, ground: c.ground, approximate: !!c.approximate, passages: c.passages, openPaths: c.openPaths, doors: c.doors, centroid: [x / c.ring.length, z / c.ring.length] };
    }),
    courtyardStats: (zone?: ZoneId) => { const z = built.get(zone ?? game.state.zone); return z ? { courts: z.courts.length, triangles: z.triangles, meshes: 1 } : null; },
  });
}
