// Outdoor stairs (world/<zone>.stairs.json, tools/floors/: every flight from OSM checked against the
// lidar: centreline bottom -> top, width, step count, bottom and top height, side walls, materials).
//
// Each step is a solid block from below the ground up to its tread, along the flight, coloured with
// its tread material (textures/floors/manifest.json mean albedo); cheek walls step up beside
// flights that have walls. The terrain and the ground carpets are cut away inside the flights (the
// alpha of the ground's surface-class texture, procgen/ground_classes.py), so steps never sink into
// a smooth slope. For walking, a flight is a ramp from its bottom to its top height, and a landing between two
// flights a ramp from the lower flight's top to the upper one's bottom (never below the ground: landings are not
// cut out of it). Flights marked `skip` overlap a hand-built landmark's own stairs and are left to it.

import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { GeomBuilder } from './geomBuilder.ts';
import { landmarkRampRects } from './stairSkips.ts';
import type { Terrain } from './terrain.ts';
import { loadJson } from '../data/json.ts';

export interface Flight {
  line: XZ[]; bottomY: number; topY: number; steps: number; width: number; skip?: boolean;
  /**
   * Skipped at load (skipFlightsOnRamps), not in the published file: the ground texture still cuts the ground
   * away inside this flight, so Stairs closes the hole with plain blocks: sunk PLUG_DROP below the flight's steps
   * under the landmark's own ramps (out of sight), level with the ground in the strip beside them (no gap to
   * look through). Not walked on.
   */
  plug?: boolean;
  sides?: { left?: { kind: string; dh: number }; right?: { kind: string; dh: number } };
}
/** A landing between flights[after] and flights[after + 1] (from / to: the two flights' facing ends). */
export interface Landing { after: number; from: XZ; to: XZ; y0: number; y1: number }
interface Stair { id: string; name?: string; osm?: string[]; flights: Flight[]; landings?: Landing[]; materials?: Record<string, string> }
export interface StairsFile { stairs: Stair[] }

/** Ends further than this from the lidar ground are wrong fits (a flight floating 3 m up): snapped to the ground. */
const END_TOLERANCE = 1.2;
/** An outer flight end further than ENDS_MEET (m) from the graded ground ENDS_BEYOND m past it is moved onto it. */
const ENDS_MEET = 0.5, ENDS_BEYOND = 1.2, ENDS_MAX_SLOPE = 1;
/** Grading round a flight: full within this margin of its sides / ends (m), then fading out by GRADE_FADE. */
const GRADE_HOLD = 1.5, GRADE_FADE = 3.5;
/** Ground within GRADE_FULL_GAP (m) of the flight's slope is fitted fully, none beyond GRADE_MAX_GAP. */
const GRADE_FULL_GAP = 1.2, GRADE_MAX_GAP = 2.5;

/**
 * Fit the ground to the stairs before anything is built on it (terrain.ts loadTerrain). The 3 m
 * lidar grid smooths away the cut a real stair sits in, so a flight either stood out of a slope as
 * a solid block or sank into a trench. Each flight's ends are first checked against the ground
 * (wrong fits snapped to it, step count kept near a 15.5 cm riser), then the ground nodes beside it
 * are pulled onto its slope: fully within GRADE_HOLD of the flight, fading out over GRADE_FADE.
 * Mutates `h` (the terrain heights) and the flights' bottomY / topY / steps.
 */
export function gradeTerrainForStairs(file: StairsFile, h: Float32Array, g: { x0: number; z0: number; cell: number; nx: number; nz: number }, heightAt: (x: number, z: number) => number): number {
  const live = (f: Flight | undefined): f is Flight => !!f && !f.skip && f.line.length >= 2 && f.steps >= 1;
  const flights = file.stairs.flatMap((st) => st.flights).filter(live);
  const end = (f: Flight, top: boolean): XZ => (top ? f.line[f.line.length - 1] : f.line[0]);
  const moved = new Set<Flight>(), snappedEnd = new Set<string>(), joints = new Set<string>();
  const snap = (f: Flight, top: boolean): void => {
    const [x, z] = end(f, top), y = heightAt(x, z);
    if (top) f.topY = y; else f.bottomY = y;
    moved.add(f);
    snappedEnd.add(`${flights.indexOf(f)}:${top ? 't' : 'b'}`);
  };
  for (const f of flights) {
    if (Math.abs(f.bottomY - heightAt(f.line[0][0], f.line[0][1])) > END_TOLERANCE) snap(f, false);
    if (Math.abs(f.topY - heightAt(end(f, true)[0], end(f, true)[1])) > END_TOLERANCE) snap(f, true);
  }
  // a landing joins two flights: when one of its sides was snapped to the ground, the other side is too, so the
  // stair stays one climb (not a flight snapped 1.6 m up next to one left on the fit, with a step between them)
  for (const st of file.stairs) {
    for (const l of st.landings ?? []) {
      const lo = st.flights[l.after], hi = st.flights[l.after + 1];
      if (!live(lo) || !live(hi)) continue;
      joints.add(`${flights.indexOf(lo)}:t`); joints.add(`${flights.indexOf(hi)}:b`);
      const a = snappedEnd.has(`${flights.indexOf(lo)}:t`), b = snappedEnd.has(`${flights.indexOf(hi)}:b`);
      if (a && !b) snap(hi, false);
      else if (b && !a) snap(lo, true);
      l.y0 = lo.topY; l.y1 = hi.bottomY; // walked as a ramp between the two (Stairs.load); the ground is not graded to it
    }
  }
  for (const f of moved) f.steps = Math.max(1, Math.round(Math.abs(f.topY - f.bottomY) / 0.155));
  const R = GRADE_HOLD + GRADE_FADE;
  const grade = (f: Flight): void => {
    const a = f.line[0], b = f.line[f.line.length - 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.2) return;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, hw = f.width / 2;
    const xs = [a[0], b[0]], zs = [a[1], b[1]], pad = hw + R;
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - pad - g.x0) / g.cell)), i1 = Math.min(g.nx - 1, Math.ceil((Math.max(...xs) + pad - g.x0) / g.cell));
    const j0 = Math.max(0, Math.floor((Math.min(...zs) - pad - g.z0) / g.cell)), j1 = Math.min(g.nz - 1, Math.ceil((Math.max(...zs) + pad - g.z0) / g.cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = g.x0 + i * g.cell - a[0], pz = g.z0 + j * g.cell - a[1];
        const s = px * ux + pz * uz, l = -px * uz + pz * ux;
        // distance outside the flight's rectangle
        const ds = s < 0 ? -s : s > len ? s - len : 0, dl = Math.max(0, Math.abs(l) - hw);
        const d = Math.hypot(ds, dl);
        if (d >= R) continue;
        const t = Math.min(1, Math.max(0, s / len));
        const target = f.bottomY + (f.topY - f.bottomY) * t;
        const k = j * g.nx + i;
        // only small differences are the lidar smoothing a graded cut; a flight 2 m+ off the ground
        // climbs onto a terrace or down into a court (a real wall there), and pulling the ground
        // to it would raise a mound or dig a pit
        const gap = Math.abs(target - h[k]);
        if (gap >= GRADE_MAX_GAP) continue;
        const wd = d <= GRADE_HOLD ? 1 : 1 - (d - GRADE_HOLD) / GRADE_FADE;
        const wg = gap <= GRADE_FULL_GAP ? 1 : 1 - (gap - GRADE_FULL_GAP) / (GRADE_MAX_GAP - GRADE_FULL_GAP);
        const w = wd * wg;
        h[k] += w * w * (3 - 2 * w) * (target - h[k]);      // smoothstep weight
      }
    }
    };
  for (const f of flights) grade(f);
  // an outer end (not at a landing) meets the graded ground it leads onto: on the 3 m terrain grid the grading cannot
  // always bend the ground to a flight's end, and a step of a metre at the top of a flight stops a walker (a wall
  // beyond, GRADE_MAX_GAP or more, is left: the flight climbs onto a terrace)
  const regrade = new Set<Flight>();
  for (const f of flights) {
    const a = f.line[0], b = f.line[f.line.length - 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.2) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    for (const top of [false, true]) {
      if (joints.has(`${flights.indexOf(f)}:${top ? 't' : 'b'}`)) continue;
      const [x, z] = top ? b : a, out = top ? ENDS_BEYOND : -ENDS_BEYOND;
      const beyond = heightAt(x + ux * out, z + uz * out), y = top ? f.topY : f.bottomY, off = Math.abs(beyond - y);
      if (off <= ENDS_MEET || off >= GRADE_MAX_GAP) continue;
      // not into a flight steeper than any stair (an end at a building's wall: the ground beyond is under the building)
      if (Math.abs((top ? beyond - f.bottomY : f.topY - beyond)) > ENDS_MAX_SLOPE * len) continue;
      if (top) f.topY = beyond; else f.bottomY = beyond;
      regrade.add(f);
    }
  }
  for (const f of regrade) { f.steps = Math.max(1, Math.round(Math.abs(f.topY - f.bottomY) / 0.155)); moved.add(f); grade(f); }
  return moved.size;
}

/**
 * Flights that a landmark model already builds and serves (its manifest's ramps: Janss Steps, a hall's porch
 * steps) are left to it, like the flights the file itself marks `skip`: a flight is marked skipped when at least
 * `share` of its rectangle lies on the given ramp rectangles ([x0, x1, z0, z1], game x / z). Run BEFORE
 * gradeTerrainForStairs (terrain.ts), so the ground is not fitted to a flight nobody builds. Returns how many
 * flights were newly skipped. The published stairs file is not changed, only this loaded copy.
 */
export function skipFlightsOnRamps(file: StairsFile, rects: ReadonlyArray<readonly [number, number, number, number]>, share = 0.25): number {
  if (!rects.length) return 0;
  let skipped = 0;
  const NS = 8, NL = 4;
  for (const st of file.stairs) {
    for (const f of st.flights) {
      if (f.skip || f.line.length < 2) continue;
      const a = f.line[0], b = f.line[f.line.length - 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.2) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, hw = f.width / 2;
      let on = 0;
      for (let i = 0; i <= NS; i++) {
        for (let j = 0; j <= NL; j++) {
          const s = (len * i) / NS, l = -hw + (2 * hw * j) / NL;
          const x = a[0] + ux * s - uz * l, z = a[1] + uz * s + ux * l;
          if (rects.some((r) => x >= r[0] && x <= r[1] && z >= r[2] && z <= r[3])) on++;
        }
      }
      if (on >= share * (NS + 1) * (NL + 1)) { f.skip = true; f.plug = true; skipped++; }
    }
  }
  return skipped;
}

/** How far below a flight's own steps the blocks of a `plug` flight stay (m). */
const PLUG_DROP = 0.8;
/** A plug piece within this distance (m) of a landmark ramp counts as under the landmark (its side walls stand there). */
const PLUG_MARGIN = 0.6;

/** A flight (or a landing) reduced to what walking needs; `floor`: a landing never runs below this ground. */
interface Ramp { ax: number; az: number; ux: number; uz: number; len: number; hw: number; y0: number; y1: number; floor?: (x: number, z: number) => number }

const CELL = 16;

export class Stairs {
  readonly group = new THREE.Group();
  readonly flights: number;
  private ramps: Ramp[] = [];
  private grid = new Map<string, number[]>();

  private constructor(n: number) { this.group.name = 'stairs'; this.flights = n; }

  static async load(zone: string, terrain: Terrain): Promise<Stairs | null> {
    let file = terrain.stairs;              // as graded into the terrain (terrain.ts), ends already checked
    if (!file) {
      const res = await fetch(`world/${zone}.stairs.json`, { cache: 'no-cache' });
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
      file = (await res.json()) as StairsFile;
    }
    const man = await loadJson<{ materials?: Record<string, { meanAlbedoLinear?: number[] }> }>('textures/floors/manifest.json');
    const colour = (id: string | undefined, fallback: string): THREE.Color => {
      const m = id && man?.materials?.[id]?.meanAlbedoLinear;
      return m ? new THREE.Color().setRGB(m[0], m[1], m[2], THREE.LinearSRGBColorSpace) : new THREE.Color(fallback);
    };
    const gb = new GeomBuilder();
    const rects = landmarkRampRects(zone);
    let n = 0;
    const s = new Stairs(0);
    for (const st of file.stairs) {
      const tread = colour(st.materials?.tread, '#b9ad98');
      const wall = colour(st.materials?.cheek ?? st.materials?.wall, '#a59b8c');
      for (const fl of st.flights) {
        if ((fl.skip && !fl.plug) || fl.line.length < 2 || fl.steps < 1) continue;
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
        const base = low - 0.6 - (fl.plug ? PLUG_DROP : 0);
        for (let i = 0; i < N; i++) {
          const top = fl.bottomY + (i + 1) * (rise / N);
          const sMid = (i + 0.5) * run;
          const cx = a[0] + ux * sMid, cz = a[1] + uz * sMid;
          if (fl.plug) {
            // pieces <= 1 m wide across the flight: sunk under the landmark's ramps, at ground level beside them
            const P = Math.max(1, Math.ceil(fl.width / 1)), pw = fl.width / P;
            for (let k = 0; k < P; k++) {
              const l = -hw + (k + 0.5) * pw, px = cx + nx * l, pz = cz + nz * l;
              const under = rects.some((r) => px >= r[0] - PLUG_MARGIN && px <= r[1] + PLUG_MARGIN && pz >= r[2] - PLUG_MARGIN && pz <= r[3] + PLUG_MARGIN);
              const pt = under ? top - PLUG_DROP : terrain.heightAt(px, pz);
              gb.box(px, 0, pz, yaw, 0, (pt + base) / 2, 0, pw + 0.002, pt - base, run + 0.002, tread);
            }
            continue;
          }
          gb.box(cx, 0, cz, yaw, 0, (top + base) / 2, 0, fl.width, top - base, run + 0.002, tread);
          // cheek walls where the flight has them: a 0.3 m wall stepping up 0.5 m above the treads;
          // elsewhere, where the ground beside the flight is 12 cm+ below the treads, a plain side
          // wall (kerb height above the treads) closes the side instead of the blocks' stepped ends
          for (const [side, sgn] of [[fl.sides?.left, -1], [fl.sides?.right, 1]] as const) {
            const sx = cx + nx * (hw + 0.15) * sgn, sz = cz + nz * (hw + 0.15) * sgn;
            const walled = !!side && ['wall', 'retaining'].includes(side.kind);
            const open = top - terrain.heightAt(cx + nx * (hw + 0.5) * sgn, cz + nz * (hw + 0.5) * sgn) > 0.12;
            if (!walled && !open) continue;
            const up = walled ? 0.5 : 0.1;
            gb.box(sx, 0, sz, yaw, 0, (top + up + base) / 2, 0, 0.3, top + up - base, run + 0.002, wall);
          }
        }
        if (fl.plug) continue;
        s.addRamp({ ax: a[0], az: a[1], ux, uz, len, hw, y0: fl.bottomY, y1: fl.topY });
        n++;
      }
      // landings between two built flights: walked on (not drawn: the ground there is the landing)
      for (const l of st.landings ?? []) {
        const lo = st.flights[l.after], hi = st.flights[l.after + 1];
        if (!lo || !hi || lo.skip || hi.skip || lo.steps < 1 || hi.steps < 1) continue;
        const dx = l.to[0] - l.from[0], dz = l.to[1] - l.from[1], len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        s.addRamp({ ax: l.from[0], az: l.from[1], ux: dx / len, uz: dz / len, len, hw: Math.min(lo.width, hi.width) / 2, y0: l.y0, y1: l.y1, floor: (x, z) => terrain.heightAt(x, z) });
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
      let y = r.y0 + (r.y1 - r.y0) * (s / r.len);
      if (r.floor) y = Math.max(y, r.floor(x, z));
      if (best === null || y > best) best = y;
    }
    return best;
  }
}
