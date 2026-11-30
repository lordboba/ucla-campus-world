// Shared by check-interiors.ts: can every enterable building's entrance win the
// interaction focus from a collision-free standing point? Mirrors ExteriorScene
// (collider + entrance interactables) without three.js.
import type { Building, Zone } from '../../shared/types.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { entranceFrame } from '../src/world/entrances.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF, EXIT_STANDOFF, NO_COLLIDE } from '../src/world/entranceRules.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';

export interface ReachReport { unreachable: string[]; exitInside: string[]; checked: number }

export function entranceReach(zone: Zone, isEnterable: (b: Building) => boolean): ReachReport {
  const grid = new CollisionGrid(16);
  zone.buildings.forEach((b, i) => { if (!NO_COLLIDE.has(b.kind) && b.footprint.length >= 3) grid.add(b.footprint, b.holes, b.minHeight ?? 0, Math.max(b.height, 3), i); });
  interface Spot { b: Building; x: number; z: number }
  const spots: Spot[] = [];
  const cells = new Map<string, Spot[]>();
  const key = (x: number, z: number): string => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
  const enterable = zone.buildings.filter(isEnterable);
  for (const b of enterable) for (const e of b.entrances) {
    const f = entranceFrame(b, e);
    const s = { b, x: f.x + f.nx * ENTRANCE_STANDOFF, z: f.z + f.nz * ENTRANCE_STANDOFF };
    spots.push(s);
    const k = key(s.x, s.z); const l = cells.get(k); if (l) l.push(s); else cells.set(k, [s]);
  }
  const nearest = (x: number, z: number): Spot | null => {
    let best: Spot | null = null, bd = Infinity;
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const s of cells.get(`${i},${j}`) ?? []) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d <= ENTRANCE_REACH && d < bd) { bd = d; best = s; }
    }
    return best;
  };
  const free = (x: number, z: number): boolean => { const p = { x, z }; return !grid.resolveCircle(p, PLAYER_RADIUS, 0); };
  const unreachable: string[] = [], exitInside: string[] = [];
  const done = new Set<string>();
  for (const s of spots) {
    if (done.has(s.b.id)) continue;
    let ok = false;
    for (let dx = -ENTRANCE_REACH; dx <= ENTRANCE_REACH && !ok; dx += 0.2) for (let dz = -ENTRANCE_REACH; dz <= ENTRANCE_REACH && !ok; dz += 0.2) {
      const x = s.x + dx, z = s.z + dz;
      if (Math.hypot(dx, dz) > ENTRANCE_REACH || !free(x, z)) continue;
      if (nearest(x, z)?.b === s.b) ok = true;
    }
    if (ok) done.add(s.b.id);
  }
  for (const b of enterable) {
    if (!done.has(b.id)) unreachable.push(b.id);
    b.entrances.forEach((e, i) => {
      const f = entranceFrame(b, e);
      const p = { x: f.x + f.nx * EXIT_STANDOFF, z: f.z + f.nz * EXIT_STANDOFF };
      grid.resolveCircle(p, PLAYER_RADIUS, 0);
      // one resolve pass must leave the player free: a second pass that still moves means the spot is wedged in solids
      if (grid.resolveCircle({ ...p }, PLAYER_RADIUS, 0)) exitInside.push(`${b.id}:${i}`);
    });
  }
  return { unreachable, exitInside, checked: enterable.length };
}
