// courtyards feature — the ground treatment and access of every courtyard in world/courtyards.json (built by
// tools/src/courtyards.ts; the loader has already cut the courts OSM lacks into their buildings and appended the
// court doors, courtyards/apply.ts):
//   - one merged mesh per zone (courtyards/ground.ts): paving / lawn slabs from the OSM features inside (in zones with
//     the aerial ground photo only what OSM maps, + the cut courts whose photo shows roof: no guessed ground), planters,
//     fountains, and the campus-plants DB trees of courts the lidar tree pass cannot see (holes / cuts);
//     trunks, planters and basins -> ZoneWorld.solids;
//   - OSM building passages into a court are real openings now (app/features/passages.ts + passages/apply.ts).
import type { Courtyard, CourtyardFile, ZoneId } from '../../../../shared/types.ts';
import * as THREE from 'three';
import { addCourtyard } from '../../courtyards/ground.ts';
import { GeomBuilder } from '../../pois/geom.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';


export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const res = await fetch('./world/courtyards.json');
  if (!res.ok) throw new Error(`world/courtyards.json: HTTP ${res.status}`);
  const file = (await res.json()) as CourtyardFile;
  const built = new Map<ZoneId, { mesh: THREE.Mesh; triangles: number; courts: Courtyard[] }>();

  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (built.has(zone) || !scene) return;
    const courts = file.courtyards.filter((c) => c.zone === zone);
    const b = new GeomBuilder();
    const ground = (x: number, z: number): number => world.terrainAt(x, z);
    for (const c of courts) {
      const r = addCourtyard(b, c, ground, { plants: c.kind !== 'enclosed', lawn: !scene.terrain.ground, defaultGround: !scene.terrain.ground || c.kind === 'cut' || !!c.groundApproximate });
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
