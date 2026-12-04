// siteLandmarks feature — the FREE-STANDING landmark models of the lit exterior layer: GLB + manifest pairs whose
// manifest has no buildingId (world/landmarks/<slug>.json; today the Bruin Bear, the Inverted Fountain, Janss Steps
// and the Murphy Sculpture Garden). The exterior scene (world/exteriorScene.ts) only places landmarks that stand in
// for a building of the zone; these are placed here from the table in landmarks/glbSites.ts (offset, base height,
// terrain cut-outs), with the exterior layer's own loader (world/landmarks.ts loadLandmarkModel). Nothing authored
// is changed: models, manifests and the terrain files are used as they are.
// Per site: model in the scene (fetched when the camera comes within 260-600 m — 40 % of the draw distance — and
// freed 150 m further out; removed when the "Landmark models" setting is off),
// manifest solids -> ZoneWorld.solids (switched off in place while the model is not shown), manifest ramps ->
// ZoneWorld.surfaces (Janss Steps, the fountain basin), terrain cut-outs (the fountain basin and its well: a
// discard in the terrain material, patched at run time), water materials (ucla_water / ucla_foam / ucla_waterfall:
// the authored material stays, only its texture coordinates move — inward flow for the Inverted Fountain), and an
// info card per sculpture (title + artist) on interaction.
// Our procedural versions (app/features/landmarks.ts) step aside through landmarks/supersede.ts and come back when
// the setting is off or a model fails to load; registry entry, fact plaque position and grapple points are ours
// either way. Also here: the player faces Powell Library from the quad when the game starts (world/loader.ts SPAWN_OVERRIDES).
//
// NEXT BATCH (no code needed unless noted):
//   - Kerckhoff Hall, Drake Stadium (building landmarks, manifest.buildingId set): the exterior scene loads them,
//     hides the extrusion, adds their solids and serves their ramps; our Drake model steps aside by building id
//     (supersede.ts GLB_RULES). Drake's stands are walkable through OUR surfaceAt unless the manifest brings ramps
//     over the same ground — check that with the real manifest, as was done here for Janss Steps.
//   - Rose Bowl GLB (zone 'rosebowl'): the bowl in that zone is NOT one of the zone's extrusions — it is the base
//     rosebowl module's StadiumModel (client/src/rosebowl), which draws the stadium, owns its collision and the
//     walkable stands (ExteriorScene.baseSurface) and feeds ctx.services 'rosebowl' (stadium.model / baseY, plus the
//     sections / goalPosts / sectionAt extras added in app/features/landmarks.ts, used by the halftime field-goal
//     and Game Day quests). The next integrator must: (1) give the manifest buildingId 'relation/1640891' or add a
//     GLB_SITES entry (zone-aware: this file handles every zone); (2) hide the base module's stadium MESHES while
//     the GLB is shown but KEEP its StadiumModel for baseSurface (walkable rows), collision, sections and goal posts
//     — unless the manifest carries ramps for every seating tier, which a bowl cannot express with axis-aligned
//     ramps; (3) check the GLB's field level against stadium.baseY (goal-post heights are derived from it).
import * as THREE from 'three';
import type { ZoneId } from '../../../../shared/types.ts';
import { GLB_UNAVAILABLE, siteBaseY, siteCutRects, siteFor, siteSolids, siteSurface, type GlbSite, type SiteManifestLike } from '../../landmarks/glbSites.ts';
import { LANDMARKS, disposeModel, loadLandmarkModel, type Landmark } from '../../world/landmarks.ts';
import { SPAWN_OVERRIDES } from '../../world/loader.ts';
import { reloadOnContextLoss } from '../../world/gpuRelease.ts';
import { worldQuality } from '../../world/worldQuality.ts';
import type { AppContext, WorldSolid, ZoneWorld } from '../context.ts';
import { infoCard } from './interiorsPlus.ts';
import { landmarksService, setSolidsEnabled } from './landmarks.ts';
import { terrainService } from './terrain.ts';

interface Manifest extends SiteManifestLike { slug: string; name: string; stats?: { triangles?: number; glb_mb?: number } }
const manifests = import.meta.glob<Manifest>(['../../world/landmarks/*.json', '!../../world/landmarks/rose_bowl.json'], { eager: true, import: 'default' });

interface Water { mat: THREE.MeshStandardMaterial; kind: 'water' | 'foam' | 'waterfall'; dir: number; flow: { t: { value: number } } | null }
interface Placed {
  site: GlbSite; manifest: Manifest; lm: Landmark; zone: ZoneId;
  baseY: number;
  solids: WorldSolid[]; heights: [number, number][];
  surface: ((x: number, z: number) => number | undefined) | null;
  group: THREE.Group | null; loading: boolean; failed: boolean;
  triangles: number; meshes: number; textures: number;
  water: Water[];
  /** Centre and radius of what the manifest places (zone coordinates), for the load distance. */
  center: [number, number]; radius: number;
}

/**
 * Models are fetched when the camera comes within loadDistance() of them and freed again 150 m further out: the four
 * models hold about 200 MB of textures between them (the sculpture garden alone 110 MB), far too much to keep for a
 * statue 600 m away. Collision and walkable surfaces do not depend on the model being loaded.
 */
const loadDistance = (drawDistance: number): number => Math.min(600, Math.max(260, drawDistance * 0.4));
const UNLOAD_EXTRA = 150;

export interface SiteLandmarksService {
  /** Free-standing GLB landmarks of a zone: { slug, landmarkId, shown, loaded, baseY }. */
  sites(zone?: ZoneId): ReadonlyArray<{ slug: string; landmarkId: string; name: string; shown: boolean; loaded: boolean; baseY: number; offset: [number, number]; center: [number, number]; radius: number }>;
  /** Where a new player appears and what they look at (zone coordinates). */
  spawnView(zone: ZoneId): { spawn: [number, number]; lookAt: [number, number]; yaw: number } | null;
}
export const siteLandmarksService = (ctx: AppContext): SiteLandmarksService | undefined => ctx.services.get('siteLandmarks') as SiteLandmarksService | undefined;

const PLAQUE_OWNER = 'siteLandmarks:plaques';
const GARDEN = 'Franklin D. Murphy Sculpture Garden';
const MAX_HOLES = 4, MAX_RECTS = 12;

/** Yaw (0 = north / -z, positive towards west) that faces from a to b. */
const yawTo = (a: readonly [number, number], b: readonly [number, number]): number => Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));

export function register(ctx: AppContext): void {
  const { game } = ctx;
  // landmark and tree models keep their vertices on the GPU only (world/gpuRelease.ts): a lost WebGL context would
  // leave them invisible, so the page loads again then
  reloadOnContextLoss(game.renderer.domElement);
  const placed = new Map<ZoneId, Placed[]>();
  const shown = (p: Placed): boolean => game.perf.settings.landmarkModels && !p.failed;

  // ------------------------------------------------------------------ terrain cut-outs
  /** One uniform per zone, shared by that zone's terrain materials: (x, z, radius) per hole; radius 0 = none. */
  const holeUniforms = new Map<ZoneId, { value: THREE.Vector3[] }>();
  /** (x0, x1, z0, z1) per rectangle; x1 < x0 = none. */
  const rectUniforms = new Map<ZoneId, { value: THREE.Vector4[] }>();
  const NO_RECT = [1, 0, 1, 0] as const;
  const patchGround = (zone: ZoneId): { value: THREE.Vector3[] } | null => {
    const scene = game.exterior(zone);
    if (!scene) return null;
    let u = holeUniforms.get(zone);
    if (!u) holeUniforms.set(zone, u = { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector3()) });
    const uniform = u;
    let ru = rectUniforms.get(zone);
    if (!ru) rectUniforms.set(zone, ru = { value: Array.from({ length: MAX_RECTS }, () => new THREE.Vector4(...NO_RECT)) });
    const rects = ru;
    scene.scene.getObjectByName('ground')?.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      // the terrain material (world/ground.ts terrainMaterial): unlit, carries the area tint
      if (!mat || Array.isArray(mat) || !mat.isMeshBasicMaterial || !mat.userData.areaTint || mat.userData.siteHoles) return;
      mat.userData.siteHoles = true;
      const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey;
      mat.onBeforeCompile = (sh, renderer) => {
        compile.call(mat, sh, renderer);
        sh.uniforms.siteHoles = uniform; sh.uniforms.siteRects = rects;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vSiteXZ;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSiteXZ = (modelMatrix * vec4(position, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nuniform vec3 siteHoles[${MAX_HOLES}];\nuniform vec4 siteRects[${MAX_RECTS}];\nvarying vec2 vSiteXZ;`)
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
for (int i = 0; i < ${MAX_HOLES}; i++) { if (distance(vSiteXZ, siteHoles[i].xy) < siteHoles[i].z) discard; }
for (int i = 0; i < ${MAX_RECTS}; i++) { vec4 sr = siteRects[i]; if (vSiteXZ.x > sr.x && vSiteXZ.x < sr.y && vSiteXZ.y > sr.z && vSiteXZ.y < sr.w) discard; }`);
      };
      mat.customProgramCacheKey = () => `${key.call(mat)}:site-holes`;
      mat.needsUpdate = true;
    });
    return uniform;
  };
  const syncHoles = (zone: ZoneId): void => {
    const list = placed.get(zone) ?? [];
    if (!list.some((p) => p.site.holes?.length || p.site.cutRamps || p.site.cutRects?.length)) return;
    const u = patchGround(zone);
    if (!u) return;
    let n = 0;
    for (const v of u.value) v.set(0, 0, 0);
    // cut only under a model that is really there (never a hole with nothing in it)
    for (const p of list) if (shown(p) && p.group) for (const h of p.site.holes ?? []) if (n < MAX_HOLES) u.value[n++].set(h.center[0], h.center[1], h.radius);
    const ru = rectUniforms.get(zone)!;
    let k = 0;
    for (const v of ru.value) v.set(...NO_RECT);
    for (const p of list) if (shown(p) && p.group) for (const r of siteCutRects(p.manifest, p.site)) if (k < MAX_RECTS) ru.value[k++].set(r[0], r[1], r[2], r[3]);
  };

  // ------------------------------------------------------------------ water
  const setupWater = (p: Placed, group: THREE.Group): void => {
    const seen = new Set<THREE.Material>();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const kind = m.name === 'ucla_water' ? 'water' : m.name === 'ucla_foam' ? 'foam' : m.name === 'ucla_waterfall' ? 'waterfall' : null;
        if (!kind || seen.has(m)) continue;
        seen.add(m);
        const mat = m as THREE.MeshStandardMaterial;
        for (const t of [mat.map, mat.normalMap]) if (t) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; }
        const pos = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv');
        let dir = 1, flow: Water['flow'] = null;
        if (pos && uv && kind === 'waterfall') {
          // which way is down in texture space: the sign of cov(v, y)
          let my = 0, mv = 0, c = 0;
          for (let i = 0; i < pos.count; i++) { my += pos.getY(i); mv += uv.getY(i); }
          my /= pos.count; mv /= pos.count;
          for (let i = 0; i < pos.count; i++) c += (pos.getY(i) - my) * (uv.getY(i) - mv);
          dir = c >= 0 ? 1 : -1;
        }
        if (pos && uv && kind === 'water' && p.site.flowTo && mat.map) {
          // least-squares affine map (x, z) -> (u, v): when the texture is laid flat over the basin, a world
          // direction has a constant direction in texture space and the surface can flow towards the well
          const n = pos.count;
          let sx = 0, sz = 0, su = 0, sv = 0;
          for (let i = 0; i < n; i++) { sx += pos.getX(i); sz += pos.getZ(i); su += uv.getX(i); sv += uv.getY(i); }
          sx /= n; sz /= n; su /= n; sv /= n;
          let xx = 0, xz = 0, zz = 0, xu = 0, zu = 0, xv = 0, zv = 0, uu = 0, vv = 0;
          for (let i = 0; i < n; i++) {
            const x = pos.getX(i) - sx, z = pos.getZ(i) - sz, a = uv.getX(i) - su, b = uv.getY(i) - sv;
            xx += x * x; xz += x * z; zz += z * z; xu += x * a; zu += z * a; xv += x * b; zv += z * b; uu += a * a; vv += b * b;
          }
          const det = xx * zz - xz * xz;
          if (Math.abs(det) > 1e-9 && uu + vv > 1e-9) {
            const j00 = (xu * zz - zu * xz) / det, j01 = (zu * xx - xu * xz) / det, j10 = (xv * zz - zv * xz) / det, j11 = (zv * xx - xv * xz) / det;
            const explained = (j00 * xu + j01 * zu + j10 * xv + j11 * zv) / (uu + vv);
            if (explained > 0.9) {
              const t = { value: 0 }, to = new THREE.Vector2(p.site.flowTo[0], p.site.flowTo[1]), jac = new THREE.Matrix3().set(j00, j01, 0, j10, j11, 0, 0, 0, 1);
              flow = { t };
              mat.onBeforeCompile = (sh) => {
                sh.uniforms.siteFlowT = t; sh.uniforms.siteFlowTo = { value: to }; sh.uniforms.siteFlowJ = { value: jac };
                sh.vertexShader = sh.vertexShader
                  .replace('#include <common>', '#include <common>\nvarying vec2 vSiteFlowXZ;')
                  .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSiteFlowXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
                // two samples half a cycle apart, each sliding 1.2 m towards the well and cross-faded where it wraps
                sh.fragmentShader = sh.fragmentShader
                  .replace('#include <common>', '#include <common>\nuniform float siteFlowT;\nuniform vec2 siteFlowTo;\nuniform mat3 siteFlowJ;\nvarying vec2 vSiteFlowXZ;')
                  .replace('#include <map_fragment>', `#ifdef USE_MAP
  vec2 sfd = siteFlowTo - vSiteFlowXZ; float sfl = length(sfd); sfd = sfl > 1e-3 ? sfd / sfl : vec2(0.0);
  vec2 sfuv = (siteFlowJ * vec3(sfd, 0.0)).xy * 1.2;
  float sp0 = fract(siteFlowT), sp1 = fract(siteFlowT + 0.5);
  vec4 sampledDiffuseColor = mix(texture2D(map, vMapUv - sfuv * (sp0 - 0.5)), texture2D(map, vMapUv - sfuv * (sp1 - 0.5) + vec2(0.37, 0.61)), abs(2.0 * sp0 - 1.0));
  diffuseColor *= sampledDiffuseColor;
#endif`);
              };
              mat.customProgramCacheKey = () => 'site-flow';
              mat.needsUpdate = true;
            }
          }
        }
        p.water.push({ mat, kind, dir, flow });
      }
    });
  };
  const wrap = (v: number): number => v - Math.floor(v);
  const animate = (p: Placed, dt: number, time: number): void => {
    for (const w of p.water) {
      const map = w.mat.map, nm = w.mat.normalMap;
      if (w.kind === 'waterfall') {
        // the sheet falls: the pattern moves towards lower y
        if (map) map.offset.y = wrap(map.offset.y + w.dir * dt * 0.9);
        if (nm) nm.offset.y = wrap(nm.offset.y + w.dir * dt * 0.9);
      } else if (w.kind === 'foam') {
        if (map) map.offset.set(Math.cos(time * 1.7) * 0.03, Math.sin(time * 2.3) * 0.03);
        if (nm) nm.offset.set(Math.sin(time * 1.3) * 0.04, Math.cos(time * 1.9) * 0.04);
      } else {
        if (w.flow) w.flow.t.value = wrap(w.flow.t.value + dt * 0.3);
        else if (map) map.offset.set(wrap(map.offset.x + dt * 0.012), wrap(map.offset.y + dt * 0.007));
        // ripples: the normal detail drifts a little either way
        if (nm) nm.offset.set(Math.sin(time * 0.31) * 0.06, Math.cos(time * 0.23) * 0.06);
      }
    }
  };

  // ------------------------------------------------------------------ models
  const count = (p: Placed, g: THREE.Object3D): void => {
    let tris = 0, meshes = 0;
    const tex = new Set<THREE.Texture>();
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      meshes++;
      tris += (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position')?.count ?? 0) / 3;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const s = mat as THREE.MeshStandardMaterial;
        for (const t of [s.map, s.normalMap, s.aoMap, s.roughnessMap, s.metalnessMap, s.emissiveMap]) if (t) tex.add(t);
      }
    });
    p.triangles = Math.round(tris); p.meshes = meshes; p.textures = tex.size;
  };
  const unload = (p: Placed): void => {
    if (!p.group) return;
    p.group.removeFromParent();
    disposeModel(p.group);
    p.group = null; p.water = [];
  };
  const camPos = new THREE.Vector3();
  /** Distance from the camera to the edge of a site. */
  const distanceTo = (p: Placed): number => { game.camera.getWorldPosition(camPos); return Math.hypot(camPos.x - p.center[0], camPos.z - p.center[1]) - p.radius; };
  const load = (p: Placed): void => {
    if (p.group || p.loading || !shown(p)) return;
    p.loading = true;
    const wq = worldQuality(game.perf.settings);
    loadLandmarkModel(p.lm, wq.anisotropy, p.lm.url, wq.landmarkTextureSize, p).then((group) => {
      p.loading = false;
      const scene = game.exterior(p.zone);
      if (!scene || !shown(p) || p.group || distanceTo(p) > loadDistance(worldQuality(game.perf.settings).drawDistance) + UNLOAD_EXTRA) { disposeModel(group); return; }
      group.name = `landmark:${p.site.slug}`;
      group.position.set(p.site.offset[0], p.baseY, p.site.offset[1]);
      group.updateMatrix();
      group.updateMatrixWorld(true);
      p.group = group;
      count(p, group);
      setupWater(p, group);
      scene.scene.add(group);
      syncHoles(p.zone);
    }).catch((err) => {
      p.loading = false; p.failed = true;
      GLB_UNAVAILABLE.add(p.lm.url);
      console.warn(`[siteLandmarks] ${p.lm.url} failed to load; using the procedural ${p.site.landmarkId} instead`, err);
      apply(p.zone);
      landmarksService(ctx)?.reinstall(p.zone);
    });
  };

  /** Bring a zone in line with the settings: models, their solids, cut-outs, plaques. */
  function apply(zone: ZoneId): void {
    const scene = game.exterior(zone);
    if (!scene) return;
    for (const p of placed.get(zone) ?? []) {
      setSolidsEnabled(scene.collider, p.solids, p.heights, shown(p));
      if (!shown(p)) unload(p);
    }
    syncHoles(zone);
    plaques();
  }

  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id;
    if (placed.has(zone)) return;
    const list: Placed[] = [];
    for (const key of Object.keys(manifests).sort()) {
      const m = manifests[key], site = m.zone === zone ? siteFor(m) : undefined, lm = LANDMARKS.find((l) => l.url === m.url);
      if (!site || !lm) continue;
      const baseY = siteBaseY(site, world.terrainAt);
      const solids: WorldSolid[] = siteSolids(m, site, baseY).map((s) => ({ ring: s.ring, holes: s.holes, bottom: s.bottom, top: s.top }));
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      const grow = (ax: number, bx: number, az: number, bz: number): void => { x0 = Math.min(x0, ax); x1 = Math.max(x1, bx); z0 = Math.min(z0, az); z1 = Math.max(z1, bz); };
      for (const s of solids) for (const q of s.ring) grow(q[0], q[0], q[1], q[1]);
      for (const r of m.ramps) grow(r.x0 + site.offset[0], r.x1 + site.offset[0], r.z0 + site.offset[1], r.z1 + site.offset[1]);
      for (const h of site.holes ?? []) grow(h.center[0] - h.radius, h.center[0] + h.radius, h.center[1] - h.radius, h.center[1] + h.radius);
      if (site.covers) grow(site.covers[0], site.covers[1], site.covers[2], site.covers[3]);
      if (!Number.isFinite(x0)) { const sp = world.zone.spawn; grow(sp[0], sp[0], sp[1], sp[1]); }
      list.push({
        site, manifest: m, lm, zone, baseY, solids, heights: solids.map((s) => [s.bottom, s.top] as [number, number]),
        surface: siteSurface(m, site, baseY), group: null, loading: false, failed: false, triangles: 0, meshes: 0, textures: 0, water: [],
        center: [(x0 + x1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, z1 - z0) / 2,
      });
    }
    placed.set(zone, list);
    if (!list.length) return;
    for (const p of list) world.solids.push(...p.solids);
    // one provider per zone: the ramps of the models that are shown (steps, landings, the fountain basin)
    world.surfaces.push((x, z) => {
      let best: number | undefined;
      for (const p of list) {
        if (!p.surface || !shown(p)) continue;
        const y = p.surface(x, z);
        if (y !== undefined && (best === undefined || y > best)) best = y;
      }
      return best;
    });
    // a model that covers its ground completely (Janss Steps): its own surface is walked on where the lidar ground
    // pokes a little through it — the terrain there is not drawn (cutRamps), so nobody should stand on it
    const wins = list.filter((p) => p.surface && p.site.surfaceWins);
    if (wins.length) {
      const ground = world.groundAt;
      world.groundAt = (x, z, fromY) => {
        const g = ground(x, z, fromY);
        for (const p of wins) {
          if (!shown(p)) continue;
          const s = p.surface!(x, z);
          if (s !== undefined && g > s && g - s < p.site.surfaceWins! && g <= world.terrainAt(x, z) + 1e-6) return s;
        }
        return g;
      };
    }
    terrainService(ctx)?.sync(zone);
    apply(zone);
  });

  game.bus.on('quality:changed', ({ settings, previous }) => {
    // a new texture size cap (preset change): free the models; they come back at the new size on the next distance check
    if (worldQuality(settings).landmarkTextureSize !== worldQuality(previous).landmarkTextureSize) {
      for (const [zone, list] of placed) { for (const p of list) unload(p); syncHoles(zone); }
    }
    if (settings.landmarkModels === previous.landmarkModels) return;
    for (const zone of placed.keys()) apply(zone);
  });

  // models are fetched after the zone has drawn a few frames (like the exterior layer's own landmark models)
  let frames = 0, time = 0, lodAcc = 1;
  game.addSystem((dt) => {
    const ext = game.exterior();
    if (!ext || game.scenes.current !== ext) { frames = 0; return; }
    const list = placed.get(game.state.zone);
    if (!list?.length) return;
    if (frames < 4) { frames++; return; }
    time = (time + dt) % 3600;
    lodAcc += dt;
    if (lodAcc >= 0.5) {
      lodAcc = 0;
      const reach = loadDistance(worldQuality(game.perf.settings).drawDistance);
      let changed = false;
      for (const p of list) {
        const d = distanceTo(p);
        if (!p.group) { if (d < reach) load(p); }
        else if (d > reach + UNLOAD_EXTRA) { unload(p); changed = true; }
      }
      if (changed) syncHoles(game.state.zone);
    }
    // water only moves when somebody is near enough to see it
    for (const p of list) if (p.group && p.water.length && distanceTo(p) < 220) animate(p, dt, time);
  });

  // ------------------------------------------------------------------ sculpture plaques (info card on E)
  interface PlaqueData { title: string; artist?: string; text?: string; verified?: boolean; standIn: boolean }
  function plaques(): void {
    game.interactions.removeByOwner(PLAQUE_OWNER);
    const ext = game.exterior(), zone = game.state.zone;
    if (!ext || game.scenes.current !== ext) return;
    for (const p of placed.get(zone) ?? []) {
      if (!shown(p) || !p.site.works) continue;
      p.site.works.forEach((w, i) => {
        // reach: from anywhere round the piece's plinth
        let r = 2.6;
        for (const s of p.manifest.solids) if (w.pos[0] >= s[0] - 0.5 && w.pos[0] <= s[1] + 0.5 && w.pos[1] >= s[2] - 0.5 && w.pos[1] <= s[3] + 0.5) r = Math.max(r, Math.hypot(s[1] - s[0], s[3] - s[2]) / 2 + 1.9);
        const data: PlaqueData = { title: w.title, artist: w.artist, verified: w.verified, standIn: true };
        game.interactions.add({ id: `${PLAQUE_OWNER}:${p.site.slug}:${i}`, kind: 'sculpture-plaque', owner: PLAQUE_OWNER, x: w.pos[0], z: w.pos[1], radius: r, prompt: `Read the plaque: ${w.title}`, data });
      });
    }
    // our procedural pieces (the campus artworks outside the garden; all of them while the models are off)
    for (const q of landmarksService(ctx)?.sculpturePlaques(zone) ?? []) {
      const data: PlaqueData = { title: q.text.split('\n')[0] || 'Artwork', text: q.text, standIn: true };
      game.interactions.add({ id: `${PLAQUE_OWNER}:poi:${q.id}`, kind: 'sculpture-plaque', owner: PLAQUE_OWNER, x: q.pos[0], z: q.pos[2], radius: 2.2, prompt: `Read the plaque: ${data.title}`, data });
    }
  }
  game.bus.on('scene:changed', () => plaques());
  game.bus.on('interact', (ev) => {
    if (ev.handled || ev.target.kind !== 'sculpture-plaque') return;
    const d = ev.target.data as PlaqueData;
    const inGarden = ev.target.id.includes(':sculpture_garden:');
    infoCard(ctx).show({
      title: d.title,
      subtitle: d.artist ?? (d.text?.split('\n').slice(1).join(' · ') || undefined),
      rows: inGarden ? [['Where', GARDEN]] : undefined,
      note: `The model is an original abstract stand-in, not a copy of the artwork.${inGarden && d.verified === false ? ' Its place in the garden is approximate.' : ''}`,
    });
    ev.handled = true;
  });
  // the procedural pieces are rebuilt on a preset change (after this event's other listeners ran)
  game.bus.on('quality:changed', () => { queueMicrotask(plaques); });

  // ------------------------------------------------------------------ spawn: face Powell Library from the quad
  const spawnView = (zone: ZoneId): { spawn: [number, number]; lookAt: [number, number]; yaw: number } | null => {
    const o = SPAWN_OVERRIDES[zone];
    return o ? { spawn: o.spawn, lookAt: o.lookAt, yaw: yawTo(o.spawn, o.lookAt) } : null;
  };
  game.bus.on('game:started', () => {
    // after the other Play listeners: bus/travel.ts scatters each player onto a 1.2 - 2 m ring around the spawn
    // (bus/landing.ts scatterSpot), so aim from where they actually stand
    queueMicrotask(() => {
      const v = spawnView(game.state.zone), pos = game.state.pos;
      // only somebody still standing where they appeared (not a restored position)
      if (v && !game.state.interior && Math.hypot(pos[0] - v.spawn[0], pos[2] - v.spawn[1]) < 2.5) game.player.face(yawTo([pos[0], pos[2]], v.lookAt));
    });
  });

  const service: SiteLandmarksService = {
    sites: (zone = game.state.zone) => (placed.get(zone) ?? []).map((p) => ({ slug: p.site.slug, landmarkId: p.site.landmarkId, name: p.manifest.name, shown: shown(p), loaded: !!p.group, baseY: p.baseY, offset: [p.site.offset[0], p.site.offset[1]] as [number, number], center: p.center, radius: p.radius })),
    spawnView,
  };
  ctx.services.set('siteLandmarks', service);

  // ------------------------------------------------------------------ window.__game test helpers
  const listLandmarks = ctx.testApi.listLandmarks as (() => Array<Record<string, unknown>>) | undefined;
  const siteOf = (id: string, zone: ZoneId): Placed | undefined => (placed.get(zone) ?? []).find((p) => p.site.landmarkId === id || (id === 'sculpture-garden' && p.site.landmarkId === 'sculptures'));
  Object.assign(ctx.testApi, {
    /** listLandmarks() of the landmarks feature plus, per entry, glb: { slug, shown, loaded, triangles, baseY, offset } | null. */
    listLandmarks: () => (listLandmarks?.() ?? []).map((l) => {
      const p = siteOf(String(l.id), l.zone as ZoneId);
      return { ...l, glb: p && !l.indoor ? { slug: p.site.slug, shown: shown(p), loaded: !!p.group, triangles: p.triangles, baseY: p.baseY, offset: p.site.offset } : null };
    }),
    /**
     * What stands at every outdoor landmark right now: [{ id, name, zone, source: 'glb' | 'procedural' | 'base' | 'none',
     * loaded, triangles, meshes, textures, slug, baseY, offset, solids (collision prisms switched on), ramps, holes }].
     * 'glb' covers both the free-standing models placed here and the building landmarks of the exterior scene.
     */
    landmarkModelInfo: () => (listLandmarks?.() ?? []).filter((l) => !l.indoor).map((l) => {
      const zone = l.zone as ZoneId, id = String(l.id), p = siteOf(id, zone);
      if (p && shown(p)) {
        return {
          id, name: l.name, zone, source: 'glb', loaded: !!p.group, triangles: p.group ? p.triangles : p.manifest.stats?.triangles ?? 0, meshes: p.meshes, textures: p.textures,
          slug: p.site.slug, baseY: p.baseY, offset: p.site.offset, solids: p.solids.filter((s) => s.top > -1e8).length, ramps: p.manifest.ramps.length,
          holes: p.group ? (p.site.holes?.length ?? 0) + siteCutRects(p.manifest, p.site).length : 0, water: p.water.map((w) => `${w.kind}${w.flow ? ':flow' : ''}`),
        };
      }
      const glb = l.model === 'exterior-layer';
      return {
        id, name: l.name, zone, source: glb ? 'glb' : l.model === 'ours' ? 'procedural' : l.model === 'base' ? 'base' : 'none',
        loaded: glb ? !!game.exterior(zone)?.scene.getObjectByName(`landmark:${String(l.buildingId)}`) : !!l.built, triangles: Number(l.triangles ?? 0), meshes: Number(l.meshes ?? 0), textures: 0,
        slug: null, baseY: l.baseY ?? null, offset: null, solids: Number(l.solids ?? 0), ramps: 0, holes: 0, water: [],
      };
    }),
    /** Height of the shown models' own walkable surfaces (manifest ramps) at (x, z), or null: for terrain-poke checks. */
    siteSurfaceAt: (x: number, z: number, zone: ZoneId = game.state.zone) => {
      let best: number | null = null;
      for (const p of placed.get(zone) ?? []) { const y = p.surface && shown(p) ? p.surface(x, z) : undefined; if (y !== undefined && (best === null || y > best)) best = y; }
      return best;
    },
    /** Sculpture plaques in reach of E in the current scene: [{ id, title, x, z, radius }]. */
    sculpturePlaques: () => [...game.interactions.all()].filter((i) => i.owner === PLAQUE_OWNER).map((i) => ({ id: i.id, title: (i.data as PlaqueData).title, x: i.x, z: i.z, radius: i.radius })),
    /** Open a sculpture's info card as E would; returns the card model's { title, subtitle } or null. */
    readSculpturePlaque: (id: string) => {
      const it = game.interactions.get(id);
      if (!it || it.owner !== PLAQUE_OWNER) return null;
      game.bus.emit('interact', { target: it, handled: false });
      const cur = infoCard(ctx).current;
      return cur ? { title: cur.title, subtitle: cur.subtitle ?? null } : null;
    },
    /** Where a new player appears and what they face: { spawn, lookAt, yaw } | null. */
    spawnView: (zone: ZoneId = game.state.zone) => spawnView(zone),
  });
}
