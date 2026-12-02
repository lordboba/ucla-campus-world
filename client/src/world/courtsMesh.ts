// The tennis pads' fences and nets (world/courts.ts plans them): ONE merged mesh of solid parts (fence posts and
// rails, gate posts, net posts, the nets' white tape) and ONE merged mesh of chain-link (the fence panels and the
// nets, the same procedural diamond texture at two scales) for all the zone's courts: two draw calls in all.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { FENCE_H, NET_HALF, NET_MID_H, NET_POST_H, fenceRuns, type CourtPad } from './courts.ts';
import { GeomBuilder } from './geomBuilder.ts';

/** Post spacing along a fence run (m). */
const POST_STEP = 3;
const POST = '#2c4536', TAPE = '#e8e8e2';
/** Chain-link: one texture tile covers this many metres of fence (8 diamonds across it) / of net (finer mesh). */
const FENCE_TILE = 0.4, NET_TILE = 0.25;

function chainLinkTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(70, 82, 76, 1)';
  g.lineWidth = 2.2;
  for (let k = -8; k <= 16; k++) {
    g.beginPath(); g.moveTo(k * 16, 0); g.lineTo(k * 16 + 128, 128); g.stroke();
    g.beginPath(); g.moveTo(k * 16, 128); g.lineTo(k * 16 + 128, 0); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A vertical panel from a to b between heights y0a..y1a (at a) and y0b..y1b (at b), UVs in tiles. */
function panel(pos: number[], uv: number[], nor: number[], idx: number[], a: XZ, b: XZ, y0a: number, y1a: number, y0b: number, y1b: number, tile: number): void {
  const n = pos.length / 3, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / (len || 1), nz = (b[0] - a[0]) / (len || 1);
  pos.push(a[0], y0a, a[1], b[0], y0b, b[1], b[0], y1b, b[1], a[0], y1a, a[1]);
  uv.push(0, y0a / tile, len / tile, y0b / tile, len / tile, y1b / tile, 0, y1a / tile);
  for (let k = 0; k < 4; k++) nor.push(nx, 0, nz);
  idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
}

export function buildCourtMeshes(pads: ReadonlyArray<CourtPad>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'tennis-courts';
  if (!pads.length) return group;
  const gb = new GeomBuilder();
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
  const yawOf = (a: XZ, b: XZ): number => Math.atan2(b[0] - a[0], b[1] - a[1]);   // GeomBuilder.box: local +z along a -> b
  for (const pad of pads) {
    const y = pad.level;
    for (const [a, b] of fenceRuns(pad)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.05) continue;
      const yaw = yawOf(a, b), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const n = Math.max(1, Math.round(len / POST_STEP));
      for (let k = 0; k <= n; k++) {
        const t = k / n, end = k === 0 || k === n;
        const s = end ? 0.09 : 0.06;
        gb.box(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t, yaw, 0, y + (FENCE_H + 0.05) / 2 - 0.05, 0, s, FENCE_H + 0.05, s, POST);
      }
      gb.box(mx, 0, mz, yaw, 0, y + FENCE_H - 0.02, 0, 0.05, 0.05, len, POST);        // top rail
      gb.box(mx, 0, mz, yaw, 0, y + 0.06, 0, 0.04, 0.12, len, POST);                    // kick rail at the foot
      panel(pos, uv, nor, idx, a, b, y + 0.02, y + FENCE_H - 0.03, y + 0.02, y + FENCE_H - 0.03, FENCE_TILE);
    }
    // nets: posts 0.914 m outside the doubles sidelines, the net sagging to 0.914 m at the centre strap
    for (const c of pad.courts) {
      const v: XZ = [-c.ax[1], c.ax[0]];
      const p0: XZ = [c.c[0] - v[0] * NET_HALF, c.c[1] - v[1] * NET_HALF], p1: XZ = [c.c[0] + v[0] * NET_HALF, c.c[1] + v[1] * NET_HALF];
      const yaw = yawOf(p0, p1);
      for (const p of [p0, p1]) gb.box(p[0], 0, p[1], yaw, 0, y + NET_POST_H / 2, 0, 0.08, NET_POST_H + 0.02, 0.08, POST);
      for (const [a, b, ya, yb] of [[p0, c.c, NET_POST_H, NET_MID_H], [c.c, p1, NET_MID_H, NET_POST_H]] as const) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // the tape: a 6 cm white band along the top, following the sag as a short run of level boxes
        const seg = 4;
        for (let k = 0; k < seg; k++) {
          const t = (k + 0.5) / seg;
          gb.box(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t, yaw, 0, y + ya + (yb - ya) * t - 0.025, 0, 0.03, 0.06, len / seg + 0.01, TAPE);
        }
        panel(pos, uv, nor, idx, a, b, y + 0.04, y + ya - 0.05, y + 0.04, y + yb - 0.05, NET_TILE);
      }
      gb.box(c.c[0], 0, c.c[1], yaw, 0, y + NET_MID_H / 2, 0, 0.03, NET_MID_H, 0.05, TAPE);   // centre strap
    }
  }
  const solid = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }));
  solid.name = 'tennis-courts:posts'; solid.castShadow = true; solid.receiveShadow = true; solid.matrixAutoUpdate = false;
  group.add(solid);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: chainLinkTexture(), transparent: true, alphaTest: 0.04, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3 }));
  mesh.name = 'tennis-courts:chainlink'; mesh.matrixAutoUpdate = false; mesh.renderOrder = 3;
  group.add(mesh);
  return group;
}
