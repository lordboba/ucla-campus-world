// PoiLayer: turns a PoiPlan into three.js objects — one InstancedMesh per prop type per 256 m chunk, merged
// static meshes per chunk (structures, flat markings, water), lamp glows, flags and name signs — with distance
// culling per object, a night level, wind input and collision / walkable-surface queries.
import * as THREE from 'three';
import type { Poi, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { buildBannerGeometry, buildBannerMesh, createBannerMaterial, createBannerTexture, planBanners } from './banners.ts';
import { PROP_TYPES, type PropType } from './classify.ts';
import { PlaceDirectory, stampInteractables, type PoiInteractable } from './directory.ts';
import { GeomBuilder } from './geom.ts';
import {
  buildGlowGeometry, createFlagMaterial, createGlowMaterial, createPropMaterial, createWaterMaterial, type PoiUniforms, type WindUniforms,
} from './materials.ts';
import { buildFlagGeometry, buildFountainWaterGeometry, buildPropGeometry, FLAGPOLE_TOP_Y, LAMP_HEAD_Y, MAST_HEAD_Y } from './models.ts';
import { buildPoiPlan, DISTANCE_SCALE, PROP_BUDGET, PROP_STRIDE, type PoiPlan, type PoiPlanOptions, type PoiSolid } from './plan.ts';
import { planSigns, SignLayer, type FootprintLike, type SignSpec } from './signs.ts';
import { buildStaticJob, type StaticCtx } from './static.ts';
import { finiteGround, SurfaceIndex } from './surfaces.ts';
import { hash01 } from './util.ts';

export interface PoiLayerOptions extends PoiPlanOptions {
  /** Wind uniforms owned by the sky module ({ dir, strength, time }); the layer keeps its own when omitted. */
  wind?: WindUniforms;
  /** Draw name signs (default true; needs a DOM canvas or `createCanvas`). */
  signs?: boolean;
  /** Building footprints: tenants' signs hang on the nearest building edge instead of standing inside it. */
  buildings?: ReadonlyArray<FootprintLike>;
  /** Share an existing directory (otherwise one is built from the POIs). */
  directory?: PlaceDirectory;
  createCanvas?: () => HTMLCanvasElement;
  /** Height of flat markings / court surfaces above groundAt (default 0.06). */
  markingLift?: number;
  /** Hang UCLA / Big Ten banners on the street lamps (default: the UCLA campus zone only; needs a canvas like signs). */
  banners?: boolean;
  /** Prop types with at most this many instances in a chunk are baked into the chunk's static mesh (default 2). */
  bakeThreshold?: number;
}

export interface PoiLayerStats {
  zone: ZoneId; quality: QualityPreset;
  chunks: number;
  /** Mesh objects in the layer / currently visible after distance culling (= upper bound on draw calls before frustum culling). */
  meshes: number; visibleMeshes: number;
  /** Triangles of all objects / of the visible ones (instances counted). */
  triangles: number; visibleTriangles: number;
  instances: Record<PropType, number>;
  signs: number; visibleSigns: number;
  /** Lamps carrying a pair of banners (0 without a canvas). */
  banners: number;
  solids: number; corridors: number;
}

interface Item { obj: THREE.Mesh; x: number; y: number; z: number; r: number; dist: number; tris: number; nightOnly: boolean }

const SIGN_PRESET: Record<QualityPreset, { atlas: number; max: number; fade: [number, number] }> = {
  phone: { atlas: 1024, max: 20, fade: [28, 45] },
  laptop: { atlas: 2048, max: 60, fade: [45, 75] },
  desktop: { atlas: 2048, max: 120, fade: [70, 110] },
};
const BIKE_TINTS = [0xd94b3d, 0x2f7fd1, 0xf0b323, 0x3aa36a, 0xf2f2f2, 0x6a5acd, 0x30343b];

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();
const _v = new THREE.Vector3();

function compose(list: number[], i: number, yOffset = 0, uniformScale?: number): THREE.Matrix4 {
  const o = i * PROP_STRIDE, sc = uniformScale ?? list[o + 4];
  _p.set(list[o], list[o + 1] + yOffset, list[o + 2]);
  _q.setFromAxisAngle(_up, uniformScale === undefined ? list[o + 3] : 0);
  _s.set(sc, sc, sc);
  return _m.compose(_p, _q, _s);
}

/** Append `geom` (position / color / glow, non-indexed) transformed by `m` and tinted to a builder. */
function bake(b: GeomBuilder, geom: THREE.BufferGeometry, m: THREE.Matrix4, tint?: THREE.Color): void {
  const pos = geom.getAttribute('position'), col = geom.getAttribute('color'), glow = geom.getAttribute('glow');
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i).applyMatrix4(m);
    b.pos.push(_v.x, _v.y, _v.z);
    b.col.push(col.getX(i) * (tint ? tint.r : 1), col.getY(i) * (tint ? tint.g : 1), col.getZ(i) * (tint ? tint.b : 1));
    b.glow.push(glow.getX(i));
  }
}

export class PoiLayer {
  /** Add to the zone's scene (zone coordinates, absolute heights). */
  readonly group = new THREE.Group();
  readonly zone: ZoneId;
  readonly quality: QualityPreset;
  readonly plan: PoiPlan;
  readonly directory: PlaceDirectory;
  /** Collision prisms (zone coordinates, absolute bottom / top). */
  readonly solids: PoiSolid[];
  /** Where each named place's sign stands (also the stamp trigger anchor). */
  readonly signSpecs: SignSpec[];
  readonly uniforms: PoiUniforms;

  private readonly surfaces = new SurfaceIndex();
  private readonly items: Item[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private bannerCount = 0;
  private readonly instanced: THREE.InstancedMesh[] = [];
  private signLayer: SignLayer | null = null;
  private readonly ownsWind: boolean;
  private totalTris = 0;
  private night = 0;
  private disposed = false;

  constructor(pois: ReadonlyArray<Poi>, opts: PoiLayerOptions) {
    this.zone = opts.zone;
    this.quality = opts.quality;
    this.group.name = `pois-${opts.zone}`;
    this.ownsWind = !opts.wind;
    this.uniforms = {
      night: { value: 0 }, time: { value: 0 },
      wind: opts.wind ?? { dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 0.35 }, time: { value: 0 } },
    };
    const plan = this.plan = buildPoiPlan(pois, opts);
    this.solids = plan.solids;
    for (const c of plan.corridors) this.surfaces.add(c);
    this.directory = opts.directory ?? new PlaceDirectory(pois);
    const groundAt = finiteGround(opts.groundAt);

    const detail: 0 | 1 = opts.quality === 'phone' ? 0 : 1;
    const scale = DISTANCE_SCALE[opts.quality];
    const bakeMax = opts.bakeThreshold ?? 2;
    const propMat = this.track(createPropMaterial(this.uniforms));
    const markMat = this.track(createPropMaterial(this.uniforms, true));
    const waterMat = this.track(createWaterMaterial(this.uniforms));
    const flagMat = this.track(createFlagMaterial(this.uniforms));
    const glowMat = this.track(createGlowMaterial(this.uniforms));

    const propGeom = new Map<PropType, THREE.BufferGeometry>();
    const geomOf = (t: PropType): THREE.BufferGeometry => {
      let g = propGeom.get(t);
      if (!g) { g = this.trackG(buildPropGeometry(t, detail)); propGeom.set(t, g); }
      return g;
    };
    let fountainWater: THREE.BufferGeometry | null = null, flagGeom: THREE.BufferGeometry | null = null;
    let lampGlow: THREE.BufferGeometry | null = null;
    const canDraw = !!opts.createCanvas || typeof document !== 'undefined';
    let banner: { geom: THREE.BufferGeometry; mat: THREE.Material } | null = null;
    if ((opts.banners ?? opts.zone === 'ucla') && canDraw) {
      const tex = createBannerTexture(opts.createCanvas ? opts.createCanvas() : document.createElement('canvas'));
      this.textures.push(tex);
      banner = { geom: this.trackG(buildBannerGeometry()), mat: this.track(createBannerMaterial(tex, this.uniforms)) };
    }

    const keys = [...plan.chunks.keys()].sort();
    for (const key of keys) {
      const chunk = plan.chunks.get(key)!;
      const ctx: StaticCtx = { solid: new GeomBuilder(), mark: new GeomBuilder(), water: new GeomBuilder(), groundAt, quality: opts.quality, lift: opts.markingLift ?? 0.06 };
      for (const job of chunk.jobs) buildStaticJob(job, ctx);
      let glowCount = 0;

      for (const type of PROP_TYPES) {
        const list = chunk.props.get(type);
        if (!list) continue;
        const n = list.length / PROP_STRIDE;
        const geom = geomOf(type);
        if (type === 'lamp' || type === 'mast') glowCount += n;
        if (n <= bakeMax) {
          for (let i = 0; i < n; i++) bake(ctx.solid, geom, compose(list, i), type === 'bike' ? this.bikeTint(list, i) : undefined);
        } else {
          const mesh = new THREE.InstancedMesh(geom, propMat, n);
          for (let i = 0; i < n; i++) {
            mesh.setMatrixAt(i, compose(list, i));
            if (type === 'bike') mesh.setColorAt(i, this.bikeTint(list, i));
          }
          this.addInstanced(mesh, `poi-${type}-${key}`, PROP_BUDGET[type].dist * scale, false);
        }
        if (type === 'fountain') {
          fountainWater ??= this.trackG(buildFountainWaterGeometry(detail));
          const mesh = new THREE.InstancedMesh(fountainWater, waterMat, n);
          for (let i = 0; i < n; i++) mesh.setMatrixAt(i, compose(list, i));
          this.addInstanced(mesh, `poi-fountain-water-${key}`, PROP_BUDGET.fountain.dist * scale, false);
        } else if (type === 'flagpole') {
          flagGeom ??= this.trackG(buildFlagGeometry(detail));
          const mesh = new THREE.InstancedMesh(flagGeom, flagMat, n);
          for (let i = 0; i < n; i++) mesh.setMatrixAt(i, compose(list, i, FLAGPOLE_TOP_Y - 0.15, 1));
          this.addInstanced(mesh, `poi-flag-${key}`, PROP_BUDGET.flagpole.dist * scale, false, 2.5);
        }
      }

      const lampList = chunk.props.get('lamp');
      if (banner && lampList) {
        const list = planBanners(lampList, PROP_STRIDE, groundAt);
        this.bannerCount += list.length;
        if (list.length) {
          const mesh = buildBannerMesh(banner.geom, banner.mat, list);
          this.geometries.push(mesh.geometry);
          this.addInstanced(mesh, `poi-banners-${key}`, PROP_BUDGET.lamp.dist * 0.75 * scale, false, 1);
        }
      }

      if (glowCount) {
        lampGlow ??= this.trackG(buildGlowGeometry(LAMP_HEAD_Y));
        const mesh = new THREE.InstancedMesh(lampGlow, glowMat, glowCount);
        let k = 0;
        const lamps = chunk.props.get('lamp'), masts = chunk.props.get('mast');
        if (lamps) for (let i = 0; i < lamps.length / PROP_STRIDE; i++) mesh.setMatrixAt(k++, compose(lamps, i, LAMP_HEAD_Y, 1));
        if (masts) for (let i = 0; i < masts.length / PROP_STRIDE; i++) mesh.setMatrixAt(k++, compose(masts, i, MAST_HEAD_Y, MAST_HEAD_Y / LAMP_HEAD_Y));
        mesh.renderOrder = 4;
        this.addInstanced(mesh, `poi-glow-${key}`, (masts ? PROP_BUDGET.mast.dist : PROP_BUDGET.lamp.dist) * scale, true, 6);
      }

      this.addStatic(ctx.solid, propMat, `poi-structures-${key}`, 300 * scale);
      this.addStatic(ctx.mark, markMat, `poi-markings-${key}`, 320 * scale);
      const water = this.addStatic(ctx.water, waterMat, `poi-water-${key}`, 320 * scale);
      if (water) water.renderOrder = 1;
    }

    this.signSpecs = planSigns(this.directory.entries, opts.zone, groundAt, opts.buildings);
    const wantSigns = opts.signs ?? true;
    if (wantSigns && this.signSpecs.length && (opts.createCanvas || typeof document !== 'undefined')) {
      const sp = SIGN_PRESET[opts.quality];
      const so: ConstructorParameters<typeof SignLayer>[1] = { atlasSize: sp.atlas, maxVisible: sp.max, fadeStart: sp.fade[0], fadeEnd: sp.fade[1], postMaterial: propMat };
      if (opts.createCanvas) so.createCanvas = opts.createCanvas;
      this.signLayer = new SignLayer(this.signSpecs, so);
      this.group.add(this.signLayer.group);
    }
  }

  private track<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  private trackG(g: THREE.BufferGeometry): THREE.BufferGeometry { this.geometries.push(g); return g; }

  private bikeTint(list: number[], i: number): THREE.Color {
    const o = i * PROP_STRIDE;
    const h = hash01(`${list[o].toFixed(1)},${list[o + 2].toFixed(1)}`, 5);
    return _col.setHex(BIKE_TINTS[Math.floor(h * BIKE_TINTS.length) % BIKE_TINTS.length]);
  }

  private register(obj: THREE.Mesh, sphere: THREE.Sphere, dist: number, tris: number, nightOnly: boolean): void {
    this.items.push({ obj, x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius, dist, tris, nightOnly });
    this.totalTris += tris;
    if (nightOnly) obj.visible = false;
    this.group.add(obj);
  }

  private addInstanced(mesh: THREE.InstancedMesh, name: string, dist: number, nightOnly: boolean, pad = 0): void {
    mesh.name = name;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += pad;      // shader-displaced geometry (flags, halos)
    mesh.matrixAutoUpdate = false;
    const g = mesh.geometry, per = g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
    this.instanced.push(mesh);
    this.register(mesh, mesh.boundingSphere!, dist, per * mesh.count, nightOnly);
  }

  private addStatic(b: GeomBuilder, mat: THREE.Material, name: string, dist: number): THREE.Mesh | null {
    if (!b.triangles) return null;
    const geom = this.trackG(b.build());
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    this.register(mesh, geom.boundingSphere!, dist, b.triangles, false);
    return mesh;
  }

  /** Lamp / floodlight / screen glow: 0 = day .. 1 = night. */
  setNight(level: number): void {
    this.night = level < 0 ? 0 : level > 1 ? 1 : level;
    this.uniforms.night.value = this.night;
  }

  /** Set the wind when the layer owns its uniforms (no `wind` option). dir = direction the wind blows towards. */
  setWind(dirX: number, dirZ: number, strength: number): void {
    this.uniforms.wind.dir.value.set(dirX, dirZ);
    this.uniforms.wind.strength.value = strength;
  }

  /**
   * Walkable surface (absolute y) of generic stairs / footbridges under (x, z); undefined elsewhere.
   * Pass the walker's current feet height as `fromY`: surfaces more than `stepUp` (0.6 m) above it are ignored, so
   * walking UNDER a bridge does not snap the player onto its deck. Without `fromY` the highest surface is returned.
   */
  surfaceAt(x: number, z: number, fromY?: number, stepUp?: number): number | undefined { return this.surfaces.surfaceAt(x, z, fromY, stepUp); }

  /** Stamp-worthy places of this zone as interactable descriptors, anchored at their signs. */
  interactables(): PoiInteractable[] {
    const anchors = new Map(this.signSpecs.map((s) => [s.id, s.anchor] as const));
    return stampInteractables(this.directory, this.zone, (e) => anchors.get(e.id));
  }

  /** Per frame: distance culling, water / flag time, sign selection. `time` in seconds. No allocations. */
  update(dt: number, time: number, camera: THREE.Camera): void {
    if (this.disposed) return;
    this.uniforms.time.value = time;
    if (this.ownsWind) this.uniforms.wind.time.value = time;
    const e = camera.matrixWorld.elements, cx = e[12], cy = e[13], cz = e[14];
    const items = this.items, night = this.night > 0.03;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const dx = it.x - cx, dy = it.y - cy, dz = it.z - cz, lim = it.dist + it.r;
      it.obj.visible = (!it.nightOnly || night) && dx * dx + dy * dy + dz * dz < lim * lim;
    }
    if (this.signLayer) this.signLayer.update(dt, cx, cz);
  }

  stats(): PoiLayerStats {
    let visibleMeshes = 0, visibleTriangles = 0;
    for (const it of this.items) if (it.obj.visible) { visibleMeshes++; visibleTriangles += it.tris; }
    const signs = this.signLayer;
    return {
      zone: this.zone, quality: this.quality, chunks: this.plan.chunks.size,
      meshes: this.items.length + (signs ? 2 : 0), visibleMeshes: visibleMeshes + (signs ? 2 : 0),
      triangles: this.totalTris, visibleTriangles: visibleTriangles + (signs ? signs.triangles : 0),
      instances: { ...this.plan.propCounts },
      signs: signs ? signs.specs.length : 0, visibleSigns: signs ? signs.visibleCount : 0,
      banners: this.bannerCount,
      solids: this.solids.length, corridors: this.plan.corridors.length,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of this.instanced) m.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    if (this.signLayer) this.signLayer.dispose();
    this.group.removeFromParent();
    this.group.clear();
    this.items.length = 0;
  }
}
