// NPC student simulation: pure struct-of-arrays pool walking the WalkGraph (no three.js, no DOM).
// The renderer (studentsMesh.ts) only reads the public arrays. update() allocates nothing.

import { angleDelta, clamp, Rng, yawOf } from './rng.ts';
import type { StudentSchedule } from './state.ts';
import type { WalkGraph } from './walkGraph.ts';

export const S_FREE = 0, S_WALK = 1, S_IDLE = 2, S_SIT = 3, S_LEAVE = 4;

export interface StudentFrame {
  /** Player position (zone metres). */
  px: number; pz: number;
  /** Camera yaw (0 looks north) when known: spawns/retirements then happen outside the view cone. */
  viewYaw?: number;
}

export interface StudentSimOptions {
  /** Walkers only exist within this distance of the player (spawn ring outer radius). */
  spawnRadius?: number;
  /** A walker further than this is recycled at once (> spawnRadius: hysteresis). */
  despawnRadius?: number;
  /** Surplus over the target population that is tolerated before anyone is retired. */
  surplus?: number;
}

const MAXP = 96;            // nodes per stored route (~1 km at 10 m spacing)
const NEAR_DEST_R = 450;    // trip targets are taken from this radius around the player
const HASH = 256;
const PLAN_EXPAND = 900;   // A* budget per trip query (nodes settled): bounds the cost of a re-plan to ~0.1-0.2 ms
const PLAN_GREED = 1.25;    // weighted heuristic: pedestrians do not need the exact shortest route

export const SHIRT_COLORS = [0x2774ae, 0xffd100, 0xd9534f, 0x4caf7a, 0xf2f2ee, 0x39404d, 0x8e6fc1, 0xf08a3c, 0x7fb4d9, 0x9aa37a, 0xe07a9f, 0x5c6bc0] as const;
export const PANTS_COLORS = [0x2d3a52, 0x4a4f57, 0x6b5a45, 0x1f2430, 0x8a8f99, 0x3f5a78] as const;
export const SKIN_TONES = [0xf1c9a5, 0xe0ac86, 0xc68e63, 0x9a6a45, 0x6e4a30] as const;

export class StudentSim {
  readonly capacity: number;
  readonly state: Uint8Array;
  readonly x: Float32Array; readonly z: Float32Array; readonly yaw: Float32Array;
  /** Stride phase in radians (advances with distance walked). */
  readonly phase: Float32Array;
  /** 0 standing .. 1 walking, 0..1 seated, wave seconds left, 0..1 spawn/despawn fade. */
  readonly walkAmt: Float32Array; readonly sitAmt: Float32Array; readonly waveT: Float32Array; readonly fade: Float32Array;
  // looks (static per spawn)
  readonly shirt: Uint8Array; readonly pants: Uint8Array; readonly skin: Uint8Array;
  readonly height: Float32Array; readonly backpack: Uint8Array; readonly umbrella: Uint8Array;
  /** Index into walk.dests of the current trip target (-1 none). */
  readonly dest: Int16Array;
  active = 0;
  /** Counters for the harness / tests. */
  spawned = 0; retired = 0;

  private readonly walk: WalkGraph;
  private readonly rng: Rng;
  private readonly spawnR: number; private readonly despawnR: number; private readonly surplus: number;
  private readonly path: Int32Array; private readonly pathLen: Int16Array; private readonly pathIdx: Int16Array;
  private readonly edgeT: Float32Array;        // metres walked along the current edge
  private readonly cx: Float32Array; private readonly cz: Float32Array;   // position on the path centre line
  private readonly dirX: Float32Array; private readonly dirZ: Float32Array; // smoothed heading
  private readonly lat: Float32Array; private readonly baseLat: Float32Array; private readonly bump: Float32Array;
  private readonly speed: Float32Array; private readonly timer: Float32Array;
  private readonly umbRoll: Float32Array;
  private readonly node: Int32Array;           // last graph node reached
  private readonly fallT: Float32Array; private readonly fallVx: Float32Array; private readonly fallVz: Float32Array;
  private readonly fallCd: Float32Array;
  private readonly hash = new Int16Array(HASH);
  private readonly nearDests: Int32Array; private nearCount = 0; private nearX = Infinity; private nearZ = Infinity;
  private spawnClock = 0; private retireClock = 0;
  private lastPx = Infinity; private lastPz = Infinity;
  private warm = 0;
  private readonly offX: Float32Array; private readonly offZ: Float32Array; // decaying offset after leaving a bench

  constructor(walk: WalkGraph, capacity: number, seed = 1, opts: StudentSimOptions = {}) {
    this.walk = walk; this.capacity = capacity; this.rng = new Rng(seed);
    this.spawnR = opts.spawnRadius ?? 105; this.despawnR = opts.despawnRadius ?? 135; this.surplus = opts.surplus ?? 2;
    const n = capacity, f = (): Float32Array => new Float32Array(n);
    this.state = new Uint8Array(n);
    this.x = f(); this.z = f(); this.yaw = f(); this.phase = f(); this.walkAmt = f(); this.sitAmt = f(); this.waveT = f(); this.fade = f();
    this.shirt = new Uint8Array(n); this.pants = new Uint8Array(n); this.skin = new Uint8Array(n);
    this.height = f(); this.backpack = new Uint8Array(n); this.umbrella = new Uint8Array(n);
    this.dest = new Int16Array(n).fill(-1);
    this.path = new Int32Array(n * MAXP); this.pathLen = new Int16Array(n); this.pathIdx = new Int16Array(n);
    this.edgeT = f(); this.cx = f(); this.cz = f(); this.dirX = f(); this.dirZ = f();
    this.lat = f(); this.baseLat = f(); this.bump = f(); this.speed = f(); this.timer = f(); this.umbRoll = f();
    this.node = new Int32Array(n); this.offX = f(); this.offZ = f();
    this.fallT = f(); this.fallVx = f(); this.fallVz = f(); this.fallCd = f();
    this.nearDests = new Int32Array(Math.max(1, walk.dests.length));
  }

  /** Knocks down any students within `radius` of a speeding bike/scooter; returns how many fell. */
  knockdown(px: number, pz: number, vx: number, vz: number, radius = 1.2): number {
    let hits = 0;
    const spd = Math.hypot(vx, vz) || 1;
    const nx = vx / spd, nz = vz / spd;
    for (let i = 0; i < this.capacity; i++) {
      const s = this.state[i];
      if (s === S_FREE || s === S_LEAVE || this.fallCd[i] > 0) continue;
      const dx = this.x[i] - px, dz = this.z[i] - pz;
      if (dx * dx + dz * dz > radius * radius) continue;
      this.fallT[i] = 2.6;
      this.fallCd[i] = 3.4;
      this.fallVx[i] = nx * Math.min(6.5, spd * 0.42) + (dx / (Math.hypot(dx, dz) || 1)) * 1.5;
      this.fallVz[i] = nz * Math.min(6.5, spd * 0.42) + (dz / (Math.hypot(dx, dz) || 1)) * 1.5;
      this.yaw[i] = yawOf(-nx, -nz);
      this.walkAmt[i] = 0;
      hits++;
    }
    return hits;
  }

  /** Friendly wave back from everyone within `radius` of the player; returns how many waved. */
  wave(px: number, pz: number, radius = 10): number {
    let c = 0;
    for (let i = 0; i < this.capacity; i++) {
      const s = this.state[i];
      if (s === S_FREE || s === S_LEAVE) continue;
      const dx = this.x[i] - px, dz = this.z[i] - pz;
      if (dx * dx + dz * dz > radius * radius) continue;
      this.waveT[i] = 1.6 + (i % 3) * 0.25;
      if (s === S_IDLE) this.yaw[i] = yawOf(-dx, -dz);
      c++;
    }
    return c;
  }

  update(dtRaw: number, f: StudentFrame, sched: StudentSchedule): void {
    const g = this.walk.graph;
    if (!g.nodeCount || this.capacity === 0) return;
    const px = f.px, pz = f.pz;
    // garbage in (NaN / negative step, NaN player while loading) must never poison the pool
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return;
    const dt = dtRaw > 0 ? Math.min(dtRaw, 1) : 0;
    const hasView = f.viewYaw !== undefined && Number.isFinite(f.viewYaw);
    const fx = hasView ? -Math.sin(f.viewYaw as number) : 0, fz = hasView ? -Math.cos(f.viewYaw as number) : 0;

    // teleport / first frame: fill the surroundings quickly, also inside the view
    if (Math.abs(px - this.lastPx) + Math.abs(pz - this.lastPz) > 60) this.warm = 1.2;
    this.lastPx = px; this.lastPz = pz;
    if (this.warm > 0) this.warm -= dt;
    if (Math.abs(px - this.nearX) + Math.abs(pz - this.nearZ) > 50) this.refreshNear(px, pz);

    // ---- population control
    const target = Math.min(this.capacity, sched.target);
    this.spawnClock -= dt; this.retireClock -= dt;
    if (this.active < target) {
      let n = this.warm > 0 ? 4 : this.spawnClock <= 0 ? 1 : 0;
      while (n-- > 0 && this.active < target) {
        if (this.spawn(px, pz, fx, fz, hasView, sched)) this.spawnClock = 0.35 - 0.2 * sched.rush;
        else { this.spawnClock = 0.08; if (this.warm <= 0) break; }   // retry in a few frames, not every frame
      }
    }
    let retireOne = this.active > target + this.surplus && this.retireClock <= 0;

    // ---- walkers
    this.hash.fill(-1);
    const dR2 = this.despawnR * this.despawnR;
    for (let i = 0; i < this.capacity; i++) {
      const s = this.state[i];
      if (s === S_FREE) continue;
      const dxp = this.x[i] - px, dzp = this.z[i] - pz, d2 = dxp * dxp + dzp * dzp;
      if (d2 > dR2) { this.free(i); continue; }
      if (this.waveT[i] > 0) this.waveT[i] = Math.max(0, this.waveT[i] - dt);
      if (this.fallCd[i] > 0) this.fallCd[i] = Math.max(0, this.fallCd[i] - dt);
      if (this.fallT[i] > 0) {
        this.fallT[i] = Math.max(0, this.fallT[i] - dt);
        const nx = this.x[i] + this.fallVx[i] * dt, nz = this.z[i] + this.fallVz[i] * dt;
        if (!this.walk.buildings.inside(nx, nz)) { this.x[i] = nx; this.z[i] = nz; }
        const drag = Math.exp(-5.5 * dt);
        this.fallVx[i] *= drag; this.fallVz[i] *= drag;
        const t = this.fallT[i];
        const amt = t > 2.25 ? (2.6 - t) / 0.35 : t < 0.45 ? t / 0.45 : 1;
        this.sitAmt[i] = -Math.max(0, Math.min(1, amt));
        this.walkAmt[i] = 0;
        continue;
      }
      this.umbrella[i] = this.umbRoll[i] < sched.umbrella ? 1 : 0;

      if (s === S_LEAVE) {
        this.fade[i] -= dt * 2;
        this.walkAmt[i] += (0 - this.walkAmt[i]) * Math.min(1, dt * 8);
        if (this.fade[i] <= 0) this.free(i);
        continue;
      }
      if (this.fade[i] < 1) this.fade[i] = Math.min(1, this.fade[i] + dt * 2);

      if (retireOne && s === S_WALK && d2 > 60 * 60) {
        const d = Math.sqrt(d2);
        if (!hasView || (dxp * fx + dzp * fz) / d < 0.5 || d > 100) {
          this.state[i] = S_LEAVE; this.retired++; retireOne = false; this.retireClock = 0.5; continue;
        }
      }

      // walked past and away behind the camera: recycle so the pool is spent where the player looks
      if (hasView && s === S_WALK && d2 > 70 * 70 && dxp * fx + dzp * fz < 0 && dxp * this.dirX[i] + dzp * this.dirZ[i] > 0) {
        this.state[i] = S_LEAVE; this.retired++; continue;
      }
      if (s === S_WALK) this.stepWalk(i, dt, px, pz, d2, sched);
      else this.stepRest(i, dt, sched);
    }
  }

  // ------------------------------------------------------------ internals

  private free(i: number): void {
    if (this.state[i] !== S_FREE) this.active--;
    this.state[i] = S_FREE; this.fade[i] = 0; this.dest[i] = -1; this.waveT[i] = 0; this.sitAmt[i] = 0; this.walkAmt[i] = 0; this.fallT[i] = 0; this.fallCd[i] = 0;
  }

  private refreshNear(px: number, pz: number): void {
    const d = this.walk.dests; let c = 0;
    for (let k = 0; k < d.length; k++) {
      const dx = d[k].x - px, dz = d[k].z - pz;
      if (dx * dx + dz * dz < NEAR_DEST_R * NEAR_DEST_R) this.nearDests[c++] = k;
    }
    this.nearCount = c; this.nearX = px; this.nearZ = pz;
  }

  private spawn(px: number, pz: number, fx: number, fz: number, hasView: boolean, sched: StudentSchedule): boolean {
    let slot = -1;
    for (let i = 0; i < this.capacity; i++) if (this.state[i] === S_FREE) { slot = i; break; }
    if (slot < 0) return false;
    const g = this.walk.graph, r = this.rng, dests = this.walk.dests;
    let start = -1, door = false;
    // (a) step out of a building door nearby (fine inside the view: people do come out of doors)
    if (this.nearCount > 0 && r.next() < 0.3 + 0.45 * sched.rush) {
      for (let a = 0; a < 6 && start < 0; a++) {
        const d = dests[this.nearDests[r.int(this.nearCount)]];
        if (d.kind !== 'classroom' && d.kind !== 'building') continue;
        const dx = d.x - px, dz = d.z - pz, dd = dx * dx + dz * dz;
        if (dd < 12 * 12 || dd > this.spawnR * this.spawnR) continue;
        start = d.node; door = true;
      }
    }
    // (b) somewhere on the paths in the ring around the player, outside the view cone unless far away
    for (let a = 0; a < 6 && start < 0; a++) {
      // mostly far ahead in the direction the player looks (they then walk into view), else anywhere out of sight
      const ahead = hasView && this.warm <= 0 && r.next() < 0.6;
      const ang = ahead ? Math.atan2(fz, fx) + r.range(-0.9, 0.9) : r.next() * Math.PI * 2;
      const rad = this.warm > 0 ? r.range(12, this.spawnR) : ahead ? r.range(70, this.spawnR) : r.range(35, this.spawnR);
      const n = g.nearest(px + Math.cos(ang) * rad, pz + Math.sin(ang) * rad, 20, this.walk.minComp);
      if (n < 0) continue;
      const dx = g.x[n] - px, dz = g.z[n] - pz, d = Math.hypot(dx, dz);
      if (d > this.spawnR + 5 || d < 8) continue;
      if (this.warm <= 0) {
        if (d < 30) continue;
        if (hasView && d < 65 && (dx * fx + dz * fz) / d > 0.45) continue;
      }
      start = n;
    }
    if (start < 0) return false;

    this.node[slot] = start;
    this.x[slot] = this.cx[slot] = g.x[start]; this.z[slot] = this.cz[slot] = g.z[start];
    if (!this.plan(slot, px, pz, sched, !door)) return false;
    // relevance: most walkers should actually pass by the player, not roam the far side of the ring
    if (!door || r.next() < 0.5) {
      let near = Infinity;
      for (let k = 0; k < this.pathLen[slot]; k++) {
        const n = this.path[slot * MAXP + k], d = Math.abs(g.x[n] - px) + Math.abs(g.z[n] - pz);
        if (d < near) near = d;
      }
      if (near > 35 && r.next() < (this.warm > 0 ? 0.5 : 0.85)) return false;
    }
    // looks
    this.shirt[slot] = r.int(SHIRT_COLORS.length); this.pants[slot] = r.int(PANTS_COLORS.length); this.skin[slot] = r.int(SKIN_TONES.length);
    this.height[slot] = r.range(0.92, 1.08); this.backpack[slot] = r.next() < 0.72 ? 1 : 0; this.umbRoll[slot] = r.next();
    this.umbrella[slot] = this.umbRoll[slot] < sched.umbrella ? 1 : 0;
    this.speed[slot] = r.range(1.2, 1.7); this.phase[slot] = r.next() * 6.283;
    this.baseLat[slot] = r.range(0.1, 0.4); this.lat[slot] = 0; this.bump[slot] = 0;
    this.fade[slot] = 0; this.walkAmt[slot] = 1; this.sitAmt[slot] = 0; this.waveT[slot] = 0;
    // after a teleport start part-way along the route so that people are spread out, not clustered at ends
    if (this.warm > 0 && this.pathLen[slot] > 4) {
      const k = 1 + r.int(this.pathLen[slot] - 3), a = this.path[slot * MAXP + k - 1];
      this.pathIdx[slot] = k; this.node[slot] = a;
      this.x[slot] = this.cx[slot] = g.x[a]; this.z[slot] = this.cz[slot] = g.z[a];
      this.fade[slot] = 1;
    }
    this.offX[slot] = this.offZ[slot] = 0;
    this.aim(slot);
    this.state[slot] = S_WALK; this.active++; this.spawned++;
    return true;
  }

  /** Choose a destination and route from this.node[i]. Returns false when nothing reachable was found. */
  private plan(i: number, px: number, pz: number, sched: StudentSchedule, throughPlayer: boolean): boolean {
    const g = this.walk.graph, r = this.rng, dests = this.walk.dests, from = this.node[i];
    const sx = g.x[from], sz = g.z[from];
    let queries = 0;   // at most 3 + 2 A* queries per plan, each capped at PLAN_EXPAND nodes
    for (let a = 0; a < 10 && queries < 3 && this.nearCount > 0; a++) {
      const k = this.nearDests[r.int(this.nearCount)], d = dests[k];
      if (d.node === from) continue;
      const w = d.kind === 'classroom' ? 0.6 + 0.4 * sched.rush : d.kind === 'bench' ? 0.25 + sched.linger
        : d.kind === 'cafe' ? 0.6 * (1 - 0.7 * sched.rush) : 0.35 * (1 - 0.6 * sched.rush);
      if (r.next() > w) continue;
      const dx = d.x - sx, dz = d.z - sz, dd = dx * dx + dz * dz;
      if (dd < 40 * 40 || dd > 420 * 420) continue;
      // early attempts prefer a target on the far side of the player so the trip passes by
      if (throughPlayer && a < 5 && (d.x - px) * (sx - px) + (d.z - pz) * (sz - pz) > 0) continue;
      if (g.comp[d.node] !== g.comp[from]) continue;
      queries++;
      const len = g.findPath(from, d.node, this.path, i * MAXP, MAXP, PLAN_EXPAND, PLAN_GREED);
      if (len < 2) continue;
      this.pathLen[i] = len; this.pathIdx[i] = 1; this.edgeT[i] = 0;
      this.dest[i] = len === MAXP && this.path[i * MAXP + len - 1] !== d.node ? -1 : k;
      return true;
    }
    // fallback: a stroll to a random graph node 60..200 m away
    for (let a = 0; a < 2; a++) {
      const ang = r.next() * Math.PI * 2, rad = r.range(60, 200);
      const n = g.nearest(sx + Math.cos(ang) * rad, sz + Math.sin(ang) * rad, 30, this.walk.minComp);
      if (n < 0 || n === from) continue;
      const len = g.findPath(from, n, this.path, i * MAXP, MAXP, PLAN_EXPAND, PLAN_GREED);
      if (len < 2) continue;
      this.pathLen[i] = len; this.pathIdx[i] = 1; this.edgeT[i] = 0; this.dest[i] = -1;
      return true;
    }
    return false;
  }

  /** Snap the heading along the current edge. */
  private aim(i: number): void {
    const g = this.walk.graph, a = this.node[i], b = this.path[i * MAXP + this.pathIdx[i]];
    let dx = g.x[b] - g.x[a], dz = g.z[b] - g.z[a];
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    this.dirX[i] = dx; this.dirZ[i] = dz; this.yaw[i] = yawOf(dx, dz);
  }

  private stepWalk(i: number, dt: number, px: number, pz: number, d2: number, sched: StudentSchedule): void {
    const g = this.walk.graph, base = i * MAXP;
    let a = this.node[i], b = this.path[base + this.pathIdx[i]];
    let ex = g.x[b] - g.x[a], ez = g.z[b] - g.z[a], len = Math.hypot(ex, ez) || 1e-3;
    const width = g.edgeWidth(a, b) || 2.5;

    // neighbour check through a tiny spatial hash (2 m cells): shift over / ease off instead of colliding
    let speed = this.speed[i] * sched.speedMul;
    const key = ((Math.floor(this.x[i] * 0.5) * 73856093) ^ (Math.floor(this.z[i] * 0.5) * 19349663)) & (HASH - 1);
    const other = this.hash[key];
    if (other >= 0 && Math.abs(this.x[other] - this.x[i]) + Math.abs(this.z[other] - this.z[i]) < 2.4) {
      const same = this.dirX[other] * this.dirX[i] + this.dirZ[other] * this.dirZ[i] > 0;
      this.bump[i] = Math.min(1.1, this.bump[i] + dt * (same ? 1.6 : 0.8));
      if (same && this.speed[other] <= this.speed[i]) speed *= 0.8;
    } else this.bump[i] = Math.max(0, this.bump[i] - dt * 0.4);
    this.hash[key] = i;

    // sidestep the player: never block, never push
    let side = 0;
    if (d2 < 2.6 * 2.6) {
      const d = Math.sqrt(d2), rx = -this.dirZ[i], rz = this.dirX[i];
      const s = (this.x[i] - px) * rx + (this.z[i] - pz) * rz;
      side = (s >= 0 ? 1 : -1) * ((2.6 - d) / 2.6) * 1.8;
      if (d < 1.2) speed *= 0.55;
    }
    const latMax = Math.max(0.5, width * 0.45);
    const want = clamp(this.baseLat[i] * width + this.bump[i], -latMax, latMax) + side;
    this.lat[i] += (want - this.lat[i]) * Math.min(1, dt * 3);

    // advance along the route
    let t = this.edgeT[i] + speed * dt;
    while (t >= len) {
      t -= len; a = b; this.node[i] = a; this.pathIdx[i]++;
      if (this.pathIdx[i] >= this.pathLen[i]) { this.arrive(i, px, pz, sched); return; }
      b = this.path[base + this.pathIdx[i]];
      ex = g.x[b] - g.x[a]; ez = g.z[b] - g.z[a]; len = Math.hypot(ex, ez) || 1e-3;
    }
    this.edgeT[i] = t;
    ex /= len; ez /= len;
    this.cx[i] = g.x[a] + ex * t; this.cz[i] = g.z[a] + ez * t;
    const k = Math.min(1, dt * 6);
    let sx = this.dirX[i] + (ex - this.dirX[i]) * k, sz = this.dirZ[i] + (ez - this.dirZ[i]) * k;
    const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
    this.dirX[i] = sx; this.dirZ[i] = sz;
    const od = Math.max(0, 1 - dt * 1.2);
    this.offX[i] *= od; this.offZ[i] *= od;
    let nx = this.cx[i] - sz * this.lat[i] + this.offX[i], nz = this.cz[i] + sx * this.lat[i] + this.offZ[i];
    // the lane offset must never carry a walker through a wall: fall back to the centre line
    if (this.walk.buildings.inside(nx, nz)) { this.lat[i] *= 0.5; this.bump[i] = 0; this.offX[i] = this.offZ[i] = 0; nx = this.cx[i]; nz = this.cz[i]; }
    this.x[i] = nx; this.z[i] = nz;
    this.yaw[i] += angleDelta(this.yaw[i], yawOf(sx, sz)) * Math.min(1, dt * 8);
    this.phase[i] += speed * dt * 4.3;
    this.walkAmt[i] += (1 - this.walkAmt[i]) * Math.min(1, dt * 8);
    this.sitAmt[i] += (0 - this.sitAmt[i]) * Math.min(1, dt * 6);
  }

  private arrive(i: number, px: number, pz: number, sched: StudentSchedule): void {
    const k = this.dest[i], d = k >= 0 ? this.walk.dests[k] : null, r = this.rng;
    if (d && (d.kind === 'classroom' || d.kind === 'building')) { this.state[i] = S_LEAVE; return; }
    if (d && d.kind === 'bench' && r.next() < 0.35 + sched.linger) { this.state[i] = S_SIT; this.timer[i] = r.range(12, 40); return; }
    if (d && (d.kind === 'cafe' || d.kind === 'stop') && r.next() < 0.3 + sched.linger) { this.state[i] = S_IDLE; this.timer[i] = r.range(6, 18); return; }
    if (!this.plan(i, px, pz, sched, false)) this.state[i] = S_LEAVE;
  }

  private stepRest(i: number, dt: number, sched: StudentSchedule): void {
    const g = this.walk.graph, sit = this.state[i] === S_SIT, n = this.node[i];
    this.walkAmt[i] += (0 - this.walkAmt[i]) * Math.min(1, dt * 8);
    const k = this.dest[i], d = k >= 0 ? this.walk.dests[k] : null;
    if (sit && d) {
      // slide onto the bench and face the path
      const m = Math.min(1, dt * 3);
      this.x[i] += (d.x - this.x[i]) * m; this.z[i] += (d.z - this.z[i]) * m;
      const fx = g.x[n] - d.x, fz = g.z[n] - d.z;
      if (fx * fx + fz * fz > 0.04) this.yaw[i] += angleDelta(this.yaw[i], yawOf(fx, fz)) * Math.min(1, dt * 5);
      this.sitAmt[i] += (1 - this.sitAmt[i]) * Math.min(1, dt * 4);
    }
    this.timer[i] -= dt * (sched.umbrella > 0 ? 4 : 1); // nobody lingers in the rain
    if (this.timer[i] > 0) return;
    if (!this.plan(i, this.lastPx, this.lastPz, sched, false)) { this.state[i] = S_LEAVE; return; }
    this.cx[i] = g.x[n]; this.cz[i] = g.z[n]; this.lat[i] = 0;
    this.offX[i] = this.x[i] - g.x[n]; this.offZ[i] = this.z[i] - g.z[n];
    this.state[i] = S_WALK;
  }

  /** Test helper: route of walker i as node ids (copy). */
  routeOf(i: number): number[] {
    const out: number[] = [];
    for (let k = 0; k < this.pathLen[i]; k++) out.push(this.path[i * MAXP + k]);
    return out;
  }
  /** Test helper: distance from walker i to the centre line of its route (metres). */
  offPath(i: number): number { return Math.hypot(this.x[i] - this.cx[i], this.z[i] - this.cz[i]); }
}
