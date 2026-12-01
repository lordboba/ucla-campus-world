// Private helpers shared by foxTheater.ts and bruinTheater.ts: the night-glow material set,
// instanced marquee bulbs, facade windows, building lookup and the extended model type.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkModel } from './types.ts';
import { CHASE_PHASES, GeoBatch, canvasTexture, chaseLevel, distToRing, pointInRing, ringArea, sanitizeRing, type ModelStats } from './_rooms_util.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

/** LandmarkModel + night glow control. `emissiveLevel` 0 = day, 1 = full night (sky module supplies darkness). */
export interface TheaterModel extends LandmarkModel {
  emissiveLevel: number;
  /** Highest point above the base, metres. */
  height: number;
  stats: { high: ModelStats; low: ModelStats };
  update(dt: number, time: number): void;
}

/** Broxton Ave / Weyburn Ave intersection in zone 'ucla' coordinates (road node shared by both ways in world/ucla.json). */
export const BROXTON_WEYBURN: XZ = [-279.4, 936.4];

/**
 * Finds the building by OSM id, then by name, then as the footprint containing `near` (or the nearest
 * one within `maxDist` metres). `near` must be a point INSIDE the expected footprint, not a street
 * corner: a corner is equally close to every building around the intersection.
 */
export function pickBuilding(buildings: Building[], id: string, nameRe: RegExp, near: XZ, maxDist = 8): Building | undefined {
  let b = buildings.find((x) => x.id === id) ?? buildings.find((x) => x.name !== undefined && nameRe.test(x.name));
  if (b || buildings.length === 0) return b;
  let best = maxDist;
  for (const x of buildings) {
    if (!x.footprint || x.footprint.length < 3) continue;
    const d = pointInRing(near[0], near[1], x.footprint) ? 0 : distToRing(near[0], near[1], x.footprint);
    if (d < best) { best = d; b = x; }
  }
  return b;
}

/** `v` when it is a finite xz pair, otherwise `fallback`. */
export function finiteXZ(v: XZ | undefined, fallback: XZ): XZ {
  return v && Number.isFinite(v[0]) && Number.isFinite(v[1]) ? v : fallback;
}

/** The building with a cleaned footprint, or undefined when its footprint cannot be extruded. */
export function usableBuilding(b: Building | undefined): Building | undefined {
  if (!b) return undefined;
  const ring = sanitizeRing(b.footprint);
  if (!ring) return undefined;
  const holes = b.holes?.map((h) => sanitizeRing(h, 0.01)).filter((h): h is XZ[] => h !== null);
  return { ...b, footprint: ring, holes: holes && holes.length ? holes : undefined };
}

interface GlowEntry { mat: THREE.MeshStandardMaterial; day: number; night: number; phase: number; }

/** Emissive materials whose intensity follows `level` (0 day .. 1 night) and, for bulbs, the marquee chase. */
export class GlowSet {
  level = 0;
  private entries: GlowEntry[] = [];
  private sprites: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; night: number }[] = [];
  private lastTime = 0;

  /** Clamps to 0..1 (NaN is ignored); returns true when the level changed. */
  setLevel(v: number): boolean {
    if (v !== v) return false;
    const l = v < 0 ? 0 : v > 1 ? 1 : v;
    if (l === this.level) return false;
    this.level = l;
    return true;
  }

  /** `phase` >= 0 makes the material take part in the bulb chase. */
  material(color: THREE.ColorRepresentation, emissive: THREE.ColorRepresentation, day: number, night: number, phase = -1): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, color, emissive, emissiveIntensity: day });
    this.entries.push({ mat, day, night, phase });
    return mat;
  }

  /** Soft additive halo sprite (skipped without a DOM). */
  halo(color: string, x: number, y: number, z: number, w: number, h: number, night: number): THREE.Sprite | null {
    const tex = canvasTexture(64, 64, (g) => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, color); grad.addColorStop(0.35, color + '66'); grad.addColorStop(1, color + '00');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    });
    if (!tex) return null;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const s = new THREE.Sprite(mat);
    s.position.set(x, y, z); s.scale.set(w, h, 1); s.visible = false;
    this.sprites.push({ sprite: s, mat, night });
    return s;
  }

  /** Writes the emissive intensities for `time` (a non-finite time re-uses the last good one). No allocations. */
  apply(time: number): void {
    if (Number.isFinite(time)) this.lastTime = time; else time = this.lastTime;
    const l = this.level;
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i]!;
      const base = e.day + (e.night - e.day) * l;
      e.mat.emissiveIntensity = e.phase >= 0 ? base * chaseLevel(e.phase, time) : base;
    }
    for (let i = 0; i < this.sprites.length; i++) {
      const s = this.sprites[i]!;
      s.mat.opacity = s.night * l;
      s.sprite.visible = l > 0.02;
    }
  }

  /** Re-applies at the last time passed to apply() (used by the emissiveLevel setter). */
  refresh(): void { this.apply(this.lastTime); }
}

/** Three instanced bulb meshes (one per chase phase) from a flat xyz list; bulb i belongs to phase i % 3. */
export function buildBulbs(points: number[], radius: number, glow: GlowSet): THREE.Group {
  const g = new THREE.Group(); g.name = 'bulbs';
  const n = points.length / 3;
  if (n === 0) return g;
  const geo = new THREE.OctahedronGeometry(radius, 0);
  const m = new THREE.Matrix4();
  for (let phase = 0; phase < CHASE_PHASES; phase++) {
    const count = Math.floor((n - phase + CHASE_PHASES - 1) / CHASE_PHASES);
    if (count <= 0) continue;
    const mesh = new THREE.InstancedMesh(geo, glow.material('#fff1c4', '#ffd98a', 0.45, 2.0, phase), count);
    let k = 0;
    for (let i = phase; i < n; i += CHASE_PHASES) { m.makeTranslation(points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!); mesh.setMatrixAt(k++, m); }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere(); mesh.computeBoundingBox();
    g.add(mesh);
  }
  return g;
}

/** Appends points every `spacing` metres along an open polyline (xz) at height y, pushed `offset` along each segment's left normal. */
export function samplePolyline(out: number[], pts: XZ[], y: number, spacing: number, offset: number, map: (x: number, z: number) => XZ): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    const n = Math.max(1, Math.round(len / spacing));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const p = map(a[0] + (b[0] - a[0]) * t + nx * offset, a[1] + (b[1] - a[1]) * t + nz * offset);
      out.push(p[0], y, p[1]);
    }
  }
}

export interface FacadeOptions {
  /** Upper windows: width, height, sill height. */
  w: number; h: number; y: number;
  spacing: number;
  /** Ground-floor shopfront glazing (dark) with a flat canopy. */
  shops: boolean;
  canopyColor: THREE.ColorRepresentation;
  /** Skip window positions for which this returns true (e.g. inside the tower / drum). */
  skip?: (x: number, z: number) => boolean;
}

/** Windows (-> `windows` batch, glowing at night) and shopfronts (-> `body`) along every long footprint edge. */
export function addFacade(body: GeoBatch, windows: GeoBatch, ring: XZ[], o: FacadeOptions): void {
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < o.spacing * 1.5) continue;
    const nx = (dz / len) * sign, nz = (-dx / len) * sign;
    const rot = Math.atan2(-dz, dx);
    const n = Math.floor(len / o.spacing);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = a[0] + dx * t, z = a[1] + dz * t;
      if (o.skip && o.skip(x, z)) continue;
      windows.box(x + nx * 0.03, o.y + o.h / 2, z + nz * 0.03, o.w, o.h, 0.06, '#ffffff', rot);
      if (o.shops) {
        body.box(x + nx * 0.03, 1.55, z + nz * 0.03, o.spacing * 0.62, 2.7, 0.06, '#252b31', rot);
        body.box(x + nx * 0.45, 3.2, z + nz * 0.45, o.spacing * 0.7, 0.1, 0.9, o.canopyColor, rot);
      }
    }
  }
}

/** Least-squares (Kasa) circle through points; null when degenerate. */
export function fitCircle(pts: XZ[]): { cx: number; cz: number; r: number } | null {
  if (pts.length < 3) return null;
  let sx = 0, sz = 0;
  for (const p of pts) { sx += p[0]; sz += p[1]; }
  const mx = sx / pts.length, mz = sz / pts.length;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx, v = p[1] - mz;
    suu += u * u; suv += u * v; svv += v * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-6) return null;
  const rhs1 = (suuu + suvv) / 2, rhs2 = (svvv + svuu) / 2;
  const uc = (rhs1 * svv - rhs2 * suv) / det, vc = (rhs2 * suu - rhs1 * suv) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length);
  return { cx: mx + uc, cz: mz + vc, r };
}

/** Fallback footprint when the zone data has no building for a theater. */
export function fallbackFootprint(cx: number, cz: number, hx: number, hz: number): Building {
  return {
    id: '', kind: 'cinema', footprint: [[cx - hx, cz - hz], [cx - hx, cz + hz], [cx + hx, cz + hz], [cx + hx, cz - hz]],
    height: 10, levels: 2, centroid: [cx, cz], entrances: [],
  };
}
