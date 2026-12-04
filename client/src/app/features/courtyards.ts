// courtyards feature — the ground treatment and access of every courtyard in world/courtyards.json (built by
// tools/src/courtyards.ts; the loader has already cut the courts OSM lacks into their buildings and appended the
// court doors, courtyards/apply.ts):
//   - one merged mesh per zone (courtyards/ground.ts): paving / lawn slabs from the OSM features inside (in zones with
//     the aerial ground photo only what OSM maps, + the cut courts whose photo shows roof: no guessed ground), planters,
//     fountains, and the campus-plants DB trees of courts the lidar tree pass cannot see (holes / cuts);
//     trunks, planters and basins -> ZoneWorld.solids;
//   - OSM building passages into a court are real openings now (app/features/passages.ts + passages/apply.ts);
//   - a court door into a court with no other way out is sealed (courtyards/doorAccess.ts): no "Enter" prompt, never
//     used to leave the building (ExteriorScene.sealDoor). Checked on the live world, at most 3 ms per frame (a
//     step is one leave-spot grid cell or flood cell), once every feature has registered (or after 20 s), again
//     when the zone's solids / surfaces change; window.__game.courtDoors() / settleCourtDoors() for tests.
import type { Courtyard, CourtyardFile, ZoneId } from '../../../../shared/types.ts';
import * as THREE from 'three';
import { addCourtyard } from '../../courtyards/ground.ts';
import { GeomBuilder } from '../../pois/geom.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';
import { requireJson } from '../../data/json.ts';
import { checkCourtDoor, CourtDoorCheck, courtDoorsOf, sealedCourtDoors, type CourtDoor } from '../../courtyards/doorAccess.ts';
import { PLAYER_RADIUS } from '../../player/playerConst.ts';
import type { WalkWorld } from '../../world/walkFlood.ts';
import type { Collider } from '../../world/collision.ts';


export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const file = await requireJson<CourtyardFile>('world/courtyards.json'); // shared with world/loader.ts (data/json.ts)
  const built = new Map<ZoneId, { mesh: THREE.Mesh; triangles: number; courts: Courtyard[] }>();

  // ------------------------------------------------------------------ court doors with no way out
  const doorsOf = new Map<ZoneId, CourtDoor[]>();
  const checkedKey = new Map<ZoneId, string>();
  const worldKey = (zone: ZoneId): string => {
    const w = ctx.worlds.get(zone), ext = game.exterior(zone);
    return w && ext ? `${w.heightfield ? 'h' : 'f'}${w.surfaces.length}:${ext.collider.polys.length}` : '';
  };
  let job: { zone: ZoneId; key: string; doors: CourtDoor[]; col: Collider; check: CourtDoorCheck } | null = null;
  // the features add surfaces and solids while they register, each one changing the world key: the check waits
  // until they are all in (else it restarts again and again during load), then follows changes on the 3 s clock.
  // A feature whose register() never settles must not keep dead-end doors open all session: start after 20 s anyway.
  let featuresIn = false;
  const letIn = (): void => { if (!featuresIn) { featuresIn = true; clock = 3; } };
  void ctx.featuresReady.then(letIn);
  setTimeout(letIn, 20_000);
  function startDoorCheck(zone: ZoneId): void {
    if (!featuresIn) return;
    const key = worldKey(zone), courts = built.get(zone)?.courts, ext = game.exterior(zone);
    if (!key || !courts || !ext || checkedKey.get(zone) === key || (job?.zone === zone && job.key === key)) return;
    let doors = doorsOf.get(zone);
    if (!doors) doorsOf.set(zone, doors = courtDoorsOf(courts, game.zoneData(zone)?.buildings ?? []));
    const world = ctx.world(zone), col = ext.collider, tmp = { x: 0, z: 0 }, buildings = game.zoneData(zone)?.buildings ?? [];
    const walk: WalkWorld = { ground: (x, z) => world.groundAt(x, z, 'street'), blocked: (x, z, y) => { tmp.x = x; tmp.z = z; return col.resolveCircle(tmp, PLAYER_RADIUS, y); } };
    const check = new CourtDoorCheck(doors, (d) => checkCourtDoor(walk, d, buildings, (x, z, fromY) => world.groundAt(x, z, fromY ?? 'floor'), (x, z) => world.groundAt(x, z, 'top'), col));
    job = { zone, key, doors, col, check };
  }
  /** Runs the check for up to `budget` ms; seals / reopens the doors when it ends. */
  function stepDoorCheck(budget: number): void {
    const j = job, ext = j ? game.exterior(j.zone) : undefined;
    if (!j || !ext) { job = null; return; }
    // the exterior's collider was swapped under a running check: start over on the new one
    if (j.col !== ext.collider) { job = null; startDoorCheck(j.zone); return; }
    if (!j.check.step(budget)) return;
    job = null;
    checkedKey.set(j.zone, j.key);
    const seal = sealedCourtDoors(j.doors);
    for (const d of j.doors) ext.sealDoor(d.building.id, d.index, seal.has(`${d.building.id}:${d.index}`));
    lastCheck = { zone: j.zone, ms: Math.round(j.check.ms), steps: j.check.steps, doors: j.doors.length, sealed: j.doors.filter((d) => ext.sealedDoors.has(`${d.building.id}:${d.index}`)).length };
  }
  let lastCheck: { zone: ZoneId; ms: number; steps: number; doors: number; sealed: number } | null = null, clock = 0;
  game.addSystem((dt) => {
    if (job) stepDoorCheck(3);
    if ((clock += dt) < 3) return;
    clock = 0;
    const ext = game.exterior();
    if (ext && game.scenes.current === ext) startDoorCheck(game.state.zone); // solids / surfaces arrived or changed
  });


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
    startDoorCheck(zone);
  });

  Object.assign(ctx.testApi, {
    /** Courtyards of the current (or given) zone with their access: [{ id, name, kind, area, ground, passages, openPaths, doors, centroid }]. */
    courtyardList: (zone?: ZoneId) => (built.get(zone ?? game.state.zone)?.courts ?? []).map((c) => {
      let x = 0, z = 0;
      for (const p of c.ring) { x += p[0]; z += p[1]; }
      return { id: c.id, name: c.name ?? null, kind: c.kind, area: c.area, ground: c.ground, approximate: !!c.approximate, passages: c.passages, openPaths: c.openPaths, doors: c.doors, centroid: [x / c.ring.length, z / c.ring.length] };
    }),
    /** Court doors of the current (or given) zone: { buildingId, name, index, court, enter, leave, sealed } (null: not checked yet). */
    courtDoors: (zone?: ZoneId) => {
      const z = zone ?? game.state.zone, ext = game.exterior(z);
      return (doorsOf.get(z) ?? []).map((d) => ({ buildingId: d.building.id, name: d.building.name ?? null, index: d.index, court: d.court.id,
        enter: d.access?.enter ?? null, leave: d.access?.leave ?? null, sealed: !!ext?.sealedDoors.has(`${d.building.id}:${d.index}`) }));
    },
    /** Finish the court door check of the current zone now (it runs a few ms per frame in play); its stats. */
    settleCourtDoors: () => { featuresIn = true; startDoorCheck(game.state.zone); while (job) stepDoorCheck(Infinity); return lastCheck; },
    courtyardStats: (zone?: ZoneId) => { const z = built.get(zone ?? game.state.zone); return z ? { courts: z.courts.length, triangles: z.triangles, meshes: 1 } : null; },
  });
}
