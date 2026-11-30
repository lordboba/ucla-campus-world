// In-world name signs for named places. Pure part: where each sign goes (blade sign on the nearest building
// edge for tenants, ground plaque for outdoor places), priority order and atlas layout. Render part (SignLayer):
// one canvas text atlas + one instanced quad mesh, nearest-first, capped, distance-faded.
import * as THREE from 'three';
import type { XZ, ZoneId } from '../../../shared/types.ts';
import type { PlaceCategory } from './classify.ts';
import type { PlaceEntry } from './directory.ts';
import { GeomBuilder } from './geom.ts';
import { createSignMaterial } from './materials.ts';
import type { GroundFn } from './surfaces.ts';
import { hash01, pointInRing } from './util.ts';

export interface SignSpec {
  id: string;            // POI id
  text: string;
  style: 'blade' | 'plaque';
  /** Centre of the sign board (absolute y). */
  x: number; y: number; z: number;
  /** Ground point under the sign: where a player stands to read it / to trigger the stamp. */
  anchor: XZ;
  groundY: number;
  /** Lower = more important (kept first when the atlas / preset caps the number of signs). */
  rank: number;
}

export interface FootprintLike { id: string; footprint: ReadonlyArray<XZ>; centroid?: XZ }

const CATEGORY_RANK: Record<PlaceCategory, number> = {
  library: 1, dining: 2, cafe: 2, museum: 3, theatre: 3, sports: 4, sight: 4, garden: 5, plaza: 5, shop: 6,
  lodging: 7, worship: 7, service: 8, campus: 9, parking: 9, other: 10,
};

function nearestOnRing(x: number, z: number, ring: ReadonlyArray<XZ>): { px: number; pz: number; d: number } {
  let best = Infinity, px = x, pz = z;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0], az = ring[j][1], dx = ring[i][0] - ax, dz = ring[i][1] - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const qx = ax + dx * t, qz = az + dz * t, d = (x - qx) * (x - qx) + (z - qz) * (z - qz);
    if (d < best) { best = d; px = qx; pz = qz; }
  }
  return { px, pz, d: Math.sqrt(best) };
}

/**
 * One sign per named place of `zone`, most important first. Tenants of a building get a blade sign 0.9 m outside
 * the nearest point of the footprint (stacked when several share a spot, at most 4 high); outdoor places get a
 * plaque on a short post at the POI position. Without `buildings`, tenants fall back to plaques at their position.
 */
export function planSigns(entries: ReadonlyArray<PlaceEntry>, zone: ZoneId, groundAt: GroundFn, buildings?: ReadonlyArray<FootprintLike>): SignSpec[] {
  const byId = new Map<string, FootprintLike>();
  if (buildings) for (const b of buildings) byId.set(b.id, b);
  const ranked = entries.filter((e) => e.zone === zone).map((e) => ({
    e, rank: (e.landmark ? 0 : CATEGORY_RANK[e.category]) + hash01(e.id, 17) * 0.9,
  })).sort((a, b) => a.rank - b.rank || (a.e.id < b.e.id ? -1 : 1));
  const stacks = new Map<string, number>();
  const out: SignSpec[] = [];
  for (const { e, rank } of ranked) {
    const bld = e.buildingId ? byId.get(e.buildingId) : undefined;
    let x = (e.signPos ?? e.pos)[0], z = (e.signPos ?? e.pos)[1], style: SignSpec['style'] = 'plaque';
    if (bld && bld.footprint.length >= 3) {
      x = e.pos[0]; z = e.pos[1];
      const n = nearestOnRing(x, z, bld.footprint);
      let ox = n.px - x, oz = n.pz - z;
      const inside = pointInRing(x, z, bld.footprint);
      if (!inside) { ox = -ox; oz = -oz; }
      let l = Math.hypot(ox, oz);
      if (l < 0.05 && bld.centroid) { ox = n.px - bld.centroid[0]; oz = n.pz - bld.centroid[1]; l = Math.hypot(ox, oz); }
      if (l < 0.05) { ox = 0; oz = -1; l = 1; }
      x = n.px + (ox / l) * 0.9; z = n.pz + (oz / l) * 0.9;
      style = 'blade';
    }
    const key = `${Math.round(x / 2.2)},${Math.round(z / 2.2)}`;
    const level = stacks.get(key) ?? 0;
    if (level >= 4) continue;
    stacks.set(key, level + 1);
    const gy = groundAt(x, z);
    out.push({ id: e.id, text: e.name, style, x, z, y: gy + (style === 'blade' ? 2.75 : 1.3) + level * 0.42, anchor: [x, z], groundY: gy, rank });
  }
  return out;
}

export interface AtlasLayout { size: number; cellW: number; cellH: number; cols: number; rows: number; capacity: number }
export function atlasLayout(size: number, cellW = 256, cellH = 40): AtlasLayout {
  const cols = Math.floor(size / cellW), rows = Math.floor(size / cellH);
  return { size, cellW, cellH, cols, rows, capacity: cols * rows };
}
/** UV rectangle (u0, v0, du, dv) of atlas cell i for a flipY canvas texture. */
export function atlasCellUv(l: AtlasLayout, i: number): [number, number, number, number] {
  const col = i % l.cols, row = Math.floor(i / l.cols);
  return [(col * l.cellW) / l.size, 1 - ((row + 1) * l.cellH) / l.size, l.cellW / l.size, l.cellH / l.size];
}

export interface SignLayerOptions {
  /** Atlas texture size (power of two). */
  atlasSize: number;
  /** Max signs drawn at once (nearest first). */
  maxVisible: number;
  fadeStart: number;
  fadeEnd: number;
  /** Material for the plaque posts (the shared prop material). */
  postMaterial: THREE.Material;
  createCanvas?: () => HTMLCanvasElement;
}

const SIGN_W = 2.1;

export class SignLayer {
  readonly group = new THREE.Group();
  readonly specs: SignSpec[];
  private mesh: THREE.Mesh;
  private posts: THREE.Mesh | null = null;
  private geom: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private tex: THREE.CanvasTexture;
  private iPos: THREE.InstancedBufferAttribute;
  private iUv: THREE.InstancedBufferAttribute;
  private iSize: THREE.InstancedBufferAttribute;
  private dist: Float32Array;
  private order: Uint16Array;
  private uvs: Float32Array;
  private readonly max: number;
  private readonly fadeEnd: number;
  private lastX = Infinity; private lastZ = Infinity; private timer = 0;
  private readonly cmp = (a: number, b: number): number => this.dist[a] - this.dist[b];

  constructor(allSpecs: ReadonlyArray<SignSpec>, o: SignLayerOptions) {
    const layout = atlasLayout(o.atlasSize);
    this.specs = allSpecs.slice(0, Math.min(layout.capacity, 65535));
    const n = this.specs.length;
    this.max = Math.max(1, Math.min(o.maxVisible, Math.max(1, n)));
    this.fadeEnd = o.fadeEnd;
    this.group.name = 'poi-signs';

    const canvas = o.createCanvas ? o.createCanvas() : document.createElement('canvas');
    canvas.width = canvas.height = layout.size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, layout.size, layout.size);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    this.uvs = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const col = i % layout.cols, row = Math.floor(i / layout.cols);
      const x = col * layout.cellW, y = row * layout.cellH, w = layout.cellW, h = layout.cellH;
      const blade = this.specs[i].style === 'blade';
      ctx.fillStyle = blade ? '#17365f' : '#3a2f25';
      roundRect(ctx, x + 2, y + 2, w - 4, h - 4, 7); ctx.fill();
      ctx.strokeStyle = blade ? '#f0b323' : '#c9a25b'; ctx.lineWidth = 2;
      roundRect(ctx, x + 3, y + 3, w - 6, h - 6, 6); ctx.stroke();
      let text = this.specs[i].text, px = 21;
      ctx.font = `600 ${px}px system-ui, "Segoe UI", Helvetica, Arial, sans-serif`;
      while (px > 13 && ctx.measureText(text).width > w - 18) { px -= 1; ctx.font = `600 ${px}px system-ui, "Segoe UI", Helvetica, Arial, sans-serif`; }
      while (text.length > 4 && ctx.measureText(text).width > w - 18) text = text.slice(0, -2).trimEnd() + '…';
      ctx.fillStyle = blade ? '#ffffff' : '#f3e6c8';
      ctx.fillText(text, x + w / 2, y + h / 2 + 1);
      this.uvs.set(atlasCellUv(layout, i), i * 4);
    }
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;

    this.geom = new THREE.InstancedBufferGeometry();
    this.geom.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geom.setIndex([0, 1, 2, 0, 2, 3]);
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    this.iUv = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 4), 4);
    this.iSize = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 2), 2);
    for (const a of [this.iPos, this.iUv, this.iSize]) a.setUsage(THREE.DynamicDrawUsage);
    this.geom.setAttribute('iPos', this.iPos);
    this.geom.setAttribute('iUv', this.iUv);
    this.geom.setAttribute('iSize', this.iSize);
    this.geom.instanceCount = 0;
    this.mat = createSignMaterial(this.tex, o.fadeStart, o.fadeEnd);
    this.mesh = new THREE.Mesh(this.geom, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'poi-sign-quads';
    this.group.add(this.mesh);
    this.dist = new Float32Array(n);
    this.order = new Uint16Array(n);
    for (let i = 0; i < n; i++) this.order[i] = i;

    // posts under plaques (static)
    const b = new GeomBuilder();
    b.color(0x4a3c2e);
    for (const s of this.specs) if (s.style === 'plaque') b.box(s.x, (s.groundY + s.y - 0.12) / 2, s.z, 0.08, s.y - 0.12 - s.groundY, 0.08);
    if (b.triangles) {
      this.posts = new THREE.Mesh(b.build(), o.postMaterial);
      this.posts.name = 'poi-sign-posts';
      this.group.add(this.posts);
    }
  }

  get visibleCount(): number { return this.geom.instanceCount; }
  get triangles(): number { return this.geom.instanceCount * 2 + (this.posts && this.posts.visible ? this.posts.geometry.getAttribute('position').count / 3 : 0); }

  /** Re-select the nearest signs when the camera has moved (or every 0.5 s). Allocation-free. */
  update(dt: number, camX: number, camZ: number): void {
    if (!(dt > 0)) dt = 0;                 // NaN / negative dt must not disable the re-sort throttle
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return;
    this.timer -= dt;
    const moved = Math.abs(camX - this.lastX) + Math.abs(camZ - this.lastZ);
    if (moved < 4 && this.timer > 0) return;
    if (moved < 0.01) { this.timer = 0.5; return; }
    this.timer = 0.5; this.lastX = camX; this.lastZ = camZ;
    const specs = this.specs, n = specs.length;
    for (let i = 0; i < n; i++) { const s = specs[i]; this.dist[i] = (s.x - camX) * (s.x - camX) + (s.z - camZ) * (s.z - camZ); }
    this.order.sort(this.cmp);
    const lim = (this.fadeEnd + 10) * (this.fadeEnd + 10);
    let count = 0;
    const P = this.iPos.array as Float32Array, U = this.iUv.array as Float32Array, S = this.iSize.array as Float32Array;
    for (let k = 0; k < n && count < this.max; k++) {
      const i = this.order[k];
      if (this.dist[i] > lim) break;
      const s = specs[i];
      P[count * 3] = s.x; P[count * 3 + 1] = s.y; P[count * 3 + 2] = s.z;
      U[count * 4] = this.uvs[i * 4]; U[count * 4 + 1] = this.uvs[i * 4 + 1]; U[count * 4 + 2] = this.uvs[i * 4 + 2]; U[count * 4 + 3] = this.uvs[i * 4 + 3];
      S[count * 2] = SIGN_W; S[count * 2 + 1] = (SIGN_W * 40) / 256;
      count++;
    }
    this.geom.instanceCount = count;
    this.iPos.needsUpdate = true; this.iUv.needsUpdate = true; this.iSize.needsUpdate = true;
  }

  dispose(): void {
    this.geom.dispose(); this.mat.dispose(); this.tex.dispose();
    if (this.posts) this.posts.geometry.dispose();
    this.group.clear();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
