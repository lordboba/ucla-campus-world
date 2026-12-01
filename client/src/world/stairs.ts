// Outdoor stairs (world/<zone>.stairs.json, tools/floors/: every flight from OSM checked against the
// lidar: centreline bottom -> top, width, step count, bottom and top height, side walls, materials).
//
// Each step is a solid block from below the ground up to its tread, along the flight, coloured with
// its tread material (textures/floors/manifest.json mean albedo); cheek walls step up beside
// flights that have walls. The terrain and the ground carpets are cut away inside the flights (the
// alpha of the ground's surface-class texture, procgen/ground_classes.py), so steps never sink into
// a smooth slope. For walking, a flight is a ramp from its bottom to its top height. Flights marked
// `skip` overlap a hand-built landmark's own stairs and are left to it.

import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { GeomBuilder } from './geomBuilder.ts';
import type { Terrain } from './terrain.ts';

interface Flight {
  line: XZ[]; bottomY: number; topY: number; steps: number; width: number; skip?: boolean;
  sides?: { left?: { kind: string; dh: number }; right?: { kind: string; dh: number } };
}
interface Stair { id: string; name?: string; flights: Flight[]; materials?: Record<string, string> }

/** A flight reduced to what walking needs. */
interface Ramp { ax: number; az: number; ux: number; uz: number; len: number; hw: number; y0: number; y1: number }

const CELL = 16;

export class Stairs {
  readonly group = new THREE.Group();
  readonly flights: number;
  private ramps: Ramp[] = [];
  private grid = new Map<string, number[]>();

  private constructor(n: number) { this.group.name = 'stairs'; this.flights = n; }

  static async load(zone: string, terrain: Terrain): Promise<Stairs | null> {
    const res = await fetch(`world/${zone}.stairs.json`, { cache: 'no-cache' });
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
    const file = (await res.json()) as { stairs: Stair[] };
    const man = await fetch('textures/floors/manifest.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => null);
    const colour = (id: string | undefined, fallback: string): THREE.Color => {
      const m = id && man?.materials?.[id]?.meanAlbedoLinear;
      return m ? new THREE.Color().setRGB(m[0], m[1], m[2], THREE.LinearSRGBColorSpace) : new THREE.Color(fallback);
    };
    const gb = new GeomBuilder();
    let n = 0;
    const s = new Stairs(0);
    for (const st of file.stairs) {
      const tread = colour(st.materials?.tread, '#b9ad98');
      const wall = colour(st.materials?.cheek ?? st.materials?.wall, '#a59b8c');
      for (const fl of st.flights) {
        if (fl.skip || fl.line.length < 2 || fl.steps < 1) continue;
        const a = fl.line[0], b = fl.line[fl.line.length - 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const ux = dx / len, uz = dz / len, nx = -uz, nz = ux, hw = fl.width / 2;
        const yaw = Math.atan2(ux, uz);                    // GeomBuilder.box: local +z along the flight
        const rise = fl.topY - fl.bottomY, N = fl.steps, run = len / N;
        // the lowest ground anywhere under the flight: every block reaches below it
        let low = fl.bottomY;
        for (let k = 0; k <= 4; k++) {
          const t = k / 4;
          for (const side of [-1, 1]) low = Math.min(low, terrain.heightAt(a[0] + dx * t + nx * hw * side, a[1] + dz * t + nz * hw * side));
        }
        const base = low - 0.6;
        for (let i = 0; i < N; i++) {
          const top = fl.bottomY + (i + 1) * (rise / N);
          const sMid = (i + 0.5) * run;
          const cx = a[0] + ux * sMid, cz = a[1] + uz * sMid;
          gb.box(cx, 0, cz, yaw, 0, (top + base) / 2, 0, fl.width, top - base, run + 0.002, tread);
          // cheek walls where the flight has them: a 0.3 m wall stepping up 0.5 m above the treads
          for (const [side, sgn] of [[fl.sides?.left, -1], [fl.sides?.right, 1]] as const) {
            if (!side || !['wall', 'retaining'].includes(side.kind)) continue;
            gb.box(cx + nx * (hw + 0.15) * sgn, 0, cz + nz * (hw + 0.15) * sgn, yaw, 0, (top + 0.5 + base) / 2, 0, 0.3, top + 0.5 - base, run + 0.002, wall);
          }
        }
        s.addRamp({ ax: a[0], az: a[1], ux, uz, len, hw, y0: fl.bottomY, y1: fl.topY });
        n++;
      }
    }
    (s as { flights: number }).flights = n;
    if (!gb.vertexCount) return s;
    const mesh = new THREE.Mesh(gb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }));
    mesh.name = 'stairs:steps'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    s.group.add(mesh);
    return s;
  }

  private addRamp(r: Ramp): void {
    const i = this.ramps.push(r) - 1;
    const xs = [r.ax, r.ax + r.ux * r.len], zs = [r.az, r.az + r.uz * r.len];
    const x0 = Math.min(...xs) - r.hw, x1 = Math.max(...xs) + r.hw, z0 = Math.min(...zs) - r.hw, z1 = Math.max(...zs) + r.hw;
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const k = `${cx},${cz}`;
        const list = this.grid.get(k);
        if (list) list.push(i); else this.grid.set(k, [i]);
      }
    }
  }

  /** Walking height on a flight at (x, z) (a ramp bottom -> top), or null when not on one. */
  groundAt(x: number, z: number): number | null {
    const list = this.grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!list) return null;
    let best: number | null = null;
    for (const i of list) {
      const r = this.ramps[i];
      const px = x - r.ax, pz = z - r.az;
      const s = px * r.ux + pz * r.uz, l = -px * r.uz + pz * r.ux;
      if (s < 0 || s > r.len || Math.abs(l) > r.hw) continue;
      const y = r.y0 + (r.y1 - r.y0) * (s / r.len);
      if (best === null || y > best) best = y;
    }
    return best;
  }
}
