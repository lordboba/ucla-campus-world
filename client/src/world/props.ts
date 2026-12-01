// Small world props: instanced trees, merged bus-stop shelters, merged door markers.

import * as THREE from 'three';
import type { Building, BusStop, Polyline, XZ, Zone } from '../../../shared/types.ts';
import { closestTOnSegment, hashString, mulberry32, pointInRing, ringSignedArea } from '../core/math.ts';
import type { CollisionGrid } from './collision.ts';
import { coveredGroundAt } from './covered.ts';
import type { Terrain } from './terrain.ts';
import { entranceFrame, type EntranceFrame } from './entrances.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { busSignTexture } from './textures.ts';

// ---------------------------------------------------------------- trees
/** Mapped trees plus deterministic scatter inside forest (dense) and grass (sparse) areas. */
export function collectTreePositions(zone: Zone, solids: CollisionGrid, maxTrees = 2500): XZ[] {
  const out: XZ[] = zone.trees.filter((t) => solids.polyAt(t[0], t[1]) < 0 && !coveredGroundAt(zone.id, t[0], t[1]));
  const rnd = mulberry32(hashString(zone.id) ^ 0x51ed);
  for (const a of zone.areas) {
    if (a.kind !== 'forest' && a.kind !== 'grass') continue;
    const area = Math.abs(ringSignedArea(a.ring));
    const per = a.kind === 'forest' ? 90 : 700; // m² per tree
    let want = Math.min(a.kind === 'forest' ? 220 : 14, Math.floor(area / per));
    if (want <= 0) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of a.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    for (let tries = want * 6; tries > 0 && want > 0 && out.length < maxTrees; tries--) {
      const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
      if (!pointInRing(x, z, a.ring) || solids.polyAt(x, z) >= 0 || coveredGroundAt(zone.id, x, z)) continue;
      out.push([x, z]); want--;
    }
  }
  return out;
}

/** Unit tree (height 1): brown 5-sided trunk + low-poly crown, coloured per vertex. */
function treeGeometry(): THREE.BufferGeometry {
  const gb = new GeomBuilder();
  const trunk = new THREE.Color('#6b4a32'), leaf = new THREE.Color('#5f9a48');
  const SIDES = 5, TR = 0.035, TH = 0.5;
  for (let i = 0; i < SIDES; i++) {
    const a0 = (i / SIDES) * Math.PI * 2, a1 = ((i + 1) / SIDES) * Math.PI * 2;
    const x0 = Math.cos(a0) * TR, z0 = Math.sin(a0) * TR, x1 = Math.cos(a1) * TR, z1 = Math.sin(a1) * TR;
    gb.tri(x0, 0, z0, x1, TH, z1, x1, 0, z1, trunk.r, trunk.g, trunk.b);
    gb.tri(x0, 0, z0, x0, TH, z0, x1, TH, z1, trunk.r, trunk.g, trunk.b);
  }
  const ico = new THREE.IcosahedronGeometry(0.36, 1); // polyhedron geometries are already non-indexed
  const p = ico.getAttribute('position');
  for (let i = 0; i < p.count; i += 3) {
    // darker underside, lighter top for a little depth without shadows
    const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const k = 0.78 + 0.5 * (cy / 0.36 + 1) / 2;
    gb.tri(p.getX(i), p.getY(i) + 0.66, p.getZ(i), p.getX(i + 1), p.getY(i + 1) + 0.66, p.getZ(i + 1), p.getX(i + 2), p.getY(i + 2) + 0.66, p.getZ(i + 2), leaf.r * k, leaf.g * k, leaf.b * k);
  }
  ico.dispose();
  return gb.build();
}

/** Trees as one InstancedMesh per chunk (frustum-culled per chunk), 90 triangles per tree. */
export function buildTrees(positions: XZ[], chunkSize = 256, terrain?: Terrain): THREE.Group {
  const group = new THREE.Group();
  group.name = 'trees';
  if (!positions.length) return group;
  const geo = treeGeometry();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const buckets = new Map<string, XZ[]>();
  for (const t of positions) {
    const k = `${Math.floor(t[0] / chunkSize)},${Math.floor(t[1] / chunkSize)}`;
    const list = buckets.get(k);
    if (list) list.push(t); else buckets.set(k, [t]);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  const rnd = mulberry32(1234);
  for (const [key, list] of buckets) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = `trees:${key}`;
    list.forEach((t, i) => {
      const h = 5 + rnd() * 5, w = h * (0.8 + rnd() * 0.5);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      m.compose(p.set(t[0], terrain ? terrain.heightAt(t[0], t[1]) - 0.15 : 0, t[1]), q, s.set(w, h, w));
      mesh.setMatrixAt(i, m);
      // per-tree tint (kept near white so the trunk stays brown)
      mesh.setColorAt(i, c.setHSL(0.2 + rnd() * 0.15, 0.3, 0.72 + rnd() * 0.22));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere(); mesh.computeBoundingBox();
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}

// ---------------------------------------------------------------- bus stops
/** Yaw that makes a shelter at `pos` face the nearest road (its open side towards the kerb). */
export function busStopYaw(pos: XZ, roads: Polyline[]): number {
  let best = Infinity, dx = 0, dz = 1;
  for (const r of roads) {
    // buses run on real streets: a service lane only wins when it is much closer
    const penalty = r.kind === 'service' ? 4 : 1;
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i];
      const t = closestTOnSegment(pos[0], pos[1], a[0], a[1], b[0], b[1]);
      const qx = a[0] + (b[0] - a[0]) * t - pos[0], qz = a[1] + (b[1] - a[1]) * t - pos[1];
      const d = (qx * qx + qz * qz) * penalty * penalty;
      if (d < best) { best = d; dx = qx; dz = qz; }
    }
  }
  // local +z of the shelter should point at the road
  return best < 1e-6 || best === Infinity ? 0 : Math.atan2(dx, dz);
}

export function buildBusStops(stops: BusStop[], roads: Polyline[], terrain?: Terrain): THREE.Group {
  const group = new THREE.Group();
  group.name = 'bus-stops';
  if (!stops.length) return group;
  const gb = new GeomBuilder();
  const signPos: number[] = [], signUv: number[] = [];
  for (const s of stops) {
    const [x, z] = s.pos;
    const y = terrain ? terrain.heightAt(x, z) : 0;
    const yaw = busStopYaw(s.pos, roads);
    // shelter: back wall, two side posts, roof, bench (shelter sits 1.6 m behind the stop point)
    gb.box(x, y, z, yaw, 0, 1.25, -1.9, 3.6, 2.3, 0.08, '#9fc3d8');
    gb.box(x, y, z, yaw, -1.8, 1.25, -1.3, 0.1, 2.5, 0.1, '#3a4a58');
    gb.box(x, y, z, yaw, 1.8, 1.25, -1.3, 0.1, 2.5, 0.1, '#3a4a58');
    gb.box(x, y, z, yaw, 0, 2.56, -1.45, 4.0, 0.12, 1.5, '#2774ae');
    gb.box(x, y, z, yaw, 0, 0.45, -1.6, 2.6, 0.1, 0.45, '#8a6a4a');
    gb.box(x, y, z, yaw, -1.1, 0.22, -1.6, 0.08, 0.44, 0.4, '#3a4a58');
    gb.box(x, y, z, yaw, 1.1, 0.22, -1.6, 0.08, 0.44, 0.4, '#3a4a58');
    // sign pole + plate
    gb.box(x, y, z, yaw, 2.4, 1.5, -0.4, 0.09, 3.0, 0.09, '#d0d4d8');
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const corner = (lx: number, ly: number, lz: number, u: number, v: number): void => {
      signPos.push(x + lx * cos + lz * sin, y + ly, z - lx * sin + lz * cos); signUv.push(u, v);
    };
    for (const face of [1, -1]) { // double sided, readable from both directions
      const zf = -0.4 + face * 0.06, a = 2.4 - 0.42 * face, b = 2.4 + 0.42 * face;
      corner(a, 2.3, zf, 0, 0); corner(b, 2.3, zf, 1, 0); corner(b, 3.14, zf, 1, 1);
      corner(a, 2.3, zf, 0, 0); corner(b, 3.14, zf, 1, 1); corner(a, 3.14, zf, 0, 1);
    }
  }
  const mesh = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.matrixAutoUpdate = false;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(signPos, 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(signUv, 2));
  sg.computeBoundingSphere();
  const signs = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: busSignTexture() }));
  signs.matrixAutoUpdate = false;
  group.add(mesh, signs);
  return group;
}

// ---------------------------------------------------------------- doors
export interface DoorInfo { building: Building; buildingIndex: number; entranceIndex: number; frame: EntranceFrame; enterable: boolean; /** door sill height (0 in a flat world): the building's floor, or the ground outside where that is well above / below it */ y: number; /** large door with awning (named buildings) */ prominent: boolean; }

export function collectDoors(zone: Zone, isEnterable: (b: Building) => boolean, sillOf: (b: Building, frame: EntranceFrame) => number = () => 0): DoorInfo[] {
  const doors: DoorInfo[] = [];
  zone.buildings.forEach((building, buildingIndex) => {
    if (building.footprint.length < 3 || (building.minHeight ?? 0) > 1) return;
    // THE ENTERABLE RULE (shared/importance.ts): a building that is not enterable has NO door — no marker, no prompt
    const enterable = isEnterable(building);
    if (!enterable) return;
    building.entrances.forEach((e, entranceIndex) => {
      const frame = entranceFrame(building, e);
      doors.push({ building, buildingIndex, entranceIndex, frame, enterable, y: sillOf(building, frame), prominent: enterable && !!(building.name || building.code) });
    });
  });
  return doors;
}

/** Door markers: a dark frame + door leaf on every entrance; enterable buildings get a gold awning. */
export function buildDoors(doors: DoorInfo[], groundOf: (d: DoorInfo) => number = (d) => d.y): THREE.Mesh {
  const gb = new GeomBuilder();
  for (const d of doors) {
    const { x, z, nx, nz } = d.frame;
    const y = groundOf(d);
    const yaw = Math.atan2(nx, nz); // local +z = outward normal
    const big = d.prominent;
    const w = big ? 2.4 : 1.2, h = big ? 2.7 : 2.15;
    gb.box(x, y, z, yaw, 0, h / 2, 0.02, w + 0.3, h + 0.15, 0.16, '#2b2f36');
    gb.box(x, y, z, yaw, 0, (h - 0.1) / 2, 0.08, w, h - 0.1, 0.12, big ? '#2774ae' : d.enterable ? '#3f6f94' : '#6d5440');
    if (big) {
      gb.box(x, y, z, yaw, 0, (h - 0.1) / 2, 0.15, 0.06, h - 0.1, 0.02, '#16385a'); // double-door split
      gb.box(x, y, z, yaw, 0, h + 0.3, 0.65, w + 1.0, 0.14, 1.3, '#ffd100');       // awning
      gb.box(x, y, z, yaw, 0, 0.03, 0.9, w + 0.6, 0.06, 1.6, '#8c8f94');           // door mat / step
    }
  }
  const mesh = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.name = 'doors'; mesh.matrixAutoUpdate = false;
  return mesh;
}
